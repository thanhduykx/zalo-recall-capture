// Copyright (c) Thanh Duy-Steve Author (@thanhduykx) - original contributions. https://github.com/thanhduykx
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
import { execFile, spawn } from "node:child_process";
import { promisify } from "node:util";
import { jxlToPng, isJxl } from "./jxl.mjs";
import { CdpPipe } from './cdp-pipe.mjs';
import { resolveRecallOriginal, unseenRecallIds, mergeCapturedOriginal } from './recall-originals.mjs';
import { mediaCandidates, mediaView, trustedMediaUrl } from './message-media.mjs';
import { timestampMs, sentTime, recallTimeline, newestFirst } from './message-time.mjs';
import {protectLocalHandler,boundedInteger,streamLocalFile} from './local-http.mjs';
import {randomBytes,createHash} from 'node:crypto';
import {inspectUpdate,readUpdateState,writeUpdateState,launchUpdateWorker,UpdateError} from './app-update.mjs';
import {readRecords,RecordWriter,atomicJson,listFiles,trimCache} from './archive-storage.mjs';
import {writeBackup,stageBackup,discardStaging} from './archive-backup.mjs';
import {GHOST_DEFAULTS,normalizeGhostSettings,hasGhostField} from './ghost.mjs';

const __dir = path.dirname(fileURLToPath(import.meta.url));
const officialOnly = fs.existsSync(path.join(__dir, 'official-only'));
// The advanced distribution keeps the probe-only base (TCP/pipe capture modules
// are not used until its in-app MITM is enabled). The official build creates a
// patched runtime copy and runs the full hook stack like the Desktop build:
// official Zalo 26.12.20 refuses --remote-debugging-pipe unless debug-guard is
// patched (see runtime-copy.mjs).
const advanced = fs.existsSync(path.join(__dir, 'advanced'));
const probeOnly = advanced;
const {readZaloProfileCache} = await import('./name-cache.mjs');
const {readZaloSharedFiles} = await import('./files-cache.mjs');
const {readZaloMessageHistory, countZaloMessageHistory} = await import('./history-cache.mjs');
const {readZaloHistorySession} = await import('./history-session.mjs');
const {CdpMessageObserver} = await import('./cdp-messages.mjs');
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
const TRANSPORT = probeOnly ? 'official' : (process.env.ZCAP_TRANSPORT || (officialOnly ? 'pipe' : 'tcp'));
if (!['tcp', 'pipe', 'mitm', 'official'].includes(TRANSPORT)) throw new Error('Invalid ZCAP_TRANSPORT');
const connection = { transport: TRANSPORT, state: 'connecting', capturedThisRun: 0, hookInstalled: false };
if (TRANSPORT === 'mitm' && process.env.ZCAP_MITM_ZALO_VERSION) connection.zaloVersion = process.env.ZCAP_MITM_ZALO_VERSION.slice(0, 64);
const VIEWER_PORT = Number(process.env.ZCAP_VIEWER_PORT || 9333);
const DATA_DIR = path.join(__dir, "data");
fs.mkdirSync(DATA_DIR, { recursive: true });
const instanceId = randomBytes(8).toString('hex');
let revision = 0, seenRevision = 0;
const changed = () => { revision++; };
const writeFailures = new Map();
let invalidRecords = 0;
const seenRecalls = new Set();
const seenPath = path.join(DATA_DIR,'seen-recalls.jsonl');
const storageSettingsPath = path.join(DATA_DIR,'storage-settings.json');
let storageSettings = {cacheLimitMiB:512};
try {const saved=JSON.parse(fs.readFileSync(storageSettingsPath,'utf8')); if(Number.isInteger(saved.cacheLimitMiB) && saved.cacheLimitMiB>=16 && saved.cacheLimitMiB<=16384) storageSettings=saved;} catch {}
// Ghost mode: hide read receipts / typing / activity in Zalo itself.
// Persisted locally next to the other settings; applied live to every page.
const ghostSettingsPath = path.join(DATA_DIR,'ghost-settings.json');
let ghostSettings = {...GHOST_DEFAULTS};
try {ghostSettings=normalizeGhostSettings(JSON.parse(fs.readFileSync(ghostSettingsPath,'utf8')));} catch {}
const ghostStats = {suppressedSeen:0,suppressedTyping:0,suppressedOnline:0,lastAt:0};
// CDP Fetch fallback: works even when a future Zalo build stops using the
// renderer's window.XMLHttpRequest/window.fetch (e.g. moves HTTP to a worker).
const GHOST_OK_BODY = '{"error_code":0,"error_message":"","data":null}';
const GHOST_FETCH_PATTERNS = [
  '*/api/message/seen*', '*/api/message/seenv2*', '*/api/group/seen*', '*/api/group/seenv2*',
  '*/api/e2ee/*/seen*', '*/api/message/typing*', '*/api/group/typing*',
];
function ghostFetchDecision(url) {
  const path = String(url || '').split(/[?#]/)[0].toLowerCase();
  if (!path) return null;
  if (ghostSettings.hideSeen && (/\/api\/(?:message|group)\/seen(?:v\d+)?$/.test(path) || /\/api\/e2ee\/.*\/seen(?:v\d+)?$/.test(path))) return 'seen';
  if (ghostSettings.hideTyping && /\/api\/(?:message|group)\/typing(?:v\d+)?$/.test(path)) return 'typing';
  return null;
}
function makeWriter(filename) {
  return new RecordWriter(filename,(state,message)=>{if(state==='error')writeFailures.set(filename,message);else writeFailures.delete(filename);});
}
let pipeBrowser = null;
let pipeLog = null, pipeRespawnTimer = null, pipeRespawnDelay = 5000, pipeRespawnCount = 0;
if (TRANSPORT === 'pipe') {
  const executable = process.env.ZCAP_ZALO_EXE;
  if (!executable || !fs.existsSync(executable)) throw new Error('ZCAP_ZALO_EXE must point to Zalo.exe');
  pipeLog = fs.createWriteStream(path.join(DATA_DIR, 'zalo-pipe.log'), { flags: 'a' });
  pipeLog.on('error', error => log(`pipe log error: ${error.message}`));
  pipeBrowser = startPipeBrowser(executable);
  const version = await pipeBrowser.start();
  connection.zaloVersion = version.userAgent.match(/Zalo\/([^ ]+)/)?.[1];
  log(`Zalo PC pipe ready: ${version.userAgent.match(/Zalo\/[^ ]+/)?.[0]}`);
}
// A crashed/closed Zalo must not end capture forever: respawn the pipe copy
// with backoff (bounded) so future sessions reconnect without user action.
function startPipeBrowser(executable) {
  const browser = new CdpPipe(executable, { onOutput: output => pipeLog && pipeLog.write(output) });
  browser.on('closed', error => { connection.state = 'disconnected'; log(error.message); schedulePipeRespawn(executable); });
  return browser;
}
function schedulePipeRespawn(executable) {
  if (pipeRespawnTimer) return;
  pipeRespawnCount++;
  if (pipeRespawnCount > 12) { log('pipe respawn gave up; mở lại Zalo Recall để kết nối lại.'); return; }
  pipeRespawnTimer = setTimeout(async () => {
    pipeRespawnTimer = null;
    try {
      const fresh = startPipeBrowser(executable);
      const version = await fresh.start();
      pipeBrowser = fresh;
      pipeRespawnCount = 0; pipeRespawnDelay = 5000;
      connection.zaloVersion = version.userAgent.match(/Zalo\/([^ ]+)/)?.[1];
      log(`Zalo PC pipe respawned: ${version.userAgent.match(/Zalo\/[^ ]+/)?.[0]}`);
    } catch (e) {
      pipeRespawnDelay = Math.min(60000, pipeRespawnDelay * 2);
      log('pipe respawn failed: ' + (e && e.message));
      schedulePipeRespawn(executable);
    }
  }, pipeRespawnDelay);
}

const MESSAGES_LOG = path.join(DATA_DIR, "messages.jsonl");
const RECALLS_LOG = path.join(DATA_DIR, "recalls.jsonl");
const FLOWS_LOG = path.join(DATA_DIR, "flows.jsonl");
const REACTIONS_LOG = path.join(DATA_DIR, "reactions.jsonl");
const CONTROLS_LOG = path.join(DATA_DIR, "controls.jsonl");
const MEDIA_DIR = path.join(DATA_DIR, "media");
fs.mkdirSync(MEDIA_DIR, { recursive: true });
const HOOK_SRC = probeOnly ? '' : fs.readFileSync(path.join(__dir, "hook.js"), "utf8");
const downloadedMedia = new Set();

// ---------- Zalo media cache (existing files on disk; works offline) --------
const MEDIA_CACHE_ROOT = !probeOnly && process.env.APPDATA ? path.join(process.env.APPDATA, "ZaloData", "media") : "";
const PNG_CACHE = path.join(DATA_DIR, "_pngcache");
fs.mkdirSync(PNG_CACHE, { recursive: true });
const IMG_EXT = new Set([".jxl", ".png", ".jpg", ".jpeg", ".gif", ".webp", ".bmp"]);
const VID_EXT = new Set([".mp4", ".mov", ".webm", ".mkv", ".avi"]);
function kindOf(ext) { if (IMG_EXT.has(ext)) return "image"; if (VID_EXT.has(ext)) return "video"; return "file"; }
function isExistingFile(fp) { try { return !!fp && fs.statSync(fp).isFile(); } catch { return false; } }

let mediaIndex = [];       // [{rel, ext, kind, size, mtime}]
let mediaIndexAt = 0;
let mediaIndexTask = null;
async function buildMediaIndex() {
  if(!MEDIA_CACHE_ROOT) return mediaIndex;
  if(mediaIndexTask) return mediaIndexTask;
  mediaIndexTask = (async()=>{
    const out = [], stack = [MEDIA_CACHE_ROOT]; let visited = 0;
    while(stack.length && visited < 60000) {
      const directory = stack.pop(); let entries;
      try {entries=await fs.promises.readdir(directory,{withFileTypes:true});} catch {continue;}
      for(const entry of entries) {
        if(entry.isDirectory()){stack.push(path.join(directory,entry.name));continue;}
        if(!entry.isFile() || ++visited>60000) continue;
        const ext=path.extname(entry.name).toLowerCase();
        if(!IMG_EXT.has(ext) && !VID_EXT.has(ext))continue;
        try {const stat=await fs.promises.stat(path.join(directory,entry.name));if(stat.size>=1024)out.push({rel:path.relative(MEDIA_CACHE_ROOT,path.join(directory,entry.name)),ext,kind:kindOf(ext),size:stat.size,mtime:stat.mtimeMs});} catch {}
      }
    }
    mediaIndex=out.sort((a,b)=>b.mtime-a.mtime);mediaIndexAt=Date.now();changed();
    return mediaIndex;
  })();
  try{return await mediaIndexTask;}finally{mediaIndexTask=null;}
}
function getMediaIndex(){if(Date.now()-mediaIndexAt>5*60*1000)buildMediaIndex().catch(()=>{});return mediaIndex;}
function safeCachePath(rel) {
  if (!MEDIA_CACHE_ROOT) return null;
  const fp = path.resolve(MEDIA_CACHE_ROOT, rel);
  if (!fp.startsWith(path.resolve(MEDIA_CACHE_ROOT) + path.sep)) return null;
  return fp;
}
const CTYPE = { ".pdf":"application/pdf", ".mp3":"audio/mpeg", ".m4a":"audio/mp4", ".aac":"audio/aac", ".amr":"audio/amr", ".ogg":"audio/ogg", ".wav":"audio/wav", ".png": "image/png", ".jpg": "image/jpeg", ".jpeg": "image/jpeg", ".gif": "image/gif", ".webp": "image/webp", ".bmp": "image/bmp", ".mp4": "video/mp4", ".webm": "video/webm", ".mov": "video/quicktime" };

function extOf(url, ctype) {
  const m = (url.split("?")[0].match(/\.([a-z0-9]{2,5})$/i) || [])[1];
  if (m) return "." + m.toLowerCase();
  if (ctype) { if (/jpeg|jpg/.test(ctype)) return ".jpg"; if (/png/.test(ctype)) return ".png"; if (/gif/.test(ctype)) return ".gif"; if (/mp4/.test(ctype)) return ".mp4"; if (/pdf/.test(ctype)) return ".pdf"; }
  return ".bin";
}
const mediaQueue = new Map();
const downloadStates = new Map();
const mediaSizes = new Map();
function validateLocalMedia(record) {
  if (record.mediaLocal && (typeof record.mediaLocal !== 'string' || !/^media\/[\w.-]+$/.test(record.mediaLocal) || !mediaSizes.has(record.mediaLocal.slice(6)))) {
    delete record.mediaLocal;
  }
  return record;
}
let mediaWorkers = 0;
function downloadMedia(rec) {
  const id = String(rec.msgId);
  if (downloadedMedia.has(id) || mediaQueue.has(id) || mediaView(rec).mediaKind === 'link') return;
  mediaQueue.set(id, rec); downloadStates.set(id,'queued'); changed();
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
    downloadStates.set(id,'downloading'); changed();
    const attachment = await fetchAttachment(rec,{directory:MEDIA_DIR,basename:id.replace(/[^a-zA-Z0-9_-]/g,'_')});
    const file = attachment.file; mediaSizes.set(file,attachment.size); downloadStates.set(id,'saved'); changed();
    const stored = messages.get(id);
    if (stored) {stored.mediaLocal = 'media/' + file; msgStream.write(JSON.stringify(stored)+'\n'); scheduleOriginalSeeds();}
    log('attachment saved');
  } catch {downloadStates.set(id,'failed');changed();log('attachment could not be saved; original URL retained');}
  finally {if (!messages.get(id)?.mediaLocal) downloadedMedia.delete(id);}
}

// ---------- in-memory state -------------------------------------------------
const messages = new Map();   // msgId -> last captured record
const msgIdByCliId = new Map(); // cliMsgId -> msgId (cross-index for multi-undo / E2EE / reactions)
const reactionsByMsgId = new Map(); // msgId -> Map<fromUid, {fromUid, rIcon, rType, ts, conversationId, isGroup, targetCliMsgId}>
const pendingReactionsByCliId = new Map(); // cliMsgId -> Map<fromUid, reactionRecord> (for reactions arriving before msg)
const controls = [];          // bounded ring buffer of group/control events (max 1000)
const recalls = [];           // list of { at, type, conversationId, msgIds, originals:[...] }
const flows = [];             // bounded ring buffer of runtime flow events
let lastDiagnostics = null;
const seenActionTypes = new Set();
const recalledIds = new Set(); // msgIds known to be recalled
const recalledCliIds = new Set(); // cliMsgIds known to be recalled (cross-deduplication)
const conversations = new Map();
const CONVERSATIONS_LOG = path.join(DATA_DIR,'conversations.jsonl');
function noteConversation(record, persist = true) {
  if (!record?.conversationId) return;
  const id = String(record.conversationId), previous = conversations.get(id) || {}, next = {...previous};
  // Skip placeholder self-names (convName equal to the id, with or without the 'g'
  // group prefix): they are not real names and only mask a later real one.
  const rawName = typeof record.convName === 'string' ? record.convName.trim() : '';
  if (rawName && rawName !== id && 'g' + rawName !== id && rawName !== 'g' + id) next.convName = rawName.slice(0,256);
  if (typeof record.isGroup === 'boolean') next.isGroup = record.isGroup;
  if (JSON.stringify(previous) !== JSON.stringify(next)) {conversations.set(id,next); if (persist) {conversationStream.write(JSON.stringify({conversationId:id,...next})+'\n');changed();}}
}
const nameByUid = new Map();   // uid -> display name (message/reaction/member dName, profile cache)
const NAMES_LOG = path.join(DATA_DIR, 'names.jsonl');
let nameStream = null;

function noteName(uid, dName) {
  if (uid == null || typeof dName !== 'string') return;
  const id = String(uid), clean = dName.trim().slice(0, 256);
  if (!id || !clean || clean === 'undefined') return;
  if (id === clean || !/^[A-Za-z0-9_.:-]{1,64}$/.test(id)) return;
  if (nameByUid.get(id) === clean) return;
  nameByUid.set(id, clean);
  if (nameStream) { nameStream.write(JSON.stringify({ uid: id, name: clean }) + '\n'); changed(); }
}
function nameOf(uid) {
  if (uid == null) return undefined;
  const u = String(uid);
  if (u === "0") return "Bạn";
  return nameByUid.get(u) || u;
}
const avatarByUid = new Map();     // uid -> avatar url, from Zalo's local profile cache
function avatarOf(uid) {
  if (uid == null) return undefined;
  return avatarByUid.get(String(uid)) || undefined;
}

const HERE = __dir;
function toast(title, message) {
  try {
    spawn("powershell.exe", ["-NoProfile", "-WindowStyle", "Hidden", "-ExecutionPolicy", "Bypass",
      "-File", path.join(HERE, "toast.ps1"), "-Title", title, "-Message", message],
      { detached: true, stdio: "ignore" }).unref();
  } catch (e) {}
}

async function loadExisting() {
  const invalid = () => {invalidRecords++;};
  for(const file of await listFiles(MEDIA_DIR)) mediaSizes.set(file.name,file.size);
  await readRecords(NAMES_LOG,record=>{if(!record||typeof record.uid!=='string'||typeof record.name!=='string')return false;noteName(record.uid,record.name);return true;},invalid);
  await readRecords(CONVERSATIONS_LOG,record=>{if(!record || typeof record.conversationId!=='string')return false;noteConversation(record,false);return true;},invalid);
  await readRecords(MESSAGES_LOG,record=>{
    if(!record || !record.msgId)return false;
    const mid = String(record.msgId);
    const hadLocalMedia = Boolean(record.mediaLocal);
    validateLocalMedia(record);
    const merged = mergeCapturedOriginal(messages.get(mid), record, isUsableOriginal);
    messages.set(mid,merged);noteConversation({...merged,...conversations.get(String(merged.conversationId))},false);noteName(merged.fromUid,merged.dName);
    if(merged.cliMsgId)msgIdByCliId.set(String(merged.cliMsgId),mid);
    if (merged.mediaLocal) {
      downloadedMedia.add(mid);
      downloadStates.delete(mid);
    } else if (hadLocalMedia && mediaView(merged).mediaKind !== 'link' && mediaCandidates(merged).some(trustedMediaUrl)) {
      downloadStates.set(mid,'failed');
    }
    return true;
  },invalid);
  await readRecords(REACTIONS_LOG,record=>{
    if(!record || (!record.targetMsgId && !record.targetCliMsgId) || !record.fromUid)return false;
    if (record.dName) noteName(record.fromUid, record.dName);
    indexReaction(record);return true;
  },invalid);
  await readRecords(CONTROLS_LOG,record=>{
    if(!record || typeof record.act!=='string')return false;
    controls.push(record);if(controls.length>1000)controls.shift();return true;
  },invalid);
  const recallKeys = new Set();
  await readRecords(RECALLS_LOG,record=>{
    if(!record || typeof record.type!=='string' || !Array.isArray(record.originals) || record.originals.some(item=>!item || typeof item!=='object') || !Array.isArray(record.msgIds))return false;
    const key=JSON.stringify([record.type,record.at,record.conversationId,record.msgIds,record.originals]);
    if(!recallKeys.has(key)){recallKeys.add(key);record.originals.forEach(validateLocalMedia);recalls.push(record);indexRecall(record);}return true;
  },invalid);
  await readRecords(seenPath,record=>{if(typeof record?.key!=='string')return false;seenRecalls.add(record.key);return true;},invalid);
  await readRecords(FLOWS_LOG,record=>{if(!record || typeof record.stage!=='string')return false;flows.push(record);if(flows.length>500)flows.shift();return true;},invalid);
  log(`loaded ${messages.size} messages, ${recalls.length} recalls, ${flows.length} flows; skipped ${invalidRecords} damaged records`);
}
const msgStream = makeWriter(MESSAGES_LOG);
const recallStream = makeWriter(RECALLS_LOG);
const conversationStream = makeWriter(CONVERSATIONS_LOG);
const seenStream = makeWriter(seenPath);
const flowStream = makeWriter(FLOWS_LOG);
const reactionStream = makeWriter(REACTIONS_LOG);
nameStream = makeWriter(NAMES_LOG);
const controlStream = makeWriter(CONTROLS_LOG);
const writers = [msgStream,recallStream,conversationStream,seenStream,flowStream,reactionStream,nameStream,controlStream];
function log(...a) { console.log(new Date().toISOString().slice(11, 19), ...a); }

// ---------- record handlers -------------------------------------------------
const PLACEHOLDER_RE = /^\s*[\[(]?(?:(?:tin nhắn (?:đã (?:được |bị )?)?|đã (?:được |bị )?)?(?:thu h[ồo]i|x[oó]a(?:\s+bởi\s+[^.!]+)?|tự\s+x[oó]a)|(?:this |the )?message (?:was |has been )?(?:recalled|unsent|deleted(?:\s+by\s+[^.!]+)?)|you unsent a message|unsent a message)[\])\s.!]*$/i;
function isRecallMsgType(record) {
  if (!record || typeof record !== 'object') return false;
  if (record.e2eeStatus === 3007 || record.e2eeStatus === '3007') return true;
  if (record.content && typeof record.content === 'object' && 'deleteMsg' in record.content) return true;
  if (typeof record.content === 'string' && record.content.startsWith('{') && record.content.includes('"deleteMsg"')) {
    try { const parsed = JSON.parse(record.content); if (parsed && typeof parsed === 'object' && 'deleteMsg' in parsed) return true; } catch {}
  }
  const mt = record.msgType;
  if (mt === 20 || mt === -27 || mt === -28) return true;
  const mtl = mt != null ? String(mt).toLowerCase() : '';
  return ['20', '-27', '-28', 'chat.undo', 'chat.delete.everyone', 'chat.delete', 'chat.vanish'].includes(mtl);
}
function isEmptyContent(c) {
  if (c == null) return true;
  if (typeof c === "string") return c.trim() === "" || PLACEHOLDER_RE.test(c);
  if (typeof c === "object") {
    const s = c.title || c.text || c.caption || c.description || "";
    return s === "" || PLACEHOLDER_RE.test(String(s));
  }
  return false;
}
function isUsableOriginal(record) {
  if (!record || typeof record !== 'object' || isRecallMsgType(record)) return false;
  return !isEmptyContent(record.content) || !isEmptyContent(textOfMsg(record)) || !!mediaView(record).media;
}
function applyReactionToMap(store, key, rec) {
  let perMsg = store.get(key);
  if (!perMsg) {
    perMsg = new Map();
    store.set(key, perMsg);
  }
  const uid = String(rec.fromUid || '');
  if (!rec.rIcon && rec.rType === -1) perMsg.delete(uid);
  else perMsg.set(uid, {
    fromUid: uid,
    rIcon: String(rec.rIcon || ''),
    rType: rec.rType ?? 0,
    ts: rec.ts || rec.at || Date.now(),
    conversationId: String(rec.conversationId || ''),
    isGroup: rec.isGroup,
    targetCliMsgId: rec.targetCliMsgId ? String(rec.targetCliMsgId) : '',
  });
}
function indexReaction(rec) {
  const targetId = String(rec.targetMsgId || (rec.targetCliMsgId ? msgIdByCliId.get(String(rec.targetCliMsgId)) : '') || '');
  if (!targetId) {
    if (rec.targetCliMsgId) {
      const cli = String(rec.targetCliMsgId);
      applyReactionToMap(pendingReactionsByCliId, cli, rec);
      if (pendingReactionsByCliId.size > 2000) pendingReactionsByCliId.delete(pendingReactionsByCliId.keys().next().value);
    }
    return;
  }
  applyReactionToMap(reactionsByMsgId, targetId, rec);
  if (!messages.has(targetId)) scheduleReactionBackfill(targetId, rec.conversationId);
}
function attachPendingReactions(cliMsgId, msgId) {
  if (!cliMsgId || !msgId) return;
  const pending = pendingReactionsByCliId.get(String(cliMsgId));
  if (!pending) return;
  pendingReactionsByCliId.delete(String(cliMsgId));
  for (const r of pending.values()) {
    applyReactionToMap(reactionsByMsgId, String(msgId), { ...r, targetMsgId: String(msgId) });
  }
}
function allReactionRecords() {
  const out = [];
  for (const [targetMsgId, perMsg] of reactionsByMsgId) {
    for (const r of perMsg.values()) {
      out.push({ at: r.ts || Date.now(), targetMsgId, targetCliMsgId: r.targetCliMsgId || '', conversationId: r.conversationId || '', isGroup: r.isGroup, fromUid: r.fromUid, rIcon: r.rIcon, rType: r.rType, ts: r.ts });
    }
  }
  for (const [targetCliMsgId, perMsg] of pendingReactionsByCliId) {
    for (const r of perMsg.values()) {
      out.push({ at: r.ts || Date.now(), targetMsgId: '', targetCliMsgId, conversationId: r.conversationId || '', isGroup: r.isGroup, fromUid: r.fromUid, rIcon: r.rIcon, rType: r.rType, ts: r.ts });
    }
  }
  return out;
}
function comparableEditText(record) {
  const raw = String(textOfMsg(record) || '').trim();
  if (!raw || PLACEHOLDER_RE.test(raw)) return '';
  if (raw.startsWith('{') && raw.endsWith('}')) {
    try {
      const obj = JSON.parse(raw);
      if (obj && typeof obj === 'object' && !Array.isArray(obj)) {
        const inner = ['text', 'caption', 'title', 'description'].map(k => obj[k]).find(v => typeof v === 'string' && v.trim());
        return inner && !PLACEHOLDER_RE.test(inner) ? inner.trim() : '';
      }
    } catch {}
  }
  return raw;
}
function reactionsSummary(msgId) {
  const perMsg = reactionsByMsgId.get(String(msgId || ''));
  if (!perMsg || !perMsg.size) return undefined;
  const grouped = new Map();
  for (const r of perMsg.values()) {
    const key = r.rIcon || ('#' + r.rType);
    const cur = grouped.get(key) || { icon: key, rType: r.rType, count: 0, users: [] };
    cur.count++;
    const uname = nameOf(r.fromUid);
    const label = uname && uname !== String(r.fromUid) ? uname : ('Người dùng #' + String(r.fromUid || '').slice(-4));
    if (label && !cur.users.includes(label) && cur.users.length < 10) cur.users.push(label);
    grouped.set(key, cur);
  }
  return [...grouped.values()];
}
function onReaction(rec) {
  if (!rec || (!rec.targetMsgId && !rec.targetCliMsgId) || !rec.fromUid) return;
  const dName = typeof rec.dName === 'string' ? rec.dName.trim().slice(0, 256) : '';
  if (dName) noteName(rec.fromUid, dName);
  const entry = {
    at: rec._at || Date.now(),
    targetMsgId: rec.targetMsgId ? String(rec.targetMsgId) : (msgIdByCliId.get(String(rec.targetCliMsgId)) || ''),
    targetCliMsgId: rec.targetCliMsgId ? String(rec.targetCliMsgId) : '',
    conversationId: String(rec.conversationId || ''),
    isGroup: rec.isGroup,
    fromUid: String(rec.fromUid),
    dName: dName || undefined,
    rIcon: String(rec.rIcon || '').slice(0, 32),
    rType: Number.isSafeInteger(rec.rType) ? rec.rType : 0,
    ts: timestampMs(rec.ts),
  };
  indexReaction(entry);
  reactionStream.write(JSON.stringify(entry) + '\n');
  changed();
}
function onControl(rec) {
  if (!rec || typeof rec.act !== 'string' || !rec.act) return;
  if (rec.conversationId && rec.convName) noteConversation({ conversationId: rec.conversationId, convName: rec.convName, isGroup: rec.isGroup !== false });
  // learn the actor's display name from the event so join/leave rows resolve a name
  // (instead of a raw uid) everywhere nameOf() is used, now and for past records.
  if (rec.actorUid && rec.actorName) noteName(rec.actorUid, rec.actorName);
  const entry = {
    at: rec._at || Date.now(),
    act: String(rec.act).slice(0, 64),
    conversationId: String(rec.conversationId || ''),
    convName: String(rec.convName || '').slice(0, 256),
    actorUid: String(rec.actorUid || ''),
    isGroup: rec.isGroup !== false,
    ts: timestampMs(rec.ts) || rec._at || Date.now(),
  };
  controls.push(entry);
  if (controls.length > 1000) controls.shift();
  controlStream.write(JSON.stringify(entry) + '\n');
  changed();
}
function onMessage(rec) {
  if (!rec || !rec.msgId) return;
  rec.msgId = String(rec.msgId);
  if (rec.cliMsgId) {
    msgIdByCliId.set(String(rec.cliMsgId), rec.msgId);
    attachPendingReactions(rec.cliMsgId, rec.msgId);
  }
  noteConversation(rec);
  connection.capturedThisRun++;
  scheduleOriginalSeeds();
  noteName(rec.fromUid, rec.dName);
  const prev = messages.get(rec.msgId);
  if (rec.fromQuote === true && prev && isUsableOriginal(prev)) {
    if (!prev.cliMsgId && rec.cliMsgId) {
      prev.cliMsgId = String(rec.cliMsgId);
      msgStream.write(JSON.stringify(prev) + '\n');
    }
    return;
  }
  const prevText = prev && isUsableOriginal(prev) ? comparableEditText(prev) : '';
  const nextText = isUsableOriginal(rec) ? comparableEditText(rec) : '';
  const merged = mergeCapturedOriginal(prev,{...rec,capturedAt:rec._at},isUsableOriginal);
  if (!merged.quote && prev?.quote) merged.quote = prev.quote;
  if (prevText && nextText && prevText !== nextText) {
    const history = Array.isArray(prev.editHistory) ? [...prev.editHistory] : [];
    if (!history.length || history[history.length - 1].content !== prevText) {
      history.push({ at: rec._at || Date.now(), content: prevText.slice(0, 4000) });
      if (history.length > 20) history.shift();
    }
    merged.editHistory = history;
  } else if (prev?.editHistory) {
    merged.editHistory = prev.editHistory;
  }
  messages.set(rec.msgId,merged); changed();
  msgStream.write(JSON.stringify(merged)+'\n');
  if (mediaView(merged).media && !merged.mediaLocal) downloadMedia(merged);
}

function indexRecall(record) {
  for (const id of record.msgIds) recalledIds.add(String(id));
  for (const original of record.originals) {
    if (original.cliMsgId) recalledCliIds.add(String(original.cliMsgId));
  }
}

function isRecalledMessage(message) {
  const id = String(message.msgId), cli = String(message.cliMsgId || '');
  return recalledIds.has(id) || recalledCliIds.has(id) || !!cli && (recalledIds.has(cli) || recalledCliIds.has(cli));
}

function onRecall(rec) {
  noteConversation(rec);
  // Global sidebar-based recall: carries the original preview text directly (no msgId).
  if (rec.type === "SIDEBAR_RECALL") {
    const entry = {
      at: rec._at || Date.now(), type: rec.type, conversationId: rec.conversationId, convName: rec.convName,
      msgIds: [], originals: [{ content: rec.originalText, dName: rec.convName, source: "sidebar" }],
    };
    recalls.push(entry); changed();
    recallStream.write(JSON.stringify(entry) + "\n");
    log('RECALL (sidebar): preview preserved');
    toast(`🔓 Thu hồi trong "${rec.convName || "hội thoại"}"`, String(rec.originalText || "").slice(0, 180));
    return;
  }
  if (rec.type === 'HISTORY_RECALL') connection.historyRecallsObserved = (connection.historyRecallsObserved || 0) + (rec.msgIds || []).length;
  // Cross-resolve cliMsgIds -> msgId if primary msgId is missing from archive
  const resolvedPairs = (rec.msgIds || []).map((rawId, idx) => {
    const s = String(rawId);
    const cli = Array.isArray(rec.cliMsgIds) && rec.cliMsgIds[idx] != null ? String(rec.cliMsgIds[idx]) : null;
    if (messages.has(s)) return { id: s, cli: cli || (messages.get(s)?.cliMsgId ? String(messages.get(s).cliMsgId) : null) };
    const mappedSelf = msgIdByCliId.get(s);
    if (mappedSelf && messages.has(mappedSelf)) return { id: mappedSelf, cli: cli || s };
    const mappedCli = cli ? msgIdByCliId.get(cli) : null;
    if (mappedCli && messages.has(mappedCli)) return { id: mappedCli, cli };
    return { id: s, cli };
  });
  const alreadyRecalled = ({ id, cli }) => {
    if (recalledIds.has(id) || recalledCliIds.has(id)) return true;
    if (cli && (recalledIds.has(cli) || recalledCliIds.has(cli))) return true;
    const stored = messages.get(id);
    if (stored?.cliMsgId && (recalledIds.has(String(stored.cliMsgId)) || recalledCliIds.has(String(stored.cliMsgId)))) return true;
    return false;
  };
  const freshPairs = resolvedPairs.filter(pair => !alreadyRecalled(pair));
  const msgIds = unseenRecallIds(freshPairs.map(pair => pair.id), recalledIds);
  if (!msgIds.length) return;
  const cliById = new Map();
  for (const pair of freshPairs) {
    if (pair.cli && !cliById.has(pair.id)) cliById.set(pair.id, pair.cli);
    if (pair.cli && pair.cli !== pair.id && !msgIdByCliId.has(pair.cli)) msgIdByCliId.set(pair.cli, pair.id);
  }
  const originals = msgIds.map((id) => {
    const m = messages.get(id);
    const cli = m?.cliMsgId ? String(m.cliMsgId) : cliById.get(id);
    return m && isUsableOriginal(m) ? { msgId: id, cliMsgId: cli, fromUid: m.fromUid, toUid: m.toUid, msgType: m.msgType, ts: m.ts, dName: m.dName, content: m.content, full: m.full, media:m.media, mediaLocal:m.mediaLocal, editHistory:m.editHistory, quote:m.quote }
             : { msgId: id, cliMsgId: cli, missing: true, fromUid:rec.fromUid, dName:rec.dName, ts:timestampMs(rec.sentAt) };
  });
  const entry = { at: rec._at || Date.now(), sentAt:timestampMs(rec.sentAt), type: rec.type, recallReason: rec.recallReason || undefined, conversationId: rec.conversationId, msgIds, originals, rawAction: rec.action };
  recalls.push(entry); changed();
  indexRecall(entry);
  recallStream.write(JSON.stringify(entry) + "\n");
  scheduleRecallBackfill(entry);
  // Loading old history must not emit a burst of new-message desktop alerts.
  if (rec.type === 'HISTORY_RECALL') return;
  scheduleOriginalSeeds();
  const found = originals.filter((o) => !o.missing).length;
  log(`RECALL (${rec.type}${rec.recallReason ? '/' + rec.recallReason : ''}) ids=${msgIds.length} original-content-found=${found}`);
  // desktop notification with the recovered original (if any)
  const recovered = originals.find((o) => !o.missing);
  const who = recovered ? nameOf(recovered.fromUid) : "Ai đó";
  const text = recovered ? (textOfMsg(recovered) || (mediaView(recovered).media ? '[Media]' : '')) : null;
  const toastTitle = rec.recallReason === 'delete_everyone' ? `🗑️ ${who} / Admin vừa xóa 1 tin cho mọi người`
    : rec.recallReason === 'vanish' ? `⏳ 1 tin tự xóa vừa biến mất`
    : `🔓 ${who} vừa thu hồi 1 tin`;
  toast(toastTitle, text ? String(text).slice(0, 180) : "(không có bản gốc đã lưu)");
}

// ---------- recall original backfill from Zalo's local FTS index ------------
// When a recall arrives for a message the archive never saw (e.g. Zalo synced
// an already-recalled history item), Zalo's own FTS index often still holds the
// content keyed by msgId. Backfill it so "Thiếu bản gốc" becomes recoverable.
const backfillAttempted = new Set();
let backfillBusy = false;
function scheduleRecallBackfill(entry) {
  if (!entry || !Array.isArray(entry.originals) || !entry.originals.some(o => o && o.missing && o.msgId)) return;
  setTimeout(() => { backfillRecallOriginals(entry).catch(() => {}); }, 400);
}
async function backfillRecallOriginals(entry) {
  if (backfillBusy || officialOnly) return;
  const pending = (entry.originals || []).filter(o => o && o.missing && o.msgId && !backfillAttempted.has(String(o.msgId)));
  if (!pending.length) return;
  for (const o of pending) backfillAttempted.add(String(o.msgId));
  backfillBusy = true;
  try {
    const session = await readZaloHistorySession(attached.values());
    if (!session) return;
    for (const o of pending) {
      const result = await readZaloMessageHistory(log, { limit: 5, msgId: String(o.msgId), session });
      if (!result?.available) return;
      const hit = (result.items || []).find(it => String(it.msgId) === String(o.msgId) &&
        typeof it.content === 'string' && it.content.trim() && !PLACEHOLDER_RE.test(it.content.trim()));
      if (!hit) continue;
      const msgId = String(o.msgId);
      const record = {
        msgId, cliMsgId: o.cliMsgId || undefined,
        fromUid: hit.fromUid || o.fromUid || undefined,
        conversationId: entry.conversationId,
        msgType: hit.msgType || 'webchat',
        content: hit.content,
        ts: hit.ts || timestampMs(o.ts),
        dName: o.dName || undefined,
        source: 'zalo-fts',
      };
      const existing = messages.get(msgId);
      if (existing && isUsableOriginal(existing)) { o.missing = false; o.source = 'archive-late'; }
      else {
        messages.set(msgId, record);
        msgStream.write(JSON.stringify(record) + '\n');
        o.missing = false; o.content = record.content; o.msgType = record.msgType; o.ts = record.ts; o.source = 'zalo-fts';
        log(`recall backfill: restored original ${msgId} from Zalo FTS index`);
      }
      await rewriteRecalls();
      changed();
      scheduleOriginalSeeds();
    }
  } catch (e) {
    log('recall backfill failed: ' + (e && e.message));
  } finally { backfillBusy = false; }
}

// ---------- reaction target backfill from Zalo's local FTS index -------------
// Reactions often target messages the archive never captured (a reaction on an
// old message while the chat was closed). Zalo's own FTS index still holds the
// content keyed by msgId — backfill a lightweight record so the reaction list in
// the activity panel shows real text/sender instead of "Tin #<id>". Same local
// read-only source as the recall backfill above; no network, no API call.
const reactionBackfillQueue = new Map(); // msgId -> {conversationId, attempts}
let reactionBackfillTimer = null;
let reactionBackfillBusy = false;
function scheduleReactionBackfill(targetMsgId, conversationId) {
  const id = String(targetMsgId || '');
  if (!id || messages.has(id)) return;
  const existing = reactionBackfillQueue.get(id);
  if (existing) { existing.conversationId = existing.conversationId || String(conversationId || ''); return; }
  reactionBackfillQueue.set(id, { conversationId: String(conversationId || ''), attempts: 0 });
  if (reactionBackfillTimer) return;
  reactionBackfillTimer = setTimeout(() => { reactionBackfillTimer = null; backfillReactionTargets().catch(() => {}); }, 800);
}
function retryReactionBackfill(delayMs) {
  if (reactionBackfillTimer) return;
  reactionBackfillTimer = setTimeout(() => { reactionBackfillTimer = null; backfillReactionTargets().catch(() => {}); }, delayMs);
}
async function backfillReactionTargets() {
  if (reactionBackfillBusy || !reactionBackfillQueue.size) return;
  const pending = [...reactionBackfillQueue.entries()];
  reactionBackfillBusy = true;
  try {
    const session = await readZaloHistorySession(attached.values());
    // No FTS session yet (e.g. right after startup, before CDP attach) — keep
    // the queue and retry instead of silently dropping the targets.
    if (!session) { retryReactionBackfill(15000); return; }
    let available = true;
    for (const [msgId, info] of pending) {
      if (messages.has(msgId) || info.attempts >= 3) { reactionBackfillQueue.delete(msgId); continue; }
      const result = await readZaloMessageHistory(log, { limit: 5, msgId, session });
      if (!result?.available) { available = false; break; }
      const hit = (result.items || []).find(it => String(it.msgId) === msgId &&
        typeof it.content === 'string' && it.content.trim() && !PLACEHOLDER_RE.test(it.content.trim()));
      reactionBackfillQueue.delete(msgId);
      if (!hit) continue;
      const record = {
        msgId,
        fromUid: hit.fromUid || undefined,
        conversationId: info.conversationId || undefined,
        msgType: hit.msgType || 'webchat',
        content: hit.content,
        ts: hit.ts || undefined,
        source: 'zalo-fts',
      };
      messages.set(msgId, record);
      msgStream.write(JSON.stringify(record) + '\n');
      log(`reaction backfill: restored message ${msgId} from Zalo FTS index`);
    }
    changed();
    if (!available) for (const [msgId, info] of pending) {
      if (!messages.has(msgId) && info.attempts < 3 && !reactionBackfillQueue.has(msgId)) {
        reactionBackfillQueue.set(msgId, { conversationId: info.conversationId, attempts: info.attempts + 1 });
      }
    }
    if (reactionBackfillQueue.size) retryReactionBackfill(15000);
  } catch (e) {
    log('reaction backfill failed: ' + (e && e.message));
  } finally { reactionBackfillBusy = false; }
}
async function rewriteRecalls() {
  try {
    await recallStream.flush();
    const tmp = RECALLS_LOG + '.tmp';
    const body = recalls.map(r => JSON.stringify(r)).join('\n') + (recalls.length ? '\n' : '');
    await fs.promises.writeFile(tmp, body);
    await fs.promises.rename(tmp, RECALLS_LOG);
  } catch (e) { log('recalls rewrite failed: ' + (e && e.message)); }
}

function noteGhost(action, at) {
  const key = action === 'seen' ? 'suppressedSeen' : action === 'typing' ? 'suppressedTyping' : action === 'online' ? 'suppressedOnline' : null;
  if (!key) return;
  ghostStats[key]++; ghostStats.lastAt = at || Date.now();
  if (ghostStats[key] === 1 || ghostStats[key] % 25 === 0) log(`ghost: suppressed ${action} x${ghostStats[key]}`);
}

function handleRecord(obj) {
  const { kind, data, at } = obj;
  if (kind === "msg") { data._at = at; onMessage(data); }
  else if (kind === "recall") { data._at = at; onRecall(data); }
  else if (kind === "conversation") {noteConversation(data);}
  else if (kind === "ghost") { noteGhost(data?.action, at); }
  else if (kind === "reaction") { data._at = at; onReaction(data); }
  else if (kind === "control") { data._at = at; onControl(data); }
  else if (kind === "names") { if (Array.isArray(data)) { let learned = 0; for (const p of data) { if (Array.isArray(p) && p[0] != null && p[1]) { noteName(p[0], p[1]); learned++; } } if (learned) changed(); } }
  else if (kind === "flow") {
    const entry = { at: at || Date.now(), ...data };
    flows.push(entry);
    if (flows.length > 500) flows.shift();
    flowStream.write(JSON.stringify(entry) + "\n");
    // hook.js reports suppressed requests as flows with stage "ghost".
    if (data?.stage === 'ghost') noteGhost(data.action, at);
  }
  else if (kind === "diagnostics") {
    const incoming = { at: at || Date.now(), ...data };
    const prevReady = lastDiagnostics && lastDiagnostics.discoveredPath && lastDiagnostics.discoveredPath !== 'pending';
    const incomingPending = !incoming.discoveredPath || incoming.discoveredPath === 'pending';
    if (!prevReady || !incomingPending || (incoming.at - (lastDiagnostics.at || 0)) > 60000) {
      lastDiagnostics = incoming;
    }
    if (data?.zaloVersion && !connection.zaloVersion) connection.zaloVersion = String(data.zaloVersion).slice(0, 64);
  }
  else if (kind === "action-type") { if (!seenActionTypes.has(data)) { seenActionTypes.add(data); } }
  else if (kind === "hook-status") {
    if (typeof data === 'string' && (data.startsWith('msg-store-found') || data.startsWith('installed-'))) connection.hookInstalled = true;
    log('hook:', ['msg-store-found','msg-store-not-found','installed-v3-overlay'].includes(data) ? data : 'status update');
  }
  else if (kind === "error") { log('hook reported an error'); }
}

// ---------- minimal CDP client ---------------------------------------------
class CDP {
  constructor(wsUrl, targetId, label, targetType='page') {
    this.wsUrl = wsUrl; this.targetId = targetId; this.label = label;
    this.id = 0; this.pending = new Map(); this.ws = null; this.alive = false;
    this.sessionId = null; this.hasOverlay = false;
    this.targetType=targetType;this.socketIds=new Set();this.wireCounts={};
    this.fetchEnabled=false;this.pausedFetches=new Set();
    this.wire=new CdpMessageObserver(handleRecord,counts=>{for(const [key,value]of Object.entries(counts)){connection[key]=(connection[key]||0)+value-(this.wireCounts[key]||0);}this.wireCounts=counts;});
  }
  connect() {
    if (pipeBrowser) {
      return pipeBrowser.attach(this.targetId, message => this._onMsg(JSON.stringify(message)), () => { this.alive = false; this.sessionId = null; this.wire.clear();this.socketIds.clear(); })
        .then(sessionId => { this.sessionId = sessionId; this.alive = true; });
    }
    return new Promise((resolve, reject) => {
      const ws = new WebSocket(this.wsUrl);
      this.ws = ws;
      const timeout = setTimeout(() => { reject(new Error('CDP connection timeout')); this.close(); }, 10000);
      ws.addEventListener("open", () => { clearTimeout(timeout); this.alive = true; resolve(); });
      ws.addEventListener("error", () => { clearTimeout(timeout); if (!this.alive) reject(new Error("ws error")); });
      ws.addEventListener("close", () => {
        clearTimeout(timeout);
        reject(new Error('CDP connection closed'));
        this.close();
      });
      ws.addEventListener("message", (ev) => this._onMsg(ev.data));
    });
  }
  close() {
    this.alive = false;
    this.wire.clear();
    this.socketIds.clear();
    for (const { reject, timer } of this.pending.values()) {
      clearTimeout(timer);
      reject(new Error('CDP closed'));
    }
    this.pending.clear();
    if (pipeBrowser && this.sessionId) {
      const sid = this.sessionId;
      this.sessionId = null;
      pipeBrowser.detach(sid);
    }
    if (this.ws) {
      try { this.ws.close(); } catch {}
      this.ws = null;
    }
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
    if (m.method === 'Fetch.requestPaused' && m.params) { this._onFetchPaused(m.params).catch(() => {}); return; }
    if (m.id && this.pending.has(m.id)) {
      const { resolve, reject, timer } = this.pending.get(m.id);
      this.pending.delete(m.id);
      clearTimeout(timer);
      m.error ? reject(new Error(m.error.message || JSON.stringify(m.error))) : resolve(m.result);
      return;
    }
    if (m.method === "Runtime.bindingCalled" && m.params && m.params.name === "__zcap") {
      try {
        const parsed = JSON.parse(m.params.payload);
        if (parsed.kind === 'hook-status' && typeof parsed.data === 'string' && (parsed.data.startsWith('msg-store-found') || parsed.data.startsWith('installed-'))) {
          const wasActive = this.hasOverlay;
          this.hasOverlay = true;
          this.pushGhostConfig().catch(() => {});
          if (!wasActive) this.seedOriginals().catch(() => {});
        }
        handleRecord(parsed);
      } catch (e) {}
    }
    if (m.method === "Page.loadEventFired") {
      // Zalo reloaded: the auto-injected hook re-ran with a fresh window, so re-seed
      // disk originals into the page for the overlay.
      setTimeout(() => {
        if (this.hasOverlay) this.seedOriginals().catch(() => {});
        this.pushGhostConfig().catch(() => {});
      }, 1500);
    }
  }
  send(method, params) {
    if (pipeBrowser) return pipeBrowser.request(method, params || {}, this.sessionId);
    if (!this.alive || this.ws?.readyState !== WebSocket.OPEN) return Promise.reject(new Error('CDP closed'));
    const id = ++this.id;
    return new Promise((resolve, reject) => {
      const timer = setTimeout(() => { this.pending.delete(id); reject(new Error("timeout " + method)); }, 15000);
      this.pending.set(id, { resolve, reject, timer });
      try { this.ws.send(JSON.stringify({ id, method, params: params || {} })); }
      catch (error) { clearTimeout(timer); this.pending.delete(id); reject(error); }
    });
  }
  // Fire a CDP method but never let a slow/unsupported target block or reject the
  // caller: resolves true if it succeeded within `ms`, false otherwise. The pending
  // request keeps its own catch so a late rejection never surfaces as unhandled.
  sendSoft(method, params, ms = 4000) {
    const p = this.send(method, params);
    p.catch(() => {});
    return Promise.race([
      p.then(() => true, () => false),
      new Promise((r) => setTimeout(() => r(false), ms)),
    ]);
  }
  async setup() {
    if(this.targetType!=='page'){
      // Workers (dedicated/shared/service) may start paused on attach and some reject
      // Network.enable outright. Release any debugger pause, then enable Network as a
      // best effort so a worker that cannot expose it is simply skipped instead of
      // failing the attach every cycle (the old await rejected -> 15s timeout spam).
      await this.sendSoft('Runtime.runIfWaitingForDebugger');
      await this.sendSoft('Network.enable');
      await this.syncGhostFetch();
      return;
    }
    await this.send("Runtime.enable");
    await this.send('Network.enable').catch(()=>{});
    await this.send("Page.enable").catch(() => {});
    await this.send("Runtime.addBinding", { name: "__zcap" });
    // Ghost mode config for future documents, then the hook itself.
    await this.syncGhostScript();
    // re-inject on future document loads (reload / SPA re-mount)
    await this.send("Page.addScriptToEvaluateOnNewDocument", { source: HOOK_SRC }).catch(() => {});
    const r = await this.send("Runtime.evaluate", { expression: HOOK_SRC, awaitPromise: false, returnByValue: true });
    if (r?.result?.value === 'installed' || r?.result?.value === 'already') {
      connection.hookInstalled = true;
      this.hasOverlay = true;
    }
    await this.pushGhostConfig();
    await this.syncGhostFetch();
    log(`[${this.label}] inject ->`, r && r.result ? r.result.value : "?");
    if (this.hasOverlay) await this.seedOriginals();
  }
  // Keep the pre-load config script and the live page in sync with ghostSettings.
  async syncGhostScript() {
    if (this.targetType !== 'page') return;
    try {
      if (this.ghostScriptId) {
        await this.send('Page.removeScriptToEvaluateOnNewDocument', { identifier: this.ghostScriptId }).catch(() => {});
        this.ghostScriptId = null;
      }
      const result = await this.send('Page.addScriptToEvaluateOnNewDocument', { source: `window.__zcapConfig=${JSON.stringify(ghostSettings)};` });
      this.ghostScriptId = result?.identifier || null;
    } catch {}
  }
  async pushGhostConfig() {
    if (this.targetType !== 'page') return;
    try {
      await this.send('Runtime.evaluate', {
        expression: `window.__zcapSetConfig&&window.__zcapSetConfig(${JSON.stringify(ghostSettings)})`,
        returnByValue: true,
      });
    } catch {}
  }
  async applyGhostSettings() {
    await this.syncGhostScript();
    await this.pushGhostConfig();
    await this.syncGhostFetch();
  }
  // CDP Fetch fallback: intercepts seen/typing at the network layer even if a
  // future Zalo build stops going through the renderer's XHR/fetch wrappers,
  // and covers worker targets where hook.js is never injected.
  async syncGhostFetch() {
    const want = ghostSupported() && (ghostSettings.hideSeen || ghostSettings.hideTyping);
    if (want === this.fetchEnabled) return;
    if (want) {
      this.fetchEnabled = await this.sendSoft('Fetch.enable', { patterns: GHOST_FETCH_PATTERNS }, 5000);
      if (!this.fetchEnabled) log(`[${this.label}] Fetch.enable unavailable; ghost falls back to hook wrappers only`);
    } else {
      await this.sendSoft('Fetch.disable', {}, 3000);
      this.fetchEnabled = false;
      for (const requestId of [...this.pausedFetches]) {
        try { await this.send('Fetch.continueRequest', { requestId }); } catch {}
        this.pausedFetches.delete(requestId);
      }
    }
  }
  async _onFetchPaused(params) {
    const requestId = params?.requestId;
    if (!requestId) return;
    const isPost = String(params?.request?.method || '').toUpperCase() === 'POST';
    const decision = isPost ? ghostFetchDecision(params?.request?.url) : null;
    try {
      if (decision) {
        this.pausedFetches.add(requestId);
        noteGhost(decision, Date.now());
        await this.send('Fetch.fulfillRequest', {
          requestId,
          responseCode: 200,
          responseHeaders: [{ name: 'content-type', value: 'application/json; charset=utf-8' }],
          body: Buffer.from(GHOST_OK_BODY).toString('base64'),
        });
      } else {
        await this.send('Fetch.continueRequest', { requestId });
      }
      this.pausedFetches.delete(requestId);
    } catch {
      try { await this.send('Fetch.continueRequest', { requestId }); } catch {}
      this.pausedFetches.delete(requestId);
    }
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
function scheduleOriginalSeeds(){if(originalSeedTimer)return;originalSeedTimer=setTimeout(()=>{originalSeedTimer=null;for(const cdp of attached.values())if(cdp.alive&&cdp.targetType==='page'&&cdp.hasOverlay)cdp.seedOriginals().catch(()=>{});},250);}
const attached = new Map(); // targetId -> CDP
function ghostSupported(){return TRANSPORT==='tcp' || TRANSPORT==='pipe';}
function ghostState(){return {...ghostSettings, supported:ghostSupported(), stats:{...ghostStats}};}
function applyGhostSettingsToPages(){
  if(!ghostSupported())return;
  for(const cdp of attached.values())if(cdp.alive)cdp.applyGhostSettings().catch(()=>{});
}
const targetBackoff = new Map(); // targetId -> { failures, retryAt }
async function listTargets() {
  if (pipeBrowser) {
    const { targetInfos } = await pipeBrowser.request('Target.getTargets');
    return targetInfos.map(target => ({ ...target, id: target.targetId, webSocketDebuggerUrl: `pipe:${target.targetId}` }));
  }
  const origin = `http://127.0.0.1:${CDP_PORT}`;
  const version = await fetch(`${origin}/json/version`, {signal:AbortSignal.timeout(3000),redirect:'error'});
  if (!version.ok) throw new Error(`CDP version HTTP ${version.status}`);
  const details = await version.json();
  const userAgent = details['User-Agent'] || details.UserAgent || '';
  if (typeof userAgent !== 'string' || !/Zalo\//.test(userAgent)) throw new Error('CDP endpoint is not Zalo');
  const res = await fetch(`${origin}/json/list`, { signal: AbortSignal.timeout(3000),redirect:'error' });
  if (!res.ok) throw new Error(`CDP HTTP ${res.status}`);
  const targets = await res.json();
  if (!Array.isArray(targets)) throw new Error('Invalid CDP target list');
  return targets.filter(target => {
    try {
      const url = new URL(target.webSocketDebuggerUrl);
      return url.protocol === 'ws:' && ['127.0.0.1','localhost'].includes(url.hostname) && Number(url.port || 80) === CDP_PORT && !url.username && !url.password;
    } catch { return false; }
  });
}
async function attachLoop() {
  let announced = false;
  let lastErr = null;
  for (;;) {
    try {
      const targets = await listTargets();
      connection.state = 'connected';
      if (lastErr) { log("CDP poll recovered"); lastErr = null; }
      if (!announced) { log(`CDP up via ${TRANSPORT}; ${targets.length} targets`); announced = true; }
      const targetIds = new Set(targets.map(t => t.id));
      for (const [id,cdp] of attached) {
        if (!targetIds.has(id) || !cdp.alive) { cdp.close(); attached.delete(id); }
      }
      for (const staleId of targetBackoff.keys()) {
        if (!targetIds.has(staleId)) targetBackoff.delete(staleId);
      }
      for (const t of targets.sort((a,b)=>Number(b.type==='page')-Number(a.type==='page'))) {
        if (!['page','worker','shared_worker','service_worker'].includes(t.type)) continue;
        if (/^(?:devtools|chrome-extension|chrome):/i.test(t.url || '')) continue;
        if (!t.webSocketDebuggerUrl) continue;
        if (attached.has(t.id)) { if (!attached.get(t.id).alive) attached.delete(t.id); else continue; }
        const backoff = targetBackoff.get(t.id);
        if (backoff && Date.now() < backoff.retryAt) continue;
        let label = t.type || 'renderer';
        try { label = path.basename(new URL(t.url).pathname).slice(0,40) || label; } catch {}
        const cdp = new CDP(t.webSocketDebuggerUrl, t.id, label,t.type);
        try {
          await cdp.connect(); await cdp.setup(); attached.set(t.id, cdp); targetBackoff.delete(t.id); log(`attached: ${label}`);
        }
        catch (e) {
          cdp.close();
          const failures = (backoff?.failures || 0) + 1;
          targetBackoff.set(t.id, { failures, retryAt: Date.now() + Math.min(300000, 15000 * (2 ** (failures - 1))) });
          log(`attach failed ${label} (${t.type}):`, e.message);
        }
      }
    } catch (e) {
      connection.state = 'disconnected';
      if (e.message === 'CDP endpoint is not Zalo') {
        for (const cdp of attached.values()) cdp.close();
        attached.clear();
      }
      // only log on transition, otherwise a dead port spams every 3s
      if (lastErr !== e.message) { log("CDP poll error:", e.message); lastErr = e.message; }
    }
    await new Promise((r) => setTimeout(r, 3000));
  }
}

// ---------- viewer server ---------------------------------------------------
let recallCache = {revision:-1,events:[]};
function recalledView() {
  if(recallCache.revision===revision)return recallCache.events;
  // newest first; join each recalled id with its captured original
  const events = recalls.filter(r=>r.type!=='SIDEBAR_RECALL'||!r.originals.every(o=>/^(?:Bạn:\s*)?(?:Hình ảnh|Ảnh|Sticker|Nhãn dán|Video)$/i.test(String(o.content||'').trim()))).map((r) => ({
    at: timestampMs(r.at), sentAt:timestampMs(r.sentAt), type: r.type, recallReason: r.recallReason || undefined, conversationId: r.conversationId,
    ...conversationView(r,conversations),
    items: r.originals.map(o => {
      return resolveRecallOriginal(o, messages, isUsableOriginal, msgIdByCliId);
    }).map((o) => {
      const liveMsg = messages.get(String(o.msgId)) || (o.cliMsgId ? messages.get(msgIdByCliId.get(String(o.cliMsgId))) : undefined);
      return {
        msgId: o.msgId, from: o.fromUid, fromName: nameOf(o.fromUid) || o.dName || r.convName, fromAvatar: avatarOf(o.fromUid), to: o.toUid, msgType: o.msgType, ts: sentTime(o), dName: o.dName,
        recovered: !o.missing, source: o.source, recallReason: r.recallReason || undefined,
        text: extractText(o),
        reactions: reactionsSummary(o.msgId),
        editHistory: liveMsg?.editHistory || o.editHistory || undefined,
        quote: liveMsg?.quote || o.quote || undefined,
        ...conversationView({...r,...liveMsg},conversations),
        ...mediaView(liveMsg || o),
      };
    }),
  }));
  const ordered=newestFirst(events.map(event=>({...event,...recallTimeline(event)})),event=>event.timelineAt);
  for(const event of ordered)event.items.forEach((item,index)=>{item.recallKey=JSON.stringify([event.type,event.at,event.conversationId||'',item.msgId||'',item.source||'',item.msgId?'':index]);item.downloadState=downloadStates.get(String(item.msgId)) || (item.mediaSaved?'saved':null);});
  recallCache={revision,events:ordered};return ordered;
}

function textOfMsg(m) {
  if (!m || typeof m !== "object") return "";
  const pick = (v) => {
    if (typeof v === "string") return v;
    if (v && typeof v === "object") {
      for (const k of ["title", "text", "caption", "description"]) {
        if (typeof v[k] === "string" && v[k]) return v[k];
      }
    }
    return "";
  };
  const direct = pick(m.content);
  if (direct) return direct;
  const f = m.full || {};
  return pick(f.message) || pick(f.content) || pick(f.body) || "";
}
let searchCache = {revision:-1,rows:[]};
function searchArchive(q, limit, params = new URLSearchParams()) {
  if(searchCache.revision!==revision){
    const rows=[];
    for(const message of messages.values()) {
      const text=textOfMsg(message),media=mediaView(message);
      if(!text && !media.media)continue;
      rows.push({msgId:message.msgId,fromName:nameOf(message.fromUid),fromUid:message.fromUid,...conversationView(message,conversations),ts:sentTime(message),text:typeof text==='string'?text:'',recalled:isRecalledMessage(message),reactions:reactionsSummary(message.msgId),editHistory:message.editHistory||undefined,quote:message.quote||undefined,...media,downloadState:downloadStates.get(String(message.msgId)) || (media.mediaSaved?'saved':null)});
    }
    searchCache={revision,rows};
  }
  params.set('q',q||'');const rows=filterArchive(searchCache.rows,params);
  const offset=boundedInteger(params.get('offset'),0,1000000);
  return {results:rows.slice(offset,offset+limit),total:rows.length};
}
function recallPage(params) {
  let rows=recalledView().flatMap(event=>event.items.map(item=>({...item,event,ts:params.get('time')==='recall'?(event.type==='HISTORY_RECALL'?null:event.at):item.ts})));
  rows=filterArchive(rows,params).filter(item=>{
    const state=item.source==='sidebar'?'preview':item.recovered?'recovered':'missing';
    return (!params.get('state') || params.get('state')==='all' || params.get('state')===state) && (params.get('unread')!=='1' || !seenRecalls.has(item.recallKey));
  });
  const total=rows.length,offset=boundedInteger(params.get('offset'),0,1000000),limit=boundedInteger(params.get('limit'),100,500)||100;
  const page=rows.slice(offset,offset+limit),events=[];
  for(const row of page){const {event,...item}=row;events.push({...event,items:[item]});}
  return {recalls:events,total,unread:unreadCount(),seen:page.filter(row=>seenRecalls.has(row.recallKey)).map(row=>row.recallKey)};
}
let unreadCache={revision:-1,seenRevision:-1,count:0};
function unreadCount(){
  if(unreadCache.revision!==revision || unreadCache.seenRevision!==seenRevision)unreadCache={revision,seenRevision,count:recalledView().reduce((sum,event)=>sum+event.items.filter(item=>!seenRecalls.has(item.recallKey)).length,0)};
  return unreadCache.count;
}
async function markRead(keys){for(const key of keys)if(!seenRecalls.has(key)){seenRecalls.add(key);seenStream.write(JSON.stringify({key})+'\n');if(seenStream.pending.length>500)await seenStream.flush();}seenRevision++;}
function buildSeed() {
  // Seed text and media render sources so recalled items can be shown in Zalo.
  // Prioritize recalled IDs, then newest messages first so large archives keep recent items.
  const out = {};
  let n = 0;
  const seedRecord = (id, m) => {
    if (!m || out[id] || n >= 8000 || isRecallMsgType(m)) return;
    const rawText = textOfMsg(m).trim();
    const text = rawText && !PLACEHOLDER_RE.test(rawText) ? rawText : '';
    const media = mediaView(m);
    if (!text && !media.media) return;
    const localName = typeof m.mediaLocal === 'string' ? path.basename(m.mediaLocal) : '';
    const localMediaUrl = /^[\w.-]+$/.test(localName) && ['image','sticker'].includes(media.mediaKind)
      ? `http://127.0.0.1:${VIEWER_PORT}/inline-media/${inlineMediaToken}/${encodeURIComponent(localName)}`
      : undefined;
    const remoteMediaUrl = mediaCandidates(m).find(trustedMediaUrl);
    const entry = {content:typeof text === 'string' ? text : '',hasMedia:!!media.media,mediaKind:media.mediaKind,mediaPort:localMediaUrl?VIEWER_PORT:undefined,mediaToken:localMediaUrl?inlineMediaToken:undefined,mediaUrl:localMediaUrl || remoteMediaUrl,mediaFallbackUrl:localMediaUrl ? remoteMediaUrl : undefined,dName:m.dName,fromUid:m.fromUid};
    out[id] = entry;
    n++;
    if (m.cliMsgId && String(m.cliMsgId) !== String(id) && !out[String(m.cliMsgId)]) {
      out[String(m.cliMsgId)] = entry;
    }
  };
  for (const recalledId of recalledIds) {
    if (n >= 8000) break;
    seedRecord(String(recalledId), messages.get(String(recalledId)));
  }
  const allEntries = [...messages.entries()];
  for (let i = allEntries.length - 1; i >= 0 && n < 8000; i--) {
    const [id, m] = allEntries[i];
    seedRecord(id, m);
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
async function fingerprint(filename){const hash=createHash('sha256');for await(const chunk of fs.createReadStream(filename))hash.update(chunk);return hash.digest('hex');}
const executeStartupScript = promisify(execFile);
const startupPath = '/api/settings/startup';
const startupErrors = {
  DESKTOP_SETUP_REQUIRED: 'Cần thiết lập bản Desktop trước khi bật chạy cùng Windows.',
  OFFICIAL_ZALO_REQUIRED: 'Cần chọn bản Zalo PC chính thức đã cài đặt để bật tùy chọn này.',
  LEGACY_TASK_CONFLICT: 'Hãy tắt tác vụ ZaloRecallCapture cũ trong Task Scheduler trước khi bật tùy chọn này.',
  SHORTCUT_CONFLICT: 'Startup đang có shortcut của bản Zalo Recall khác.',
  STARTUP_ERROR: 'Không cập nhật được shortcut Startup. Hãy kiểm tra quyền truy cập Windows.',
};
let savingStartup = false;
async function startupRequest(req, res) {
  const json = (status, payload) => {
    res.writeHead(status, {'content-type': 'application/json; charset=utf-8'});
    res.end(JSON.stringify(payload));
  };
  const writing = req.method === 'POST';
  if (writing && req.headers['x-zcap-update-token'] !== updateToken) {
    return json(403, {error: 'Yêu cầu không hợp lệ.'});
  }
  if (process.platform !== 'win32') {
    return json(writing ? 409 : 200, {
      supported: false,
      error: 'Tùy chọn này chỉ có trên Windows.',
    });
  }
  if (savingStartup) return json(409, {error: 'Đang lưu cài đặt. Hãy thử lại.'});
  if (writing) savingStartup = true;
  try {
    let action = 'Status';
    if (writing) {
      let body = '';
      for await (const chunk of req) {
        body += chunk;
        if (body.length > 256) return json(413, {error: 'Cài đặt vượt quá kích thước cho phép.'});
      }
      let input;
      try { input = JSON.parse(body); }
      catch { return json(400, {error: 'Cài đặt không hợp lệ.'}); }
      if (typeof input?.enabled !== 'boolean') return json(400, {error: 'Cài đặt không hợp lệ.'});
      action = input.enabled ? 'Enable' : 'Disable';
    }
    const powershell = path.join(process.env.SystemRoot, 'System32', 'WindowsPowerShell', 'v1.0', 'powershell.exe');
    const {stdout} = await executeStartupScript(powershell, [
      '-NoProfile', '-NonInteractive', '-ExecutionPolicy', 'Bypass', '-File',
      path.join(__dir, 'desktop-startup.ps1'), '-Action', action,
    ], {cwd: __dir, windowsHide: true, timeout: 30000, maxBuffer: 16384});
    const settings = JSON.parse(stdout);
    if (settings.error) return json(409, {error: startupErrors[settings.error] ?? startupErrors.STARTUP_ERROR});
    return json(200, {supported: true, ...settings});
  } catch {
    return json(500, {error: startupErrors.STARTUP_ERROR});
  } finally {
    if (writing) savingStartup = false;
  }
}
let maintenanceOperation=false;
async function managementRequest(req,res) {
  const pathname=new URL(req.url,'http://x').pathname;
  if(!['/api/storage','/api/backup','/api/restore','/api/read','/api/media/retry','/api/storage/retry','/api/storage/settings','/api/storage/clean','/api/history/key','/api/ghost'].includes(pathname))return false;
  const json=(status,value)=>{res.writeHead(status,{'content-type':'application/json; charset=utf-8'});res.end(JSON.stringify(value));};
  if(['/api/storage','/api/backup'].includes(pathname) && !['GET','HEAD'].includes(req.method)){json(405,{error:'GET required'});return true;}
  if(!['/api/storage','/api/backup'].includes(pathname) && req.method!=='POST'){json(405,{error:'POST required'});return true;}
  if(req.method==='POST' && req.headers['x-zcap-update-token']!==updateToken){json(403,{error:'Invalid request token'});return true;}
  if(maintenanceOperation){json(409,{error:'Đang sao lưu hoặc quản lý kho. Vui lòng đợi.'});return true;}
  let ownsMaintenance=false;
  try {
    if(pathname==='/api/storage'){
      const [media,cache]=await Promise.all([listFiles(MEDIA_DIR),listFiles(PNG_CACHE)]);
      const logs=await Promise.all([MESSAGES_LOG,RECALLS_LOG,CONVERSATIONS_LOG,seenPath,REACTIONS_LOG,CONTROLS_LOG,NAMES_LOG].map(async filename=>{try{return (await fs.promises.stat(filename)).size;}catch{return 0;}}));
      json(200,{mediaBytes:media.reduce((sum,file)=>sum+file.size,0),mediaFiles:media.length,cacheBytes:cache.reduce((sum,file)=>sum+file.size,0),recordBytes:logs.reduce((a,b)=>a+b,0),...storageSettings,invalidRecords,failedDownloads:[...downloadStates.values()].filter(state=>state==='failed').length});return true;
    }
    if(pathname==='/api/backup'){
      maintenanceOperation=true;ownsMaintenance=true;
      await Promise.all(writers.map(writer=>writer.flush()));
      res.writeHead(200,{'content-type':'application/gzip','content-disposition':'attachment; filename="zalo-recall-'+new Date().toISOString().slice(0,10)+'.zcap.gz"'});
      await writeBackup(res,{message:[...messages.values()],recall:[...recalls],conversation:[...conversations].map(([conversationId,details])=>({conversationId,...details})),seen:[...seenRecalls].map(key=>({key})),reaction:allReactionRecords(),control:[...controls]},MEDIA_DIR);return true;
    }
    if(pathname==='/api/restore'){
      maintenanceOperation=true;ownsMaintenance=true;let staged;
      try {
        staged=await stageBackup(req,DATA_DIR);
        const remapped=new Map();
        for(const file of staged.files){
          let destination=file;
          if(fs.existsSync(path.join(MEDIA_DIR,file)) && await fingerprint(path.join(MEDIA_DIR,file))!==staged.checksums[file])destination=path.parse(file).name+'-'+staged.checksums[file].slice(0,12)+path.extname(file);
          if(fs.existsSync(path.join(MEDIA_DIR,destination))){if(await fingerprint(path.join(MEDIA_DIR,destination))!==staged.checksums[file])throw new Error('Tệp đích trùng tên nhưng khác nội dung.');}
          else await fs.promises.copyFile(path.join(staged.directory,file),path.join(MEDIA_DIR,destination),fs.constants.COPYFILE_EXCL);
          mediaSizes.set(destination,(await fs.promises.stat(path.join(MEDIA_DIR,destination))).size);remapped.set('media/'+file,'media/'+destination);
        }
        const remap=record=>{
          if(remapped.has(record.mediaLocal))record.mediaLocal=remapped.get(record.mediaLocal);
          return validateLocalMedia(record);
        };
        const known=new Set(recalls.map(record=>JSON.stringify([record.type,record.at,record.conversationId,record.msgIds])));
        const knownControls=new Set(controls.map(record=>JSON.stringify([record.act,record.at,record.conversationId,record.actorUid])));
        const knownReactions=new Set(allReactionRecords().map(record=>JSON.stringify([String(record.targetMsgId||''),String(record.targetCliMsgId||''),String(record.fromUid||''),String(record.rIcon||''),record.rType??0])));
        await readRecords(staged.recordPath,async({kind,value})=>{
          if(kind==='message'){
            remap(value);const id=String(value.msgId),existing=messages.get(id);
            const merged=existing?mergeCapturedOriginal(value,existing,isUsableOriginal):value;
            if(existing?.mediaLocal && mediaSizes.has(path.basename(existing.mediaLocal)))merged.mediaLocal=existing.mediaLocal;
            validateLocalMedia(merged);
            messages.set(id,merged);noteName(merged.fromUid,merged.dName);noteConversation(merged);
            if(merged.cliMsgId){msgIdByCliId.set(String(merged.cliMsgId),id);attachPendingReactions(merged.cliMsgId,id);}
            if (!existing || JSON.stringify(merged) !== JSON.stringify(existing)) msgStream.write(JSON.stringify(merged)+'\n');
            if (merged.mediaLocal) {
              downloadedMedia.add(id);
              downloadStates.delete(id);
            }
          } else if(kind==='conversation')noteConversation(value);
          else if(kind==='seen')await markRead([value.key]);
          else if(kind==='reaction'){
            const rkey=JSON.stringify([String(value.targetMsgId||''),String(value.targetCliMsgId||''),String(value.fromUid||''),String(value.rIcon||''),value.rType??0]);
            if(!knownReactions.has(rkey)){knownReactions.add(rkey);indexReaction(value);reactionStream.write(JSON.stringify(value)+'\n');}
          } else if(kind==='control'){
            if(value.conversationId && value.convName)noteConversation({conversationId:value.conversationId,convName:value.convName,isGroup:value.isGroup!==false});
            const ckey=JSON.stringify([value.act,value.at,value.conversationId,value.actorUid]);
            if(!knownControls.has(ckey)){knownControls.add(ckey);controls.push(value);if(controls.length>1000)controls.shift();controlStream.write(JSON.stringify(value)+'\n');}
          } else if(kind==='recall'){
            value.originals.forEach(remap);const key=JSON.stringify([value.type,value.at,value.conversationId,value.msgIds]);
            if(!known.has(key)){known.add(key);recalls.push(value);indexRecall(value);recallStream.write(JSON.stringify(value)+'\n');}
          }
          // Keep the bounded writer queue below its high-water mark during imports.
          if(writers.some(writer=>writer.pending.length>500))await Promise.all(writers.map(writer=>writer.flush()));
          return true;
        });
        changed();await Promise.all(writers.map(writer=>writer.flush()));scheduleOriginalSeeds();json(200,{restored:staged.records});
      } finally {if(staged)await discardStaging(staged.directory,DATA_DIR);}
      return true;
    }
    let body='';for await(const chunk of req){body+=chunk;if(body.length>256*1024){json(413,{error:'Yêu cầu quá lớn.'});return true;}}
    const input=JSON.parse(body||'{}');
    if(maintenanceOperation)throw new Error('Đang có thao tác quản lý kho. Vui lòng đợi.');
    if(pathname==='/api/read'){
      if(input.all===true)await markRead(recalledView().flatMap(event=>event.items.map(item=>item.recallKey)));
      else {if(!Array.isArray(input.keys)||input.keys.length>1000||input.keys.some(key=>typeof key!=='string'||key.length>4096))throw new Error('Danh sách đã đọc không hợp lệ.');await markRead(input.keys);}
      await seenStream.flush();json(200,{unread:unreadCount(),seenRevision});
    } else if(pathname==='/api/media/retry'){
      const record=messages.get(String(input.msgId));if(!record || !mediaView(record).media || record.mediaLocal)throw new Error('Không có tệp cần tải lại.');downloadMedia(record);json(202,{queued:true});
    } else if(pathname==='/api/storage/retry'){
      await Promise.all(writers.map(writer=>writer.flush()));
      for(const [writer,records] of [[msgStream,messages.values()],[recallStream,recalls],[conversationStream,[...conversations].map(([conversationId,value])=>({conversationId,...value}))],[seenStream,[...seenRecalls].map(key=>({key}))],[reactionStream,allReactionRecords()],[nameStream,[...nameByUid].map(([uid,name])=>({uid,name}))],[controlStream,controls]]){
        if(!writer.overflow)continue;
        for(const record of records){writer.write(JSON.stringify(record)+'\n');if(writer.pending.length>500)await writer.flush();}
        await writer.flush();writer.overflow=false;writeFailures.delete(writer.filename);
      }
      json(200,{saved:true});
    } else if(pathname==='/api/storage/settings'){
      if(!Number.isInteger(input.cacheLimitMiB)||input.cacheLimitMiB<16||input.cacheLimitMiB>16384)throw new Error('Giới hạn cache phải từ 16 đến 16384 MiB.');
      maintenanceOperation=true;ownsMaintenance=true;await atomicJson(storageSettingsPath,{cacheLimitMiB:input.cacheLimitMiB});storageSettings={cacheLimitMiB:input.cacheLimitMiB};
      json(200,{...storageSettings,...await trimCache(PNG_CACHE,input.cacheLimitMiB*1024**2)});
    } else if(pathname==='/api/storage/clean'){
      maintenanceOperation=true;ownsMaintenance=true;
      if(input.mode!=='all' && input.mode!=='limit')throw new Error('Chọn cách dọn cache hợp lệ.');
      json(200,await trimCache(PNG_CACHE,input.mode==='all'?0:storageSettings.cacheLimitMiB*1024**2));
    } else if(pathname==='/api/ghost'){
      if(!hasGhostField(input))throw new Error('Cài đặt không hợp lệ.');
      const next=normalizeGhostSettings(input,ghostSettings);
      await atomicJson(ghostSettingsPath,next);
      ghostSettings=next;
      applyGhostSettingsToPages();
      log(`ghost: hideSeen=${next.hideSeen} hideTyping=${next.hideTyping} hideOnline=${next.hideOnline} seenDelaySeconds=${next.seenDelaySeconds} supported=${ghostSupported()}`);
      json(200,ghostState());
    } else if(pathname==='/api/history/key'){
      if (probeOnly) { json(404, {error: 'Bản này chỉ đọc kho đã lưu.'}); return true; }
      // Save/clear the user's own session key (dkey) for the local message-history
      // tab. Localhost agent + token-protected; the key is written only to the
      // gitignored data/history-key.txt and applied in-process. Never logged or echoed.
      const raw=typeof input.dkey==='string'?input.dkey.trim():'';
      if(raw.length>256 || /[\r\n\0]/.test(raw))throw new Error('Khóa không hợp lệ.');
      const keyFile=path.join(DATA_DIR,'history-key.txt');
      if(!raw){
        try{await fs.promises.rm(keyFile,{force:true});}catch{/* best effort */}
        delete process.env.ZCAP_ZALO_DKEY;
        json(200,{available:false,reason:'no-dkey',total:0});
      } else {
        await fs.promises.writeFile(keyFile,raw+'\n',{mode:0o600});
        process.env.ZCAP_ZALO_DKEY=raw;
        const total=await countZaloMessageHistory(log);
        json(200,{available:total!=null,reason:total!=null?'ok':'open-failed',total:total||0});
      }
    }
  }catch(error){if(res.headersSent)res.destroy();else json(400,{error:'Thao tác chưa hoàn tất. '+(error.code?'Kiểm tra dung lượng và quyền truy cập thư mục data.':error.message)});}
  finally{if(ownsMaintenance)maintenanceOperation=false;}
  return true;
}
let updateOperation=false;
const server = http.createServer(protectLocalHandler(async (req, res) => {
  if (req.url === startupPath) return startupRequest(req, res);
  if (advanced && (req.url === '/api/mitm/enable' || req.url === '/api/mitm/disable')) return mitmControlRequest(req, res);
  if(await managementRequest(req,res))return;
  const requestUrl=new URL(req.url,'http://x');
  if(['/api/recalled','/api/search','/api/media-cache'].includes(requestUrl.pathname) && requestUrl.searchParams.has('snapshot') && requestUrl.searchParams.get('snapshot')!==instanceId+':'+revision){res.writeHead(409,{'content-type':'application/json'});res.end(JSON.stringify({error:'Kho vừa thay đổi. Hãy tải lại trang dữ liệu.'}));return;}
  if(requestUrl.pathname==='/api/update/status') {
    res.writeHead(200,{'content-type':'application/json'});
    res.end(JSON.stringify({...await readUpdateState(__dir),token:updateToken}));return;
  }
  if(['/api/update/check','/api/update/apply'].includes(requestUrl.pathname)) {
    if(req.method!=='POST'){res.writeHead(405);res.end('POST required');return;}
    if(req.headers['x-zcap-update-token']!==updateToken){res.writeHead(403);res.end('Invalid request token');return;}
    let body='';for await(const chunk of req){body+=chunk;if(body.length>4096){res.writeHead(413);res.end('Request too large');return;}}
    const input=JSON.parse(body||'{}');
    if(updateOperation || maintenanceOperation){res.writeHead(409);res.end(JSON.stringify({error:'Đang có thao tác cập nhật. Vui lòng đợi.'}));return;}
    updateOperation=true;
    try {
      if(fs.existsSync(path.join(__dir,'release.json'))){
        if(requestUrl.pathname==='/api/update/apply')throw new UpdateError('Bản EXE được cập nhật qua trang phát hành trên GitHub.');
        const release=JSON.parse(fs.readFileSync(path.join(__dir,'release.json'),'utf8').replace(/^\uFEFF/,''));
        res.writeHead(200,{'content-type':'application/json'});
        res.end(JSON.stringify({distribution:(officialOnly||advanced)?'official-exe':'exe',current:release.version}));return;
      }
      const existing=await readUpdateState(__dir);
      if(['installing','restarting'].includes(existing.phase)&&Date.now()-existing.at<600000)throw new UpdateError('Đang cập nhật, vui lòng đợi.');
      if(TRANSPORT!=='pipe'||!fs.existsSync(path.join(DATA_DIR,'desktop-settings.json')))throw new UpdateError('Cập nhật trong app cần cấu hình cửa sổ Desktop và kết nối ứng dụng. Xem hướng dẫn cài shortcut trước.');
      if(requestUrl.pathname==='/api/update/check') {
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
    res.end(JSON.stringify({stats:{messages:messages.size,recalls:recalls.length},...recallPage(new URL(req.url,'http://x').searchParams)}));
  } else if (req.url.startsWith("/api/search")) {
    const u = new URL(req.url, "http://x");
    const q = u.searchParams.get("q") || "";
    const limit = boundedInteger(u.searchParams.get("limit"),300,1000) || 300;
    res.writeHead(200, { "content-type": "application/json; charset=utf-8" });
    res.end(JSON.stringify({ stats: { messages: messages.size, people: nameByUid.size }, ...searchArchive(q, limit, u.searchParams) }));
  } else if (req.url.startsWith("/inline-media/")) {
    const match=/^\/inline-media\/([a-f0-9]{64})\/([\w.-]+)$/.exec(req.url);
    const name=match?.[2]||'';
    const fp=path.join(MEDIA_DIR,name);
    if(match?.[1]===inlineMediaToken&&!name.includes('..')&&fp.startsWith(MEDIA_DIR+path.sep)&&IMG_EXT.has(path.extname(name).toLowerCase())&&isExistingFile(fp)) {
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
    if (fp.startsWith(MEDIA_DIR + path.sep) && isExistingFile(fp)) {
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
    const archived = [];
    for (const m of messages.values()) {
      const view = mediaView(m);
      if (!view.media || view.mediaKind === 'link') continue;
      const local = m.mediaLocal ? path.basename(m.mediaLocal) : null;
      const size = local ? mediaSizes.get(local) || 0 : 0;
      const ts = sentTime(m);
      archived.push({...view,downloadState:downloadStates.get(String(m.msgId)) || (view.mediaSaved?'saved':null),...conversationView(m,conversations),fromName:nameOf(m.fromUid),text:textOfMsg(m),msgId:m.msgId,ts,mtime:ts,url:view.media,f:view.fileName || String(m.msgId),ext:local ? path.extname(local).slice(1) : '',kind:view.mediaKind,size});
    }
    // Index archived messages so cache files (sticker/<catId>/<id>/<hash> and
    // hashed media names) resolve to their real chat/sender instead of "Chưa rõ chat".
    const stickerIndex = new Map();
    const nameIndex = new Map();
    const remember = (map, key, m) => {
      if (!key) return;
      const prev = map.get(key);
      if (!prev || (!conversationView(prev, conversations).convName && conversationView(m, conversations).convName)) map.set(key, m);
    };
    const basenameKey = (value) => String(value || '').replace(/\.[a-z0-9]{2,5}$/i, '').toLowerCase();
    for (const m of messages.values()) {
      const content = m.content;
      if (content && typeof content === 'object' && content.id != null && content.catId != null) {
        remember(stickerIndex, String(content.catId) + '/' + String(content.id), m);
      }
      for (const candidate of mediaCandidates(m)) {
        try {
          const base = basenameKey(path.posix.basename(new URL(candidate).pathname));
          if (base.length >= 8) remember(nameIndex, base, m);
        } catch {}
      }
      if (m.mediaLocal) { const base = basenameKey(path.basename(m.mediaLocal)); if (base) remember(nameIndex, base, m); }
    }
    const enrichCacheEntry = (entry) => {
      const rel = String(entry.rel || '').replace(/\\/g, '/');
      let matchedMsg = null;
      const stickerMatch = /(?:^|\/)sticker\/(\d+)\/(\d+)\//i.exec(rel);
      if (stickerMatch) matchedMsg = stickerIndex.get(stickerMatch[1] + '/' + stickerMatch[2]) || null;
      if (!matchedMsg) matchedMsg = nameIndex.get(basenameKey(path.posix.basename(rel))) || null;
      if (!matchedMsg) return {...entry, f: entry.rel, ts: entry.mtime, conversationId: '', convName: '', isGroup: null, matched: false};
      return {...entry, f: entry.rel, ts: entry.mtime, ...conversationView(matchedMsg, conversations), fromName: nameOf(matchedMsg.fromUid), text: textOfMsg(matchedMsg), msgId: matchedMsg.msgId, matched: true};
    };
    let idx = [...archived,...getMediaIndex().map(enrichCacheEntry)];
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
    if (!fp || !isExistingFile(fp)) { res.writeHead(404); res.end("no file"); return; }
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
  } else if (req.url.startsWith("/api/events")) {
    const u = new URL(req.url, "http://x");
    const limit = boundedInteger(u.searchParams.get("limit"), 100, 500) || 100;
    const conv = u.searchParams.get("conversation") || "";
    const matched = conv ? controls.filter(c => c.conversationId === conv) : controls;
    const filtered = matched.slice(-limit).reverse().map(c => ({
      ...c,
      ...conversationView(c, conversations),
      actorName: nameOf(c.actorUid) || c.actorUid,
      actorAvatar: avatarOf(c.actorUid),
    }));
    res.writeHead(200, { "content-type": "application/json; charset=utf-8" });
    res.end(JSON.stringify({ total: matched.length, items: filtered }));
  } else if (req.url.startsWith("/api/files")) {
    // Read-only index of shared files from Zalo's local transfer cache.
    const u = new URL(req.url, "http://x");
    const limit = boundedInteger(u.searchParams.get("limit"), 1000, 10000) || 1000;
    let items = probeOnly ? [] : readZaloSharedFiles(log, limit);
    const messagesByUrl = new Map();
    for (const message of messages.values()) {
      for (const media of mediaCandidates(message)) {
        const matches = messagesByUrl.get(media) || [];
        matches.push(message);
        messagesByUrl.set(media, matches);
      }
    }
    items = items.map(file => {
      const matches = messagesByUrl.get(file.url) || [];
      const conversationIds = new Set(matches.map(message => conversationView(message, conversations).conversationId).filter(Boolean));
      return matches.length > 0 && matches.every(message => message.conversationId) && conversationIds.size === 1
        ? {...file, ...conversationView(matches[0], conversations), isGroup:file.isGroup}
        : file;
    });
    const scope = u.searchParams.get("scope");
    if (scope === "group") items = items.filter(f => f.isGroup);
    else if (scope === "dm") items = items.filter(f => !f.isGroup);
    const q = (u.searchParams.get("q") || "").trim().toLocaleLowerCase("vi");
    if (q) items = items.filter(f => f.name.toLocaleLowerCase("vi").includes(q));
    res.writeHead(200, { "content-type": "application/json; charset=utf-8" });
    res.end(JSON.stringify({ total: items.length, items }));
  } else if (req.url.startsWith("/api/history")) {
    if (probeOnly) {
      res.writeHead(200, {'content-type':'application/json; charset=utf-8'});
      res.end(JSON.stringify({available:false, reason:'official-only', total:0, items:[]}));
      return;
    }
    // Read-only message history from Zalo's local full-text search database.
    // Resolve afresh on each read so login/account changes never reuse a key.
    const u = new URL(req.url, "http://x");
    const limit = boundedInteger(u.searchParams.get("limit"), 200, 5000) || 200;
    const query = (u.searchParams.get("q") || "").trim();
    const conversation = (u.searchParams.get("conversation") || "").trim();
    const sinceTs = boundedInteger(u.searchParams.get("since"), 0, Number.MAX_SAFE_INTEGER) || 0;
    const session = await readZaloHistorySession(attached.values());
    const result = await readZaloMessageHistory(log, { limit, query, msgKey: conversation, sinceTs, session });
    const items = result.items.map(it => {
      const conversation = conversationView({conversationId:it.msgKey}, conversations);
      if (!conversation.convName && conversation.isGroup !== true) conversation.convName = nameOf(it.msgKey) || '';
      const archived = messages.get(it.msgId);
      const original = archived && String(archived.conversationId || '') === it.msgKey ? textOfMsg(archived) : '';
      return {
        ...it,
        ...conversation,
        content: original || it.content,
        contentSource: original ? 'archive' : 'index',
        fromName: nameOf(it.fromUid) || undefined,
        fromAvatar: avatarOf(it.fromUid),
      };
    });
    res.writeHead(200, { "content-type": "application/json; charset=utf-8" });
    res.end(JSON.stringify({ available: result.available, reason: result.reason, total: items.length, items }));
  } else if (req.url.startsWith("/api/reactions")) {
    const u = new URL(req.url, "http://x");
    const msgId = u.searchParams.get("msgId") || "";
    const limit = boundedInteger(u.searchParams.get("limit"), 200, 500) || 200;
    const formatReactRow = id => {
      const m = messages.get(String(id));
      // Reaction may target a message that is not in memory (e.g. an old message
      // never captured). Fall back to the reaction record itself: it carries
      // conversationId/isGroup/fromUid, enough to resolve conversation and actor.
      const perMsg = reactionsByMsgId.get(String(id));
      const records = perMsg ? [...perMsg.values()] : [];
      const firstRec = records[0] || null;
      const lastTs = records.reduce((max, r) => Math.max(max, r.ts || r.at || 0), 0) || undefined;
      const conv = m ? conversationView(m, conversations) : (firstRec ? conversationView(firstRec, conversations) : {});
      const fromName = m ? nameOf(m.fromUid) : (firstRec ? nameOf(firstRec.fromUid) : '');
      let text = m ? String(textOfMsg(m) || '').slice(0, 120) : '';
      // Media-only messages carry no text — show a short kind label instead of
      // an empty line in the activity panel.
      if (m && !text) {
        const view = mediaView(m);
        const labels = { sticker: '[Sticker]', image: '[Hình ảnh]', audio: '[Nhắn âm thanh]', video: '[Video]', link: '[Liên kết]' };
        text = (view.media || String(m.msgType || '').toLowerCase() !== 'webchat') ? (labels[view.mediaKind] || '[Tệp đính kèm]') : '';
      }
      return { msgId: id, convName: conv.convName || '', isGroup: conv.isGroup ?? null, fromName, text, ts: lastTs, reactions: reactionsSummary(id) || [] };
    };
    const items = msgId
      ? [formatReactRow(msgId)]
      : [...reactionsByMsgId.keys()].slice(-limit).reverse().map(formatReactRow);
    res.writeHead(200, { "content-type": "application/json; charset=utf-8" });
    res.end(JSON.stringify({ total: msgId ? items.length : reactionsByMsgId.size, items }));
  } else if (req.url.startsWith("/api/export")) {
    const u = new URL(req.url, "http://x");
    const tab = u.searchParams.get("tab") === "archive" ? "archive" : "recall";
    const format = u.searchParams.get("format") === "csv" ? "csv" : "json";
    const rows = tab === "archive"
      ? searchArchive(u.searchParams.get("q") || "", 50000, new URLSearchParams(u.searchParams)).results.map(item => ({
          ...item,
          reactions: (item.reactions || []).map(r => `${r.icon}x${r.count}`).join(" "),
          editCount: Array.isArray(item.editHistory) ? item.editHistory.length : 0,
        }))
      : filterArchive(
          recalledView().flatMap(ev => ev.items.map(item => ({
            ...item, event: ev,
            ts: u.searchParams.get("time") === "recall" ? (ev.type === "HISTORY_RECALL" ? null : ev.at) : item.ts,
          }))),
          u.searchParams
        ).filter(item => {
          const state = item.source === "sidebar" ? "preview" : item.recovered ? "recovered" : "missing";
          return (!u.searchParams.get("state") || u.searchParams.get("state") === "all" || u.searchParams.get("state") === state)
            && (u.searchParams.get("unread") !== "1" || !seenRecalls.has(item.recallKey));
        }).map(item => ({
          recallType: item.event.type, recallReason: item.event.recallReason || "undo", recalledAt: item.event.at,
          msgId: item.msgId || "", conversationId: item.conversationId || "", convName: item.convName || "",
          fromName: item.fromName || "", sentAt: item.ts || "", recovered: !!item.recovered,
          text: item.text || "", mediaKind: item.mediaKind || "", fileName: item.fileName || "",
          reactions: (item.reactions || []).map(r => `${r.icon}x${r.count}`).join(" "),
          editCount: Array.isArray(item.editHistory) ? item.editHistory.length : 0,
        }));
    const stamp = new Date().toISOString().slice(0, 10);
    if (format === "csv") {
      const cols = tab === "archive"
        ? ["msgId", "conversationId", "convName", "fromName", "ts", "recalled", "text", "mediaKind", "fileName", "reactions", "editCount"]
        : ["recallType", "recallReason", "recalledAt", "msgId", "conversationId", "convName", "fromName", "sentAt", "recovered", "text", "mediaKind", "fileName", "reactions", "editCount"];
      const esc = v => {
        const s = String(v ?? "");
        const safe = /^[\s]*[=+\-@\t\r]/.test(s) ? "'" + s : s;
        return '"' + safe.replace(/"/g, '""') + '"';
      };
      const csv = "\uFEFF" + cols.join(",") + "\r\n" + rows.map(r => cols.map(c => esc(r[c])).join(",")).join("\r\n");
      res.writeHead(200, { "content-type": "text/csv; charset=utf-8", "content-disposition": `attachment; filename="zalo-${tab}-${stamp}.csv"` });
      res.end(csv);
    } else {
      res.writeHead(200, { "content-type": "application/json; charset=utf-8", "content-disposition": `attachment; filename="zalo-${tab}-${stamp}.json"` });
      res.end(JSON.stringify({ exportedAt: new Date().toISOString(), tab, count: rows.length, items: rows }, null, 2));
    }
  } else if (req.url.startsWith("/api/flows")) {
    const u = new URL(req.url, "http://x");
    const limit = boundedInteger(u.searchParams.get("limit"), 200, 500) || 200;
    res.writeHead(200, { "content-type": "application/json; charset=utf-8" });
    res.end(JSON.stringify({ total: flows.length, diagnostics: lastDiagnostics, flows: flows.slice(-limit).reverse() }));
  } else if (req.url.startsWith("/api/stats")) {
    res.writeHead(200, { "content-type": "application/json" });
    res.end(JSON.stringify({revision:instanceId+':'+revision,seenRevision,unread:unreadCount(),storage:{state:writeFailures.size?'error':'ready',message:[...writeFailures.values()][0]||'',invalidRecords,pending:writers.reduce((sum,writer)=>sum+writer.pending.length,0)}, application:'zalo-recall-capture', repository:__dir, messages: messages.size, recalls: recalls.length, reactions: reactionsByMsgId.size, controls: controls.length, flows: flows.length, diagnostics: lastDiagnostics, actionTypes: [...seenActionTypes].sort(), advanced, connection, ghost: ghostState() }));
  } else {
    res.writeHead(404); res.end("not found");
  }
},{postPaths:[startupPath,'/api/mitm/enable','/api/mitm/disable','/api/update/check','/api/update/apply','/api/restore','/api/read','/api/media/retry','/api/storage/retry','/api/storage/settings','/api/storage/clean','/api/history/key','/api/ghost'],postTypes:{'/api/restore':'application/octet-stream'},allowCrossSiteGet:isAuthorizedInlineMediaRequest}));

const VIEWER_HTML = fs.readFileSync(path.join(__dir, "viewer.html"), "utf8");

// ---------- boot ------------------------------------------------------------
await loadExisting();
// Resolve uids to names from Zalo's own local profile cache (read-only, local
// file, no network / API calls). Runs at boot and refreshes so names cached as
// the user browses get picked up without a restart.
function refreshZaloNames() {
  try {
    let learned = 0;
    readZaloProfileCache((uid, p) => { noteName(uid, p.name); if (p.avatar) avatarByUid.set(String(uid), p.avatar); learned++; }, log);
    if (learned) { log(`name-cache: ${learned} profiles from local cache`); changed(); }
  } catch (e) { log('name-cache: refresh failed: ' + (e && e.message)); }
}
if (!probeOnly) {
  refreshZaloNames();
  setInterval(refreshZaloNames, 5 * 60 * 1000).unref();
}
// Start receiving before a potentially slow disk-cache scan; the first socket
// handshake can otherwise pass while the synchronous index blocks startup.
setTimeout(()=>buildMediaIndex().catch(()=>log('media cache index unavailable')),10000).unref();
setInterval(()=>trimCache(PNG_CACHE,storageSettings.cacheLimitMiB*1024**2).catch(()=>{}),60000).unref();
let mitmTransport = null;

// ---------- advanced MITM lifecycle (advanced distribution only) -----------
// Turns the hand-run start-mitm.ps1 flow into an in-app toggle: the agent owns
// the proxy (Node MitmTransport + bundled Python) while a tiny PowerShell helper
// does the Windows-only CA trust and Zalo relaunch. State is persisted so the
// Disable button — and the next startup after a crash — always undo the trust by
// exact thumbprint and never leave Zalo pointed at a dead proxy.
const MITM_STATE_FILE = path.join(DATA_DIR, 'mitm', 'advanced-state.json');
const MITM_STATUS_FIELDS = ['httpsResponses','websocketConnections','websocketFrames','decodedFrames','sessionKeysSeen','decodeErrors','tlsClientFailures','tlsServerFailures','droppedRecords','proxyPort','caThumbprint'];
const ADVANCED_PROXY_PORT = (() => { const p = Number(process.env.ZCAP_MITM_PORT || 8848); return Number.isInteger(p) && p >= 1 && p <= 65535 ? p : 8848; })();
const runMitmControlScript = promisify(execFile);
let advancedBusy = false;
const mitmErrors = {
  'official-zalo-unavailable': 'Chưa tìm thấy bản Zalo PC chính thức trên máy.',
  'proxy-start-failed': 'Không khởi chạy được bộ giải mã cục bộ. Hãy mở lại và thử lần nữa.',
  'ZALO_NOT_FOUND': 'Chưa tìm thấy Zalo.exe để khởi động lại.',
  'ZALO_NOT_OFFICIAL': 'Zalo.exe không phải bản chính thức có chữ ký hợp lệ.',
  'CA_FILE_MISSING': 'Không tạo được chứng chỉ tạm của công cụ.',
  'CA_THUMBPRINT_MISMATCH': 'Chứng chỉ tạm không khớp dấu vân tay mong đợi.',
  'CONTROL_ERROR': 'Không thay đổi được tin cậy chứng chỉ hoặc khởi động lại Zalo.',
};
const mitmErrorMessage = code => mitmErrors[code] || 'Không bật/tắt được kết nối nâng cao. Hãy thử lại.';
function resolveMitmPython() {
  const bundled = path.join(__dir, 'runtime-mitm', 'python.exe');
  return advanced && fs.existsSync(bundled) ? bundled : (process.env.ZCAP_PYTHON || 'python');
}
function readAdvancedState() { try { return JSON.parse(fs.readFileSync(MITM_STATE_FILE, 'utf8')); } catch { return null; } }
function writeAdvancedState(state) {
  fs.mkdirSync(path.dirname(MITM_STATE_FILE), { recursive: true });
  const tmp = MITM_STATE_FILE + '.tmp';
  fs.writeFileSync(tmp, JSON.stringify(state));
  fs.renameSync(tmp, MITM_STATE_FILE);
}
function clearAdvancedState() { try { fs.rmSync(MITM_STATE_FILE, { force: true }); } catch {} }
function resetConnectionToOfficial(reason) {
  for (const field of MITM_STATUS_FIELDS) delete connection[field];
  Object.assign(connection, { transport: 'official', state: 'disconnected', reason });
}
async function runMitmControl(args) {
  const { stdout } = await runMitmControlScript(
    path.join(process.env.SystemRoot || 'C:\\Windows', 'System32', 'WindowsPowerShell', 'v1.0', 'powershell.exe'),
    ['-NoProfile','-NonInteractive','-ExecutionPolicy','Bypass','-File', path.join(__dir, 'mitm-control.ps1'), ...args],
    { cwd: __dir, windowsHide: true, timeout: 45000, maxBuffer: 65536 });
  return JSON.parse(stdout);
}
function mitmStatusView() {
  const state = readAdvancedState();
  return {
    enabled: !!mitmTransport,
    proxyPort: connection.proxyPort ?? state?.proxyPort ?? null,
    caThumbprint: connection.caThumbprint ?? state?.caThumbprint ?? null,
    httpsResponses: connection.httpsResponses || 0,
    decodedFrames: connection.decodedFrames || 0,
    decodeErrors: connection.decodeErrors || 0,
  };
}
async function enableAdvanced() {
  const executable = process.env.ZCAP_ZALO_EXE;
  if (!executable || !fs.existsSync(executable)) throw new Error('official-zalo-unavailable');
  if (mitmTransport) return mitmStatusView();
  const { MitmTransport } = await import('./mitm-transport.mjs');
  const transport = new MitmTransport({
    repository: __dir, port: ADVANCED_PROXY_PORT, python: resolveMitmPython(),
    onRecord: handleRecord, onStatus: status => Object.assign(connection, status),
  });
  let ca;
  try { ca = await transport.start(); }
  catch { try { transport.stop(); } catch {} throw new Error('proxy-start-failed'); }
  mitmTransport = transport;
  connection.transport = 'mitm';
  try {
    const control = await runMitmControl(['-Action','Enable','-ZaloExe',executable,'-CertPath',ca.certificate,'-Thumbprint',ca.thumbprint,'-ProxyPort',String(ADVANCED_PROXY_PORT)]);
    if (!control.ok) throw new Error(control.error || 'CONTROL_ERROR');
    writeAdvancedState({ enabled:true, caThumbprint: ca.thumbprint, certPath: ca.certificate, proxyPort: ADVANCED_PROXY_PORT, zaloExe: executable, addedCert: !!control.addedCert, at: Date.now() });
  } catch (error) {
    // Roll back a partial enable: stop the proxy, undo any CA trust by thumbprint.
    try { transport.stop(); } catch {}
    mitmTransport = null;
    await runMitmControl(['-Action','Cleanup','-ZaloExe',executable,'-Thumbprint',ca.thumbprint]).catch(()=>{});
    clearAdvancedState();
    resetConnectionToOfficial('official-debugging-blocked');
    throw error;
  }
  return mitmStatusView();
}
async function disableAdvanced() {
  const state = readAdvancedState();
  const executable = state?.zaloExe || process.env.ZCAP_ZALO_EXE;
  const thumbprint = state?.caThumbprint;
  if (executable && thumbprint) {
    const control = await runMitmControl(['-Action','Disable','-ZaloExe',executable,'-Thumbprint',thumbprint]);
    if (!control.ok) throw new Error(control.error || 'CONTROL_ERROR');
  }
  if (mitmTransport) { try { mitmTransport.stop(); } catch {} mitmTransport = null; }
  clearAdvancedState();
  resetConnectionToOfficial('official-debugging-blocked');
  return mitmStatusView();
}
async function cleanupLeftoverAdvanced(state) {
  const executable = state.zaloExe || process.env.ZCAP_ZALO_EXE;
  try {
    if (executable && state.caThumbprint) await runMitmControl(['-Action','Cleanup','-ZaloExe',executable,'-Thumbprint',state.caThumbprint]);
  } catch (error) { log('advanced: leftover cleanup failed: ' + (error && error.message)); }
  clearAdvancedState();
}
async function probeOfficialZalo() {
  const executable = process.env.ZCAP_ZALO_EXE;
  if (!executable) { Object.assign(connection, {transport:'official', state:'disconnected', reason:'official-zalo-unavailable'}); return; }
  const probe = new CdpPipe(executable, {timeout:8000});
  try {
    const version = await probe.start();
    connection.zaloVersion = version.userAgent.match(/Zalo\/([^ ]+)/)?.[1];
    Object.assign(connection, {transport:'official', state:'available', reason:'official-probe-only'});
  } catch (error) {
    Object.assign(connection, {transport:'official', state:'disconnected',
      reason: error.message.startsWith('CDP_PIPE_BLOCKED') ? 'official-debugging-blocked' : 'official-probe-failed'});
  } finally { probe.child?.kill(); }
}
async function mitmControlRequest(req, res) {
  const json = (status, payload) => { res.writeHead(status, {'content-type':'application/json; charset=utf-8'}); res.end(JSON.stringify(payload)); };
  if (req.headers['x-zcap-update-token'] !== updateToken) return json(403, {error:'Yêu cầu không hợp lệ.'});
  if (process.platform !== 'win32') return json(409, {error:'Chế độ nâng cao chỉ chạy trên Windows.'});
  let body = '';
  for await (const chunk of req) { body += chunk; if (body.length > 256) return json(413, {error:'Yêu cầu quá lớn.'}); }
  if (advancedBusy) return json(409, {error:'Đang xử lý kết nối nâng cao. Hãy thử lại.'});
  advancedBusy = true;
  try {
    const result = req.url === '/api/mitm/enable' ? await enableAdvanced() : await disableAdvanced();
    json(200, {ok:true, ...result});
  } catch (error) {
    json(409, {error: mitmErrorMessage(error && error.message)});
  } finally { advancedBusy = false; }
}

if (TRANSPORT === 'mitm') {
  const {MitmTransport} = await import('./mitm-transport.mjs');
  mitmTransport = new MitmTransport({
    repository: __dir, port: ADVANCED_PROXY_PORT, python: process.env.ZCAP_PYTHON || 'python',
    onRecord: handleRecord, onStatus: status => Object.assign(connection, status),
  });
  await mitmTransport.start();
  log('MITM proxy ready; CA trust and Zalo startup must be handled by start-mitm.ps1.');
}
server.listen(VIEWER_PORT, "127.0.0.1", () => log(`viewer: http://localhost:${VIEWER_PORT}`));
log(`connecting to Zalo PC via ${TRANSPORT}${TRANSPORT === 'tcp' ? ` on 127.0.0.1:${CDP_PORT}` : ''} …`);
if (probeOnly) {
  await probeOfficialZalo();
  if (advanced && process.platform === 'win32') {
    const leftover = readAdvancedState();
    if (leftover?.enabled) { log('advanced: cleaning up leftover MITM state from a previous run'); await cleanupLeftoverAdvanced(leftover); }
  }
} else if (TRANSPORT !== 'mitm') {
  attachLoop();
}

for(const signal of ['SIGINT','SIGTERM'])process.on(signal,async()=>{try{if(advanced&&mitmTransport){try{await disableAdvanced();}catch{}}await Promise.all(writers.map(writer=>writer.flush()));process.exit(0);}catch{process.exit(1);}});
