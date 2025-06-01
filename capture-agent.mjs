/*
 * capture-agent.mjs — connects to a locally-running Zalo (Electron) over the
 * Chrome DevTools Protocol, injects hook.js into every renderer page, receives
 * captured message/recall records via a CDP binding, persists them, and serves
 * a small viewer at http://localhost:9333.
 *
 * No external dependencies: uses Node's global `fetch`, `WebSocket`, and `http`.
 * Requires Zalo started with:  --remote-debugging-port=9222 --remote-allow-origins=*
 *
 * Scope: the signed-in user's own account on this machine. Data stays local.
 */
import {conversationView,filterArchive} from './archive-query.mjs';
import {fetchAttachment} from './media-download.mjs';
import http from "node:http";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { spawn } from "node:child_process";
import { jxlToPng, isJxl } from "./jxl.mjs";
import { CdpPipe } from './cdp-pipe.mjs';
import { MitmTransport } from './mitm-transport.mjs';
import { resolveRecallOriginal, unseenRecallIds, mergeCapturedOriginal } from './recall-originals.mjs';
import { mediaCandidates, mediaView, storedMediaExtension, trustedMediaUrl } from './message-media.mjs';
import { timestampMs, sentTime, recallTimeline, newestFirst } from './message-time.mjs';
import {protectLocalHandler,boundedInteger,streamLocalFile} from './local-http.mjs';
import {randomBytes} from 'node:crypto';
import {inspectUpdate,readUpdateState,writeUpdateState,launchUpdateWorker,UpdateError} from './app-update.mjs';
import {CdpMessageObserver} from './cdp-messages.mjs';

const __dir = path.dirname(fileURLToPath(import.meta.url));
// Port resolution: env var wins, then the port published by start/autostart.ps1, then 9222.
// Scripts move off 9222 when another app squats it, so the file must be honoured here too.
function resolveCdpPort() {
  const env = Number(process.env.ZCAP_CDP_PORT || 0);
  if (env) return env;
  try {
    const f = Number(fs_readPortFile());
    if (f) return f;
  } catch {}
  return 9222;
}
function fs_readPortFile() {
  return fs.readFileSync(path.join(__dir, "data", "cdp-port.txt"), "utf8").trim();
}
const CDP_PORT = resolveCdpPort();
const TRANSPORT = process.env.ZCAP_TRANSPORT || 'tcp';
if (!['tcp', 'pipe', 'mitm'].includes(TRANSPORT)) throw new Error('Invalid ZCAP_TRANSPORT');
const connection = { transport: TRANSPORT, state: 'connecting', capturedThisRun: 0, hookInstalled: false };
if (TRANSPORT === 'mitm' && process.env.ZCAP_MITM_ZALO_VERSION) connection.zaloVersion = process.env.ZCAP_MITM_ZALO_VERSION.slice(0, 64);
const VIEWER_PORT = Number(process.env.ZCAP_VIEWER_PORT || 9333);
const DATA_DIR = path.join(__dir, "data");
fs.mkdirSync(DATA_DIR, { recursive: true });
let pipeBrowser = null;
if (TRANSPORT === 'pipe') {
  const executable = process.env.ZCAP_ZALO_EXE;
  if (!executable || !fs.existsSync(executable)) throw new Error('ZCAP_ZALO_EXE must point to Zalo.exe');
  const pipeLog = fs.createWriteStream(path.join(DATA_DIR, 'zalo-pipe.log'), { flags: 'a' });
  pipeLog.on('error', error => log(`pipe log error: ${error.message}`));
  pipeBrowser = new CdpPipe(executable, {
    onOutput: output => pipeLog.write(output),
  });
  pipeBrowser.on('closed', error => { connection.state = 'disconnected'; log(error.message); });
  const version = await pipeBrowser.start();
  connection.zaloVersion = version.userAgent.match(/Zalo\/([^ ]+)/)?.[1];
  log(`Zalo PC pipe ready: ${version.userAgent.match(/Zalo\/[^ ]+/)?.[0]}`);
}

const MESSAGES_LOG = path.join(DATA_DIR, "messages.jsonl");
const RECALLS_LOG = path.join(DATA_DIR, "recalls.jsonl");
const MEDIA_DIR = path.join(DATA_DIR, "media");
fs.mkdirSync(MEDIA_DIR, { recursive: true });
const HOOK_SRC = fs.readFileSync(path.join(__dir, "hook.js"), "utf8");
const downloadedMedia = new Set();

// ---------- Zalo media cache (existing files on disk; works offline) --------
const MEDIA_CACHE_ROOT = path.join(process.env.APPDATA || "", "ZaloData", "media");
const PNG_CACHE = path.join(DATA_DIR, "_pngcache");
fs.mkdirSync(PNG_CACHE, { recursive: true });
const IMG_EXT = new Set([".jxl", ".png", ".jpg", ".jpeg", ".gif", ".webp", ".bmp"]);
const VID_EXT = new Set([".mp4", ".mov", ".webm", ".mkv", ".avi"]);
function kindOf(ext) { if (IMG_EXT.has(ext)) return "image"; if (VID_EXT.has(ext)) return "video"; return "file"; }

let mediaIndex = [];       // [{rel, ext, kind, size, mtime}]
let mediaIndexAt = 0;
function buildMediaIndex() {
  const out = [];
  const stack = [MEDIA_CACHE_ROOT];
  let visited = 0;
  while (stack.length && visited < 60000) {
    const dir = stack.pop();
    let ents;
    try { ents = fs.readdirSync(dir, { withFileTypes: true }); } catch { continue; }
    for (const e of ents) {
      const fp = path.join(dir, e.name);
      if (e.isDirectory()) { stack.push(fp); continue; }
      visited++;
      const ext = path.extname(e.name).toLowerCase();
      if (!IMG_EXT.has(ext) && !VID_EXT.has(ext)) continue;
      let st; try { st = fs.statSync(fp); } catch { continue; }
      if (st.size < 1024) continue; // skip tiny icons
      out.push({ rel: path.relative(MEDIA_CACHE_ROOT, fp), ext, kind: kindOf(ext), size: st.size, mtime: st.mtimeMs });
    }
  }
  out.sort((a, b) => b.mtime - a.mtime);
  mediaIndex = out; mediaIndexAt = Date.now();
  log(`media cache indexed: ${out.length} files`);
  return out;
}
function getMediaIndex() { if (Date.now() - mediaIndexAt > 5 * 60 * 1000) buildMediaIndex(); return mediaIndex; }
function safeCachePath(rel) {
  const fp = path.resolve(MEDIA_CACHE_ROOT, rel);
  if (!fp.startsWith(path.resolve(MEDIA_CACHE_ROOT) + path.sep)) return null;
  return fp;
}
const CTYPE = { ".pdf":"application/pdf", ".mp3":"audio/mpeg", ".m4a":"audio/mp4", ".ogg":"audio/ogg", ".wav":"audio/wav", ".png": "image/png", ".jpg": "image/jpeg", ".jpeg": "image/jpeg", ".gif": "image/gif", ".webp": "image/webp", ".bmp": "image/bmp", ".mp4": "video/mp4", ".webm": "video/webm", ".mov": "video/quicktime" };

function extOf(url, ctype) {
  const m = (url.split("?")[0].match(/\.([a-z0-9]{2,5})$/i) || [])[1];
  if (m) return "." + m.toLowerCase();
  if (ctype) { if (/jpeg|jpg/.test(ctype)) return ".jpg"; if (/png/.test(ctype)) return ".png"; if (/gif/.test(ctype)) return ".gif"; if (/mp4/.test(ctype)) return ".mp4"; if (/pdf/.test(ctype)) return ".pdf"; }
  return ".bin";
}
const mediaQueue = new Map();
let mediaWorkers = 0;
function downloadMedia(rec) {
  const id = String(rec.msgId);
  if (downloadedMedia.has(id) || mediaQueue.has(id) || mediaView(rec).mediaKind === 'link') return;
  mediaQueue.set(id, rec);
  drainMediaQueue();
}
function drainMediaQueue() {
  while (mediaWorkers < 3 && mediaQueue.size) {
    const [id, rec] = mediaQueue.entries().next().value;
    mediaQueue.delete(id); downloadedMedia.add(id); mediaWorkers++;
    saveAttachment(id,rec).finally(() => {mediaWorkers--; drainMediaQueue();});
  }
}
async function saveAttachment(id,rec) {
  try {
    const attachment = await fetchAttachment(rec);
    const file = id.replace(/[^a-zA-Z0-9_-]/g,'_') + attachment.extension;
    await fs.promises.writeFile(path.join(MEDIA_DIR,file),attachment.bytes);
    const stored = messages.get(id);
    if (stored) {stored.mediaLocal = 'media/' + file; msgStream.write(JSON.stringify(stored)+'\n'); scheduleOriginalSeeds();}
    log('attachment saved');
  } catch {log('attachment could not be saved; original URL retained');}
  finally {if (!messages.get(id)?.mediaLocal) downloadedMedia.delete(id);}
}

// ---------- in-memory state -------------------------------------------------
const messages = new Map();   // msgId -> last captured record
const recalls = [];           // list of { at, type, conversationId, msgIds, originals:[...] }
const seenActionTypes = new Set();
const recalledIds = new Set(); // msgIds known to be recalled
const conversations = new Map();
const CONVERSATIONS_LOG = path.join(DATA_DIR,'conversations.jsonl');
function noteConversation(record, persist = true) {
  if (!record?.conversationId) return;
  const id = String(record.conversationId), previous = conversations.get(id) || {}, next = {...previous};
  if (typeof record.convName === 'string' && record.convName.trim()) next.convName = record.convName.slice(0,256);
  if (typeof record.isGroup === 'boolean') next.isGroup = record.isGroup;
  if (JSON.stringify(previous) !== JSON.stringify(next)) {conversations.set(id,next); if (persist) fs.appendFileSync(CONVERSATIONS_LOG,JSON.stringify({conversationId:id,...next})+'\n');}
}
const nameByUid = new Map();   // uid -> display name (from message dName)

function noteName(uid, dName) {
  if (uid != null && dName && dName !== "undefined") nameByUid.set(String(uid), dName);
}
function nameOf(uid) {
  if (uid == null) return undefined;
  const u = String(uid);
  if (u === "0") return "Bạn";
  return nameByUid.get(u) || u;
}

const HERE = __dir;
function toast(title, message) {
  try {
    spawn("powershell.exe", ["-NoProfile", "-WindowStyle", "Hidden", "-ExecutionPolicy", "Bypass",
      "-File", path.join(HERE, "toast.ps1"), "-Title", title, "-Message", message],
      { detached: true, stdio: "ignore" }).unref();
  } catch (e) {}
}

function loadExisting() {
  try {for (const line of fs.readFileSync(CONVERSATIONS_LOG,'utf8').split('\n')) if(line.trim()) noteConversation(JSON.parse(line),false);} catch {}
  try {
    for (const line of fs.readFileSync(MESSAGES_LOG, "utf8").split("\n")) {
      if (!line.trim()) continue;
      const r = JSON.parse(line);
      if (r.msgId) { messages.set(String(r.msgId), r); noteConversation({...r,...conversations.get(String(r.conversationId))},false); noteName(r.fromUid, r.dName); if (r.mediaLocal) downloadedMedia.add(String(r.msgId)); }
    }
  } catch {}
  try {
    for (const line of fs.readFileSync(RECALLS_LOG, "utf8").split("\n")) {
      if (!line.trim()) continue;
      const e = JSON.parse(line);
      recalls.push(e);
      (e.msgIds || []).forEach((id) => recalledIds.add(String(id)));
    }
  } catch {}
  log(`loaded ${messages.size} messages, ${recalls.length} recalls from disk`);
}

const msgStream = fs.createWriteStream(MESSAGES_LOG, { flags: "a" });
const recallStream = fs.createWriteStream(RECALLS_LOG, { flags: "a" });

function log(...a) { console.log(new Date().toISOString().slice(11, 19), ...a); }

// ---------- record handlers -------------------------------------------------
const PLACEHOLDER_RE = /^\s*[\[(]?(?:tin nhắn (?:đã (?:được )?)?|đã (?:được )?)?thu h[ồo]i[\])\s.]*$/i;
function isEmptyContent(c) {
  if (c == null) return true;
  if (typeof c === "string") return c.trim() === "" || PLACEHOLDER_RE.test(c);
  if (typeof c === "object") {
    const s = c.title || c.text || c.caption || c.description || "";
    return s === "" || PLACEHOLDER_RE.test(String(s));
  }
  return false;
}
function onMessage(rec) {
  if (!rec || !rec.msgId) return;
  rec.msgId = String(rec.msgId);
  noteConversation(rec);
  connection.capturedThisRun++;
  scheduleOriginalSeeds();
  noteName(rec.fromUid, rec.dName);
  const prev = messages.get(rec.msgId);
  const usable = record => record.msgType !== 20 && (!isEmptyContent(record.content) || !!mediaView(record).media);
  const merged = mergeCapturedOriginal(prev,{...rec,capturedAt:rec._at},usable);
  messages.set(rec.msgId,merged);
  msgStream.write(JSON.stringify(merged)+'\n');
  if (mediaView(merged).media && !merged.mediaLocal) downloadMedia(merged);
}

function onRecall(rec) {
  noteConversation(rec);
  // Global sidebar-based recall: carries the original preview text directly (no msgId).
  if (rec.type === "SIDEBAR_RECALL") {
    const entry = {
      at: rec._at || Date.now(), type: rec.type, conversationId: rec.conversationId, convName: rec.convName,
      msgIds: [], originals: [{ content: rec.originalText, dName: rec.convName, source: "sidebar" }],
    };
    recalls.push(entry);
    recallStream.write(JSON.stringify(entry) + "\n");
    log('RECALL (sidebar): preview preserved');
    toast(`🔓 Thu hồi trong "${rec.convName || "hội thoại"}"`, String(rec.originalText || "").slice(0, 180));
    return;
  }
  if (rec.type === 'HISTORY_RECALL') connection.historyRecallsObserved = (connection.historyRecallsObserved || 0) + (rec.msgIds || []).length;
  const msgIds = unseenRecallIds(rec.msgIds, recalledIds);
  if (!msgIds.length) return;
  const originals = msgIds.map((id) => {
    const m = messages.get(id);
    return m && (!isEmptyContent(extractText(m)) || (m.msgType !== 20 && mediaView(m).media)) ? { msgId: id, fromUid: m.fromUid, toUid: m.toUid, msgType: m.msgType, ts: m.ts, dName: m.dName, content: m.content, full: m.full, media:m.media, mediaLocal:m.mediaLocal }
             : { msgId: id, missing: true, fromUid:rec.fromUid, dName:rec.dName, ts:timestampMs(rec.sentAt) };
  });
  const entry = { at: rec._at || Date.now(), sentAt:timestampMs(rec.sentAt), type: rec.type, conversationId: rec.conversationId, msgIds, originals, rawAction: rec.action };
  recalls.push(entry);
  msgIds.forEach((id) => recalledIds.add(id));
  recallStream.write(JSON.stringify(entry) + "\n");
  // Loading old history must not emit a burst of new-message desktop alerts.
  if (rec.type === 'HISTORY_RECALL') return;
  scheduleOriginalSeeds();
  const found = originals.filter((o) => !o.missing).length;
  log(`RECALL (${rec.type}) ids=${msgIds.length} original-content-found=${found}`);
  // desktop notification with the recovered original (if any)
  const recovered = originals.find((o) => !o.missing);
  const who = recovered ? nameOf(recovered.fromUid) : "Ai đó";
  const text = recovered ? extractText(recovered) : null;
  toast(`🔓 ${who} vừa thu hồi 1 tin`, text ? String(text).slice(0, 180) : "(không có bản gốc đã lưu)");
}

function handleRecord(obj) {
  const { kind, data, at } = obj;
  if (kind === "msg") { data._at = at; onMessage(data); }
  else if (kind === "recall") { data._at = at; onRecall(data); }
  else if (kind === "conversation") {noteConversation(data);}
  else if (kind === "action-type") { if (!seenActionTypes.has(data)) { seenActionTypes.add(data); } }
  else if (kind === "hook-status") {
    if (data === 'msg-store-found' || data === 'installed-v3-overlay') connection.hookInstalled = true;
    log('hook:', ['msg-store-found','msg-store-not-found','installed-v3-overlay'].includes(data) ? data : 'status update');
  }
  else if (kind === "error") { log('hook reported an error'); }
}

// ---------- minimal CDP client ---------------------------------------------
class CDP {
  constructor(wsUrl, targetId, label, targetType='page') {
    this.wsUrl = wsUrl; this.targetId = targetId; this.label = label;
    this.id = 0; this.pending = new Map(); this.ws = null; this.alive = false;
    this.targetType=targetType;this.socketIds=new Set();this.wireCounts={};
    this.wire=new CdpMessageObserver(handleRecord,counts=>{for(const [key,value]of Object.entries(counts)){connection[key]=(connection[key]||0)+value-(this.wireCounts[key]||0);}this.wireCounts=counts;});
  }
  connect() {
    if (pipeBrowser) {
      return pipeBrowser.attach(this.targetId, message => this._onMsg(JSON.stringify(message)), () => { this.alive = false; this.wire.clear();this.socketIds.clear(); })
        .then(sessionId => { this.sessionId = sessionId; this.alive = true; });
    }
    return new Promise((resolve, reject) => {
      const ws = new WebSocket(this.wsUrl);
      this.ws = ws;
      ws.addEventListener("open", () => { this.alive = true; resolve(); });
      ws.addEventListener("error", (e) => { if (!this.alive) reject(new Error("ws error")); });
      ws.addEventListener("close", () => { this.alive = false;this.wire.clear();this.socketIds.clear(); });
      ws.addEventListener("message", (ev) => this._onMsg(ev.data));
    });
  }
  _onMsg(raw) {
    let m; try { m = JSON.parse(raw); } catch { return; }
    if(m.method==='Network.webSocketCreated'){
      try{const url=new URL(m.params.url);if(['ws:','wss:'].includes(url.protocol)&&['zalo.me','zaloapp.com','zadn.vn','zdn.vn'].some(domain=>url.hostname===domain||url.hostname.endsWith('.'+domain)))this.socketIds.add(m.params.requestId);}catch{}
    }
    if(m.method==='Network.webSocketFrameReceived'&&this.socketIds.has(m.params.requestId)){
      const frame=m.params.response;
      if(frame?.opcode===2&&typeof frame.payloadData==='string'&&frame.payloadData.length<=6*1024*1024)this.wire.receive(m.params.requestId,Buffer.from(frame.payloadData,'base64'));
    }
    if(m.method==='Network.webSocketClosed'){this.socketIds.delete(m.params.requestId);this.wire.close(m.params.requestId);}
    if (m.id && this.pending.has(m.id)) {
      const { resolve, reject } = this.pending.get(m.id);
      this.pending.delete(m.id);
      m.error ? reject(new Error(m.error.message || JSON.stringify(m.error))) : resolve(m.result);
      return;
    }
    if (m.method === "Runtime.bindingCalled" && m.params && m.params.name === "__zcap") {
      try { handleRecord(JSON.parse(m.params.payload)); } catch (e) {}
    }
    if (m.method === "Page.loadEventFired") {
      // Zalo reloaded: the auto-injected hook re-ran with a fresh window, so re-seed
      // disk originals into the page for the overlay.
      setTimeout(() => this.seedOriginals().catch(() => {}), 1500);
    }
  }
  send(method, params) {
    if (pipeBrowser) return pipeBrowser.request(method, params || {}, this.sessionId);
    const id = ++this.id;
    return new Promise((resolve, reject) => {
      this.pending.set(id, { resolve, reject });
      this.ws.send(JSON.stringify({ id, method, params: params || {} }));
      setTimeout(() => { if (this.pending.has(id)) { this.pending.delete(id); reject(new Error("timeout " + method)); } }, 15000);
    });
  }
  async setup() {
    await this.send("Runtime.enable");
    await this.send('Network.enable').catch(()=>{});
    if(this.targetType!=='page')return;
    await this.send("Page.enable").catch(() => {});
    await this.send("Runtime.addBinding", { name: "__zcap" });
    // re-inject on future document loads (reload / SPA re-mount)
    await this.send("Page.addScriptToEvaluateOnNewDocument", { source: HOOK_SRC }).catch(() => {});
    const r = await this.send("Runtime.evaluate", { expression: HOOK_SRC, awaitPromise: false, returnByValue: true });
    if (r?.result?.value === 'installed' || r?.result?.value === 'already') connection.hookInstalled = true;
    log(`[${this.label}] inject ->`, r && r.result ? r.result.value : "?");
    await this.seedOriginals();
  }
  async seedOriginals() {
    // Push disk-stored originals into the page so the in-Zalo overlay can show
    // the original text even for messages recalled before this run.
    const seed = buildSeed();
    const n = Object.keys(seed).length;
    if (!n) return;
    try {
      await this.send("Runtime.evaluate", {
        expression: `window.__zcapSeed && window.__zcapSeed(${JSON.stringify(seed)})`,
        returnByValue: true,
      });
      log(`[${this.label}] seeded ${n} originals`);
    } catch (e) { /* page may not be ready yet; live scan will still fill */ }
  }
}

// ---------- target discovery / attach loop ---------------------------------
let originalSeedTimer=null;
function scheduleOriginalSeeds(){if(originalSeedTimer)return;originalSeedTimer=setTimeout(()=>{originalSeedTimer=null;for(const cdp of attached.values())if(cdp.alive&&cdp.targetType==='page')cdp.seedOriginals().catch(()=>{});},150);}
const attached = new Map(); // targetId -> CDP
async function listTargets() {
  if (pipeBrowser) {
    const { targetInfos } = await pipeBrowser.request('Target.getTargets');
    return targetInfos.map(target => ({ ...target, id: target.targetId, webSocketDebuggerUrl: `pipe:${target.targetId}` }));
  }
  const res = await fetch(`http://127.0.0.1:${CDP_PORT}/json/list`, { signal: AbortSignal.timeout(3000) });
  if (!res.ok) throw new Error(`CDP HTTP ${res.status}`);
  return await res.json();
}
// Guard against attaching to a foreign app that grabbed the port (a status-200 probe is
// not proof of identity). Warn once, keep running: a wrong app yields msg-store-not-found.
let appChecked = false;
async function checkAppIsZalo() {
  if (appChecked) return;
  appChecked = true;
  try {
    const r = await fetch(`http://127.0.0.1:${CDP_PORT}/json/version`);
    const j = await r.json();
    const ua = j["User-Agent"] || j.UserAgent || "";
    if (!/Zalo\//.test(ua)) log(`CANH BAO: port ${CDP_PORT} khong phai Zalo (UA: ${ua.slice(0, 80)}) — kiem tra lai port`);
    else log(`target app: ${ua.slice(0, 60)}`);
  } catch {}
}
async function attachLoop() {
  let announced = false;
  let lastErr = null;
  for (;;) {
    try {
      const targets = await listTargets();
      connection.state = 'connected';
      if (lastErr) { log("CDP poll recovered"); lastErr = null; }
      if (!announced) { if (!pipeBrowser) await checkAppIsZalo(); log(`CDP up via ${TRANSPORT}; ${targets.length} targets`); announced = true; }
      for (const t of targets.sort((a,b)=>Number(b.type==='page')-Number(a.type==='page'))) {
        if (!['page','worker','shared_worker','service_worker'].includes(t.type)) continue;
        if (!t.webSocketDebuggerUrl) continue;
        if (attached.has(t.id)) { if (!attached.get(t.id).alive) attached.delete(t.id); else continue; }
        let label = 'renderer';
        try { label = path.basename(new URL(t.url).pathname).slice(0,40) || 'renderer'; } catch {}
        const cdp = new CDP(t.webSocketDebuggerUrl, t.id, label,t.type);
        try { await cdp.connect(); await cdp.setup(); attached.set(t.id, cdp); log(`attached: ${label}`); }
        catch (e) { log(`attach failed ${label}:`, e.message); }
      }
    } catch (e) {
      connection.state = 'disconnected';
      // only log on transition, otherwise a dead port spams every 3s
      if (lastErr !== e.message) { log("CDP poll error:", e.message); lastErr = e.message; }
    }
    await new Promise((r) => setTimeout(r, 3000));
  }
}

// ---------- viewer server ---------------------------------------------------
function recalledView() {
  // newest first; join each recalled id with its captured original
  const events = recalls.filter(r=>r.type!=='SIDEBAR_RECALL'||!r.originals.every(o=>/^(?:Bạn:\s*)?(?:Hình ảnh|Ảnh|Sticker|Nhãn dán|Video)$/i.test(String(o.content||'').trim()))).map((r) => ({
    at: timestampMs(r.at), sentAt:timestampMs(r.sentAt), type: r.type, conversationId: r.conversationId,
    ...conversationView(r,conversations),
    items: r.originals.map(o => resolveRecallOriginal(o, messages, candidate => !isEmptyContent(extractText(candidate)) || (candidate.msgType !== 20 && !!mediaView(candidate).media))).map((o) => ({
      msgId: o.msgId, from: o.fromUid, fromName: nameOf(o.fromUid) || o.dName || r.convName, to: o.toUid, msgType: o.msgType, ts: sentTime(o), dName: o.dName,
      recovered: !o.missing, source: o.source,
      text: extractText(o),
      ...conversationView({...r,...messages.get(String(o.msgId))},conversations),
      ...mediaView(messages.get(String(o.msgId)) || o),
    })),
  }));
  return newestFirst(events.map(event=>({...event,...recallTimeline(event)})),event=>event.timelineAt);
}

function textOfMsg(m) {
  if (typeof m.content === "string") return m.content;
  if (m.content && typeof m.content === "object") return m.content.title || m.content.text || m.content.caption || "";
  const f = m.full || {};
  return f.message || f.content || f.body || "";
}
function searchArchive(q, limit, params = new URLSearchParams()) {
  const out = [];
  for (const m of messages.values()) {
    let text = textOfMsg(m);
    if (typeof text !== "string") text = "";
    const hasMedia = !!mediaView(m).media;
    if (!text && !hasMedia) continue;

    out.push({ msgId: m.msgId, fromName: nameOf(m.fromUid), fromUid: m.fromUid, ...conversationView(m,conversations), ts: sentTime(m), text, recalled: recalledIds.has(String(m.msgId)), ...mediaView(m) });
  }
  params.set('q',q || '');
  return filterArchive(out,params).slice(0, limit || 300);
}
function buildSeed() {
  // Seed text and media render sources so recalled items can be shown in Zalo.
  const out = {};
  let n = 0;
  for (const [id, m] of messages) {
    if (n >= 8000) break;
    const text = textOfMsg(m);
    const media = mediaView(m);
    if (!text && !media.media) continue;
    if (text && PLACEHOLDER_RE.test(text)) continue;
    const localName = typeof m.mediaLocal === 'string' ? path.basename(m.mediaLocal) : '';
    const localMediaUrl = /^[\w.-]+$/.test(localName) && ['image','sticker'].includes(media.mediaKind)
      ? `http://127.0.0.1:${VIEWER_PORT}/inline-media/${inlineMediaToken}/${encodeURIComponent(localName)}`
      : undefined;
    const remoteMediaUrl = mediaCandidates(m).find(trustedMediaUrl);
    out[id] = {content:typeof text === 'string' ? text : '',hasMedia:!!media.media,mediaKind:media.mediaKind,mediaPort:localMediaUrl?VIEWER_PORT:undefined,mediaToken:localMediaUrl?inlineMediaToken:undefined,mediaUrl:localMediaUrl || remoteMediaUrl,mediaFallbackUrl:localMediaUrl ? remoteMediaUrl : undefined,dName:m.dName,fromUid:m.fromUid};
    n++;
  }
  return out;
}

function extractText(o) {
  if (!o || o.missing) return null;
  const c = o.content;
  if (typeof c === "string") return c;
  if (c && typeof c === "object") return c.title || c.text || c.caption || c.description || JSON.stringify(c).slice(0, 500);
  const f = o.full || {};
  return f.content || f.body || f.message || f.title || null;
}

const updateToken=randomBytes(32).toString('hex');
const inlineMediaToken=randomBytes(32).toString('hex');
function isAuthorizedInlineMediaRequest(request) {
  if(request.method!=='GET')return false;
  const match=/^\/inline-media\/([a-f0-9]{64})\/([\w.-]+)$/.exec(request.url||'');
  return !!match&&match[1]===inlineMediaToken&&IMG_EXT.has(path.extname(match[2]).toLowerCase());
}
let updateOperation=false;
const server = http.createServer(protectLocalHandler(async (req, res) => {
  if(req.url==='/api/update/status') {
    res.writeHead(200,{'content-type':'application/json'});
    res.end(JSON.stringify({...await readUpdateState(__dir),token:updateToken}));return;
  }
  if(['/api/update/check','/api/update/apply'].includes(req.url)) {
    if(req.method!=='POST'){res.writeHead(405);res.end('POST required');return;}
    if(req.headers['x-zcap-update-token']!==updateToken){res.writeHead(403);res.end('Invalid request token');return;}
    let body='';for await(const chunk of req){body+=chunk;if(body.length>4096){res.writeHead(413);res.end('Request too large');return;}}
    const input=JSON.parse(body||'{}');
    if(updateOperation){res.writeHead(409);res.end(JSON.stringify({error:'Đang có thao tác cập nhật. Vui lòng đợi.'}));return;}
    updateOperation=true;
    try {
      const existing=await readUpdateState(__dir);
      if(['installing','restarting'].includes(existing.phase)&&Date.now()-existing.at<600000)throw new UpdateError('Đang cập nhật, vui lòng đợi.');
      if(TRANSPORT!=='pipe'||!fs.existsSync(path.join(DATA_DIR,'desktop-settings.json')))throw new UpdateError('Cập nhật trong app cần cấu hình cửa sổ Desktop và kết nối ứng dụng. Xem hướng dẫn cài shortcut trước.');
      if(req.url==='/api/update/check') {
        const result=await inspectUpdate(__dir,{fetch:true});res.writeHead(200,{'content-type':'application/json'});res.end(JSON.stringify(result));
      }else{
        const result=await inspectUpdate(__dir);
        if(!result.available||input.target!==result.target)throw new UpdateError('Hãy kiểm tra bản mới trước khi cập nhật.');
        await writeUpdateState(__dir,{phase:'installing',message:'Đang chuẩn bị cập nhật…',target:result.latest});
        const worker=launchUpdateWorker(__dir,result.target,VIEWER_PORT);
        worker.once('error',()=>{writeUpdateState(__dir,{phase:'error',message:'Không khởi động được trình cập nhật.'}).catch(()=>{});});
        res.writeHead(202,{'content-type':'application/json'});res.end(JSON.stringify({started:true}));
      }
    }catch(error){res.writeHead(409,{'content-type':'application/json'});res.end(JSON.stringify({error:error instanceof UpdateError?error.message:'Không kiểm tra được bản mới. Nếu tải ZIP, hãy cập nhật thủ công hoặc clone bằng Git.'}));}
    finally{updateOperation=false;}
    return;
  }
  if (req.url === "/" || req.url.startsWith("/index")) {
    res.writeHead(200, { "content-type": "text/html; charset=utf-8" });
    res.end(VIEWER_HTML);
  } else if (req.url === '/favicon.ico' || req.url === '/app-icon.png') {
    const iconFile = req.url === '/favicon.ico' ? 'recall-tray.ico' : 'recall-icon.png';
    res.writeHead(200, {'content-type': req.url === '/favicon.ico' ? 'image/x-icon' : 'image/png'});
    streamLocalFile(path.join(__dir, 'assets', iconFile),res);
  } else if (req.url.startsWith('/api/conversations')) {
    res.writeHead(200, {'content-type':'application/json; charset=utf-8'});
    const ids = new Set([...conversations.keys(),...[...messages.values()].map(m=>String(m.conversationId || '')).filter(Boolean)]);
    res.end(JSON.stringify({items:[...ids].map(conversationId=>conversationView({conversationId},conversations))}));
  } else if (req.url.startsWith("/api/recalled")) {
    res.writeHead(200, { "content-type": "application/json; charset=utf-8" });
    res.end(JSON.stringify({ stats: { messages: messages.size, recalls: recalls.length }, recalls: recalledView() }));
  } else if (req.url.startsWith("/api/search")) {
    const u = new URL(req.url, "http://x");
    const q = u.searchParams.get("q") || "";
    const limit = boundedInteger(u.searchParams.get("limit"),300,1000) || 300;
    res.writeHead(200, { "content-type": "application/json; charset=utf-8" });
    res.end(JSON.stringify({ stats: { messages: messages.size, people: nameByUid.size }, results: searchArchive(q, limit, u.searchParams) }));
  } else if (req.url.startsWith("/inline-media/")) {
    const match=/^\/inline-media\/([a-f0-9]{64})\/([\w.-]+)$/.exec(req.url);
    const name=match?.[2]||'';
    const fp=path.join(MEDIA_DIR,name);
    if(match?.[1]===inlineMediaToken&&IMG_EXT.has(path.extname(name).toLowerCase())&&fs.existsSync(fp)) {
      try {
        const ext=path.extname(fp).toLowerCase();
        const displayPath=ext==='.jxl'?await jxlToPng(fp,PNG_CACHE,1600):fp;
        res.writeHead(200,{'content-type':ext==='.jxl'?'image/png':(CTYPE[ext]||'application/octet-stream'),'x-content-type-options':'nosniff','cache-control':'no-store'});
        streamLocalFile(displayPath,res);
      } catch {res.writeHead(422);res.end('Media could not be decoded');}
    } else {res.writeHead(404);res.end('no media');}
  } else if (req.url.startsWith("/media/")) {
    const name = path.basename(decodeURIComponent(req.url.replace(/^\/media\//, "").split("?")[0]));
    const fp = path.join(MEDIA_DIR, name);
    if (fp.startsWith(MEDIA_DIR + path.sep) && fs.existsSync(fp)) {
      try {
        const ext = path.extname(fp).toLowerCase();
        const displayPath = ext === '.jxl' ? await jxlToPng(fp, PNG_CACHE, 1600) : fp;
        res.writeHead(200, { "content-type": ext === '.jxl' ? 'image/png' : (CTYPE[ext] || 'application/octet-stream'), 'x-content-type-options':'nosniff' });
        streamLocalFile(displayPath,res);
      } catch { res.writeHead(422); res.end('Media could not be decoded'); }
    } else { res.writeHead(404); res.end("no media"); }
  } else if (req.url.startsWith("/api/media-cache")) {
    const u = new URL(req.url, "http://x");
    const kind = u.searchParams.get("kind") || "";
    const limit = boundedInteger(u.searchParams.get("limit"),120,500) || 120;
    const offset = boundedInteger(u.searchParams.get("offset"),0,1000000);
    const archived = [...messages.values()].filter(m => mediaView(m).media && mediaView(m).mediaKind !== 'link').map(m => {
      const view = mediaView(m), local = m.mediaLocal ? path.join(MEDIA_DIR,path.basename(m.mediaLocal)) : null;
      let size = 0; try {if(local) size = fs.statSync(local).size;} catch {}
      return {...view,...conversationView(m,conversations),fromName:nameOf(m.fromUid),text:textOfMsg(m),msgId:m.msgId,ts:sentTime(m),mtime:sentTime(m),url:view.media,f:view.fileName || String(m.msgId),ext:local ? path.extname(local).slice(1) : '',kind:view.mediaKind,size};
    });
    let idx = [...archived,...getMediaIndex().map(m=>({...m,f:m.rel,ts:m.mtime,conversationId:'',convName:'',isGroup:null}))];
    idx = filterArchive(idx,u.searchParams);

    if (kind) idx = idx.filter((m) => m.kind === kind);

    const page = idx.slice(offset, offset + limit).map((m) => ({
      ...m, f: (m.f || m.rel).replace(/\\/g, "/"), ext: m.rel ? m.ext.slice(1) : m.ext,
    }));
    res.writeHead(200, { "content-type": "application/json; charset=utf-8" });
    res.end(JSON.stringify({ total: idx.length, items: page }));
  } else if (req.url.startsWith("/cache")) {
    const u = new URL(req.url, "http://x");
    const rel = u.searchParams.get("f") || "";
    const thumb = u.searchParams.get("thumb") === "1";
    const fp = safeCachePath(rel);
    if (!fp || !fs.existsSync(fp)) { res.writeHead(404); res.end("no file"); return; }
    const ext = path.extname(fp).toLowerCase();
    try {
      if (ext === ".jxl") {
        const png = await jxlToPng(fp, PNG_CACHE, thumb ? 480 : 1600);
        res.writeHead(200, { "content-type": "image/png", "cache-control": "max-age=86400" });
        streamLocalFile(png,res);
      } else {
        res.writeHead(200, { "content-type": CTYPE[ext] || "application/octet-stream", "cache-control": "max-age=86400" });
        streamLocalFile(fp,res);
      }
    } catch (e) { res.writeHead(500); res.end("Media could not be decoded"); }
  } else if (req.url.startsWith("/api/stats")) {
    res.writeHead(200, { "content-type": "application/json" });
    res.end(JSON.stringify({ application:'zalo-recall-capture', repository:__dir, messages: messages.size, recalls: recalls.length, actionTypes: [...seenActionTypes].sort(), connection }));
  } else {
    res.writeHead(404); res.end("not found");
  }
},{postPaths:['/api/update/check','/api/update/apply'],allowCrossSiteGet:isAuthorizedInlineMediaRequest}));

const VIEWER_HTML = fs.readFileSync(path.join(__dir, "viewer.html"), "utf8");

// ---------- boot ------------------------------------------------------------
loadExisting();
// Start receiving before a potentially slow disk-cache scan; the first socket
// handshake can otherwise pass while the synchronous index blocks startup.
setTimeout(()=>{try{buildMediaIndex();}catch{log('media cache index unavailable');}},10000).unref();
let mitmTransport = null;
if (TRANSPORT === 'mitm') {
  mitmTransport = new MitmTransport({
    repository: __dir, port: Number(process.env.ZCAP_MITM_PORT || 8848), python: process.env.ZCAP_PYTHON || 'python',
    onRecord: handleRecord, onStatus: status => Object.assign(connection, status),
  });
  await mitmTransport.start();
  log('MITM proxy ready; CA trust and Zalo startup must be handled by start-mitm.ps1.');
}
server.listen(VIEWER_PORT, "127.0.0.1", () => log(`viewer: http://localhost:${VIEWER_PORT}`));
log(`connecting to Zalo PC via ${TRANSPORT}${TRANSPORT === 'tcp' ? ` on 127.0.0.1:${CDP_PORT}` : ''} …`);
if (TRANSPORT !== 'mitm') attachLoop();
