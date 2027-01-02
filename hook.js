// Copyright (c) Thanh Duy-Steve Author (@thanhduykx) - original contributions. https://github.com/thanhduykx
/*
 * hook.js (v12 — Full Zalo Protocol, Version-Agnostic, Media/Sticker-Aware & Flow-Aware)
 * Injected into Zalo's renderer main world via CDP.
 *
 * Combines v1.4.0 archive/media/conversation/inline-overlay fidelity with
 * version-agnostic structural Redux discovery, behavioral recall detection,
 * enum auto-learning, CSS-agnostic DOM fallback, and read-only flow tracing.
 *
 * Scope: the signed-in user's own account on this machine. Data stays local.
 */
(function () {
  const BINDING = "__zcap";
  if (typeof window[BINDING] !== "function") return "no-binding";

  const HOOK_VERSION = 13;

  // ---- Ghost mode (hide read receipts / typing / activity) ------------------
  // Config is pushed by the agent (window.__zcapConfig before load, then
  // __zcapSetConfig). All flags default to off so Zalo behaves normally.
  // Shared across hook instances in the same window: the network wrappers keep
  // the object they captured at install time, so a later instance must mutate
  // the same flags instead of replacing window.__zcapSetConfig's closure.
  const ghostConfig = (typeof window !== "undefined" && window.__zcapGhostConfig) || {
    hideSeen: false,
    hideTyping: false,
    hideOnline: false,
    seenDelaySeconds: 0,
  };
  const applyGhostConfig = function (cfg) {
    if (!cfg || typeof cfg !== "object") return;
    for (const k of Object.keys(ghostConfig)) {
      if (typeof ghostConfig[k] === "boolean" && typeof cfg[k] === "boolean") ghostConfig[k] = cfg[k];
    }
    const delay = Number(cfg.seenDelaySeconds);
    if (Number.isFinite(delay) && delay >= 0) ghostConfig.seenDelaySeconds = Math.min(3600, delay);
  };
  if (typeof window !== "undefined") {
    applyGhostConfig(window.__zcapConfig);
    window.__zcapGhostConfig = ghostConfig;
  }
  window.__zcapSetConfig = function (cfg) {
    applyGhostConfig(cfg);
    return Object.assign({}, ghostConfig);
  };

  const send = (kind, data) => {
    try {
      window[BINDING](JSON.stringify({ kind, data, at: Date.now(), href: location.href }));
    } catch (e) {
      try {
        window[BINDING](JSON.stringify({ kind: "error", data: String((e && e.message) || e), at: Date.now() }));
      } catch (_) {}
    }
  };

  // ---- trimming & sanitization ----------------------------------------------
  const MAX_STR = 4000;
  const renderedMedia = new Map();
  const loadedMessages = new Map();
  const conversationInfo = new Map();

  function trim(o, d) {
    d = d || 0;
    if (o == null) return o;
    const t = typeof o;
    if (t === "string") return o.length > MAX_STR ? o.slice(0, MAX_STR) + "…[+" + (o.length - MAX_STR) + "]" : o;
    if (t === "number" || t === "boolean") return o;
    if (t !== "object") return undefined;
    if (d > 4) return "[deep]";
    if (Array.isArray(o)) return o.slice(0, 50).map((x) => trim(x, d + 1));
    const out = {};
    let n = 0;
    for (const k in o) {
      if (n++ > 60) break;
      if (/thumb|rawUrl|normalUrl|hdUrl|avatar|photoUrl|base64|buffer/i.test(k)) {
        out[k] = "[skipped]";
        continue;
      }
      try {
        out[k] = trim(o[k], d + 1);
      } catch (e) {
        out[k] = "[err]";
      }
    }
    return out;
  }

  // ---- version-agnostic field extractors ------------------------------------
  const PLACEHOLDER =
    /^\s*[\[(]?(?:(?:(?:bạn |ai đó )?(?:vừa |đã )?(?:thu h[ồo]i|x[oó]a(?:\s+bởi\s+[^.!]+)?|rút lại|gỡ tin nhắn|xóa bỏ)\s+(?:một\s+)?tin nhắn)|(?:tin nhắn(?:\s+này)?\s+(?:đã (?:được |bị )?)?|đã (?:được |bị )?)?(?:thu h[ồo]i|x[oó]a(?:\s+bởi\s+[^.!]+)?|tự\s+x[oó]a|rút lại)|(?:this |the )?message (?:was |has been )?(?:recalled|unsent|deleted(?:\s+by\s+[^.!]+)?|removed)|you unsent a message|unsent a message)[\])\s.!]*$/i;

  function idOf(m) {
    if (!m || typeof m !== "object") return null;
    for (const k of ["msgId", "globalMsgId", "cliMsgId", "messageId", "id"]) {
      if (m[k] != null && m[k] !== "") return String(m[k]);
    }
    return null;
  }

  function contentOf(m) {
    if (!m || typeof m !== "object") return undefined;
    for (const k of ["message", "content", "body", "text", "msg"]) {
      if (m[k] !== undefined) return m[k];
    }
    return undefined;
  }

  function fromUidOf(m) {
    if (!m || typeof m !== "object") return undefined;
    for (const k of ["fromUid", "uidFrom", "senderId", "from", "authorId"]) {
      if (m[k] != null && m[k] !== "") return String(m[k]);
    }
    return undefined;
  }

  function toUidOf(m) {
    if (!m || typeof m !== "object") return undefined;
    for (const k of ["toUid", "idTo", "receiverId", "to"]) {
      if (m[k] != null && m[k] !== "") return String(m[k]);
    }
    return undefined;
  }

  function tsOf(m) {
    if (!m || typeof m !== "object") return undefined;
    for (const k of ["serverTime", "sendDttm", "ts", "timestamp", "createdAt"]) {
      if (m[k] != null) return m[k];
    }
    return undefined;
  }

  function msgTypeOf(m) {
    if (!m || typeof m !== "object") return undefined;
    for (const k of ["msgType", "type", "msg_type"]) {
      if (m[k] !== undefined) return m[k];
    }
    return undefined;
  }

  function displayNameOf(m) {
    if (!m || typeof m !== "object") return undefined;
    for (const k of ["dName", "senderName", "displayName", "fromName"]) {
      if (typeof m[k] === "string" && m[k].trim()) return m[k];
    }
    return undefined;
  }

  function isExplicitUndo(m) {
    if (!m || typeof m !== "object") return false;
    if (m.isUndo === true || m.isRecalled === true || m.recalled === true || m.undo === true) return true;
    if (m.e2eeStatus === 3007 || m.e2eeStatus === "3007") return true;
    const c = contentOf(m);
    if (c && typeof c === "object" && "deleteMsg" in c) return true;
    if (typeof c === "string" && c.startsWith("{") && c.includes('"deleteMsg"')) {
      try {
        const parsed = JSON.parse(c);
        if (parsed && typeof parsed === "object" && "deleteMsg" in parsed) return true;
      } catch {}
    }
    const mt = msgTypeOf(m);
    const mtl = mt != null ? String(mt).toLowerCase() : "";
    if (mt === 20 || mt === -27 || mt === -28 || mtl === "20" || mtl === "-27" || mtl === "-28" || mtl === "chat.undo" || mtl === "chat.delete.everyone" || mtl === "chat.delete" || mtl === "chat.vanish") return true;
    const st = typeof m.status === "string" ? m.status.toLowerCase() : "";
    if (st === "recalled" || st === "undo" || st === "unsent" || st === "deleted") return true;
    const act = typeof m.action === "string" ? m.action.toLowerCase() : "";
    if (act === "undo" || act === "recall" || act === "unsend" || act === "delete_everyone") return true;
    return false;
  }

  function recallReasonOf(m) {
    if (!m || typeof m !== "object") return "undo";
    if (m.e2eeStatus === 3007 || m.e2eeStatus === "3007") return "e2ee_undo";
    const mt = msgTypeOf(m);
    const mtl = mt != null ? String(mt).toLowerCase() : "";
    if (mt === -27 || mtl === "-27" || mtl === "chat.delete.everyone") return "delete_everyone";
    if (mt === -28 || mtl === "-28" || mtl === "chat.vanish") return "vanish";
    if (mtl === "chat.delete") return "delete";
    return "undo";
  }

  function asStr(c) {
    return typeof c === "string"
      ? c
      : c == null
        ? ""
        : (() => {
            try {
              return JSON.stringify(c);
            } catch {
              return "";
            }
          })();
  }

  function hashStr(s) {
    let h = 2166136261;
    for (let i = 0; i < s.length; i++) {
      h ^= s.charCodeAt(i);
      h = Math.imul(h, 16777619);
    }
    return (h >>> 0).toString(36);
  }

  const MEDIA_URL_KEYS = [
    "oriUrl",
    "normalUrl",
    "hdUrl",
    "thumbUrl",
    "thumb",
    "stickerUrl",
    "href",
    "url",
    "src",
    "fileUrl",
    "downloadUrl",
  ];

  function isEmpty(c) {
    if (c == null) return true;
    if (typeof c === "string") return c.trim() === "" || PLACEHOLDER.test(c);
    if (typeof c === "object") {
      for (const k of MEDIA_URL_KEYS) {
        if (typeof c[k] === "string" && /^https?:/i.test(c[k])) return false;
      }
      if ((c.normal && typeof c.normal.url === "string" && /^https?:/i.test(c.normal.url)) ||
          (c.thumbnail && typeof c.thumbnail.url === "string" && /^https?:/i.test(c.thumbnail.url))) {
        return false;
      }
      if (c.params != null) {
        let params = null;
        try { params = typeof c.params === "string" ? JSON.parse(c.params) : c.params; } catch {}
        if (params && typeof params === "object") {
          for (const k of ["oriUrl", "hdUrl", "hd", "normalUrl", "fileUrl", "downloadUrl", "url"]) {
            if (typeof params[k] === "string" && /^https?:/i.test(params[k])) return false;
          }
        }
      }
      if (c.id != null && c.catId != null) return false;
      const s = c.title || c.text || c.caption || c.description || "";
      return !s || PLACEHOLDER.test(String(s));
    }
    return false;
  }

  function mediaUrls(m) {
    if (!m || typeof m !== "object") return undefined;
    const msg = contentOf(m);
    const u = {};
    if (msg && typeof msg === "object") {
      let params = {};
      try {
        params = typeof msg.params === "string" ? JSON.parse(msg.params) : msg.params || {};
      } catch {}
      for (const k of ["oriUrl", "hdUrl", "hd", "normalUrl", "fileUrl", "downloadUrl", "url"]) {
        const outKey = k === "hd" ? "hdUrl" : k;
        if (!u[outKey] && typeof params[k] === "string" && /^https?:/i.test(params[k])) u[outKey] = params[k];
      }
      const mid = idOf(m);
      const rendered = mid ? renderedMedia.get(mid) : null;
      if (rendered) u.url = rendered;
      for (const key of ["normal", "thumbnail"]) {
        if (msg[key] && typeof msg[key].url === "string" && /^https?:/i.test(msg[key].url)) {
          u[key === "normal" ? "normalUrl" : "thumbUrl"] = msg[key].url;
        }
      }
    }
    const sources = [msg, m];
    if (Array.isArray(m.attachments)) {
      for (let i = 0; i < Math.min(m.attachments.length, 5); i++) sources.push(m.attachments[i]);
    }
    for (const src of sources) {
      if (!src || typeof src !== "object") continue;
      for (const k of MEDIA_URL_KEYS) {
        if (!u[k] && typeof src[k] === "string" && /^https?:/i.test(src[k])) u[k] = src[k];
      }
    }
    return Object.keys(u).length ? u : undefined;
  }

  function noteConversation(cid, metadata) {
    const id = String(cid);
    const previous = conversationInfo.get(id) || {};
    const merged = { ...previous };
    if (metadata && typeof metadata.convName === "string" && metadata.convName.trim()) {
      merged.convName = metadata.convName.slice(0, 256);
    }
    if (metadata && typeof metadata.isGroup === "boolean") merged.isGroup = metadata.isGroup;
    if (JSON.stringify(previous) !== JSON.stringify(merged)) {
      conversationInfo.set(id, merged);
      send("conversation", { conversationId: id, ...merged });
    }
  }

  function pack(m, convId) {
    const c = contentOf(m);
    const media = mediaUrls(m);
    return {
      msgId: idOf(m),
      cliMsgId: m.cliMsgId != null ? String(m.cliMsgId) : undefined,
      fromUid: fromUidOf(m),
      toUid: toUidOf(m),
      conversationId: String(convId),
      ...conversationInfo.get(String(convId)),
      msgType: msgTypeOf(m),
      ts: tsOf(m),
      dName: displayNameOf(m),
      content: trim(c),
      media,
      full: trim(m),
    };
  }

  // ---- structural store & message-collection discovery ----------------------
  function isMessageLike(o) {
    if (!o || typeof o !== "object" || Array.isArray(o)) return false;
    if (!idOf(o)) return false;
    let signals = 0;
    if (contentOf(o) !== undefined) signals++;
    if (fromUidOf(o) !== undefined) signals++;
    if (tsOf(o) !== undefined) signals++;
    if (msgTypeOf(o) !== undefined) signals++;
    return signals >= 2;
  }

  function looksLikeMessageArray(arr) {
    if (!Array.isArray(arr) || arr.length === 0) return false;
    const sampleCount = Math.min(arr.length, 5);
    let hits = 0;
    for (let i = 0; i < sampleCount; i++) {
      if (isMessageLike(arr[arr.length - 1 - i])) hits++;
    }
    return hits >= 1;
  }

  function extractEntityArray(obj) {
    if (!obj || typeof obj !== "object" || Array.isArray(obj)) return null;
    if (Array.isArray(obj.ids) && obj.entities && typeof obj.entities === "object" && obj.ids.length > 0) {
      const sample = [];
      for (let i = Math.max(0, obj.ids.length - 5); i < obj.ids.length; i++) {
        const it = obj.entities[obj.ids[i]];
        if (it) sample.push(it);
      }
      if (looksLikeMessageArray(sample)) {
        const out = [];
        for (let i = 0; i < obj.ids.length; i++) {
          const it = obj.entities[obj.ids[i]];
          if (it && typeof it === "object") out.push(it);
        }
        return out;
      }
    }
    return null;
  }

  function looksLikeMessageDict(obj) {
    if (!obj || typeof obj !== "object" || Array.isArray(obj)) return false;
    const keys = Object.keys(obj);
    if (keys.length === 0 || keys.length > 2000) return false;
    const sampleCount = Math.min(keys.length, 5);
    let hits = 0;
    for (let i = 0; i < sampleCount; i++) {
      if (isMessageLike(obj[keys[keys.length - 1 - i]])) hits++;
    }
    return hits >= Math.min(2, sampleCount) && hits >= 1;
  }

  let discoveredPath = null;
  function extractMessageCollections(st) {
    if (!st || typeof st !== "object") return [];

    // 1. Fast-path: classic Zalo PC structure
    const alls = st.conversations && st.conversations.alls;
    if (alls && typeof alls === "object") {
      const fast = [];
      for (const convId in alls) {
        const conv = alls[convId];
        if (conv && Array.isArray(conv.messages)) {
          fast.push({ convId: String(convId), messages: conv.messages, path: "conversations.alls", convObj: conv });
        }
      }
      if (fast.length > 0) {
        discoveredPath = "conversations.alls";
        return fast;
      }
    }

    // 2. Version-agnostic structural BFS
    const results = [];
    const seen = new WeakSet();
    const queue = [{ node: st, path: "", convHint: null, depth: 0 }];
    let visited = 0;
    const MAX_NODES = 2500;
    const MAX_DEPTH = 6;
    const ARRAY_KEYS = ["messages", "items", "list", "msgs", "data", "records"];

    while (queue.length && visited < MAX_NODES) {
      const cur = queue.shift();
      const { node, path, convHint, depth } = cur;
      if (!node || typeof node !== "object" || seen.has(node)) continue;
      seen.add(node);
      visited++;

      if (Array.isArray(node)) {
        if (looksLikeMessageArray(node)) {
          const cid = convHint || path || "default";
          results.push({ convId: String(cid), messages: node, path: path || "root", convObj: null });
          if (!discoveredPath) discoveredPath = path || "root";
        }
        continue;
      }

      const entityArr = extractEntityArray(node);
      if (entityArr) {
        const cid = convHint || path || "default";
        results.push({ convId: String(cid), messages: entityArr, path: path || "root", convObj: node });
        if (!discoveredPath) discoveredPath = path || "root";
        continue;
      }

      if (depth >= MAX_DEPTH) continue;

      if (node instanceof Map || Object.prototype.toString.call(node) === "[object Map]") {
        let count = 0;
        for (const [k, v] of node.entries()) {
          if (count++ > 300) break;
          if (!v || typeof v !== "object") continue;
          if (Array.isArray(v) && looksLikeMessageArray(v)) {
            const p = path ? path + ".*" : "*";
            results.push({ convId: String(k), messages: v, path: p, convObj: null });
            if (!discoveredPath) discoveredPath = p;
          } else {
            queue.push({ node: v, path: path ? path + ".*" : "*", convHint: String(k), depth: depth + 1 });
          }
        }
        continue;
      }

      let matchedChildArr = false;
      for (const ak of ARRAY_KEYS) {
        const child = node[ak];
        const arr = Array.isArray(child) && looksLikeMessageArray(child) ? child : extractEntityArray(child);
        if (arr) {
          const cid =
            convHint ||
            (node.conversationId != null ? String(node.conversationId) : null) ||
            (node.convId != null ? String(node.convId) : null) ||
            (node.threadId != null ? String(node.threadId) : null) ||
            (node.id != null ? String(node.id) : null) ||
            path ||
            "default";
          const p = path ? path + "." + ak : ak;
          results.push({ convId: cid, messages: arr, path: p, convObj: node });
          if (!discoveredPath) discoveredPath = p;
          matchedChildArr = true;
          break;
        }
      }
      if (matchedChildArr) continue;

      if (depth >= 1 && looksLikeMessageDict(node)) {
        const arr = Object.values(node).filter(isMessageLike);
        if (arr.length > 0) {
          const cid = convHint || path || "default";
          results.push({ convId: String(cid), messages: arr, path: path || "root", convObj: null });
          if (!discoveredPath) discoveredPath = path || "root";
          continue;
        }
      }

      const keys = Object.keys(node);
      const isLikelyIdMap = keys.length > 0 && keys.length <= 500 && keys.every((k) => /\d/.test(k) && /^[-_A-Za-z0-9]{4,}$/.test(k));
      const limit = Math.min(keys.length, 300);
      for (let i = 0; i < limit; i++) {
        const k = keys[i];
        if (k.startsWith("__")) continue;
        let v;
        try {
          v = node[k];
        } catch {
          continue;
        }
        if (!v || typeof v !== "object") continue;
        const nextPath = path ? path + "." + (isLikelyIdMap ? "*" : k) : k;
        queue.push({
          node: v,
          path: nextPath,
          convHint: isLikelyIdMap ? k : convHint,
          depth: depth + 1,
        });
      }
    }
    return results;
  }

  function fiberKey(el) {
    for (const k in el) {
      if (k.startsWith("__reactContainer$") || k.startsWith("__reactFiber$") || k.startsWith("__reactInternalInstance$")) {
        return k;
      }
    }
    return null;
  }

  function isStoreLike(s) {
    return !!(s && typeof s.getState === "function" && typeof s.subscribe === "function");
  }

  function findAllStores() {
    const stores = new Set();
    const all = document.querySelectorAll("*");
    for (let i = 0; i < all.length; i++) {
      const k = fiberKey(all[i]);
      if (!k) continue;
      let f = all[i][k];
      if (f && f.current) f = f.current;
      let d = 0;
      while (f && d < 60) {
        const cand = [
          f.memoizedProps && f.memoizedProps.store,
          f.memoizedProps && f.memoizedProps.value && f.memoizedProps.value.store,
          f.stateNode && f.stateNode.store,
        ];
        for (const s of cand) {
          if (isStoreLike(s)) stores.add(s);
        }
        f = f.return;
        d++;
      }
    }
    for (const gk of ["__REDUX_STORE__", "__store__", "store", "zaloStore"]) {
      try {
        if (isStoreLike(window[gk])) stores.add(window[gk]);
      } catch (_) {}
    }
    return [...stores];
  }

  function findMsgStore() {
    const stores = findAllStores();
    for (const s of stores) {
      try {
        const st = s.getState();
        if (st && st.conversations && st.conversations.alls) {
          discoveredPath = "conversations.alls";
          return s;
        }
      } catch (e) {}
    }
    for (const s of stores) {
      try {
        const st = s.getState();
        const cols = extractMessageCollections(st);
        if (cols.length > 0) return s;
      } catch (e) {}
    }
    return null;
  }

  // ---- snapshot + behavioral diffing + enum auto-learning -------------------
  const prev = new Map();
  const convSig = new Map();
  const convPrevIds = new Map();
  const learnedUndoTypes = new Set([20, "20", -27, "-27", -28, "-28", "chat.undo", "chat.delete.everyone", "chat.vanish"]);

  const originals = (window.__zcapOriginals = window.__zcapOriginals || new Map());
  function mediaKindOfMsg(mt, c) {
    const s = String(mt ?? "").toLowerCase();
    if (["4", "13", "401", "402", "403", "404", "2502"].includes(s) || s.includes("sticker") || (c && c.catId != null)) return "sticker";
    if (s === "3" || /voice|audio/.test(s)) return "audio";
    if (s === "18" || /video/.test(s)) return "video";
    if (["2", "5", "7", "11", "2503"].includes(s) || /photo|image|gif|doodle/.test(s)) return "image";
    return "file";
  }
  function bestMediaUrl(media, c) {
    if (media && typeof media === "object") {
      for (const k of ["oriUrl", "hdUrl", "normalUrl", "url", "stickerUrl", "thumbUrl", "thumb"]) {
        if (typeof media[k] === "string" && /^https:\/\//i.test(media[k])) return media[k];
      }
    }
    if (c && typeof c === "object" && c.id != null && /^\d{1,128}$/.test(String(c.id)) && c.catId != null) {
      return "https://zalo-api.zadn.vn/api/emoticon/sticker/webpc?eid=" + String(c.id) + "&size=130";
    }
    return undefined;
  }
  function rememberOriginal(m) {
    const id = idOf(m);
    if (!id) return;
    const c = contentOf(m);
    const mt = msgTypeOf(m);
    if (isEmpty(c) || isExplicitUndo(m) || (mt != null && learnedUndoTypes.has(mt))) return;
    const text = typeof c === "string" ? c : c.title || c.text || c.caption || c.description || "";
    const media = mediaUrls(m);
    const remoteUrl = bestMediaUrl(media, c);
    const previous = originals.get(id);
    const hasLocalSeed = !!(previous && previous.mediaPort && previous.mediaToken && previous.mediaUrl);
    const detectedKind = mediaKindOfMsg(mt, c);
    const preservedKind = detectedKind === "file" && previous && previous.mediaKind && previous.mediaKind !== "file" ? previous.mediaKind : detectedKind;
    const entry = {
      content: text || (previous && previous.content) || "",
      hasMedia: !!media || !!remoteUrl || !!(previous && previous.hasMedia),
      mediaKind: preservedKind,
      mediaPort: hasLocalSeed ? previous.mediaPort : undefined,
      mediaToken: hasLocalSeed ? previous.mediaToken : undefined,
      mediaUrl: hasLocalSeed ? previous.mediaUrl : remoteUrl || (previous && previous.mediaUrl) || undefined,
      mediaFallbackUrl: hasLocalSeed
        ? (previous && previous.mediaFallbackUrl) || remoteUrl
        : (previous && previous.mediaFallbackUrl) || undefined,
      dName: displayNameOf(m) || (previous && previous.dName),
      msgType: mt,
      fromUid: fromUidOf(m) || (previous && previous.fromUid),
    };
    originals.set(id, entry);
    if (m.cliMsgId != null && String(m.cliMsgId) !== "" && String(m.cliMsgId) !== id) {
      const cliKey = String(m.cliMsgId);
      const prevCli = originals.get(cliKey);
      if (!prevCli || (!prevCli.content && !prevCli.hasMedia) || (!prevCli.mediaUrl && (entry.mediaUrl || entry.content))) {
        originals.set(cliKey, entry);
      }
    }
  }

  window.__zcapSeed = function (obj) {
    try {
      for (const id in obj) {
        if (obj[id] && (obj[id].content || obj[id].hasMedia)) {
          originals.set(id, obj[id]);
        }
      }
      scheduleEnhance();
      return originals.size;
    } catch {
      return -1;
    }
  };

  function emitFlow(stage, detail) {
    send("flow", Object.assign({ stage }, detail));
  }

  const RECALL_SCAN_WINDOW = 300;
  function scan(store) {
    let st;
    try {
      st = store.getState();
    } catch (e) {
      return;
    }
    const collections = extractMessageCollections(st);
    if (!collections.length) return;

    for (let ci = 0; ci < collections.length; ci++) {
      const { convId, messages: msgs, path: colPath, convObj } = collections[ci];
      if (!Array.isArray(msgs)) continue;
      if (convObj && typeof convObj === "object") {
        const meta = {
          convName: convObj.groupName || convObj.convName || convObj.displayName || convObj.zName || convObj.name || "",
          isGroup:
            typeof convObj.isGroup === "boolean"
              ? convObj.isGroup
              : convObj.groupId != null || convObj.groupName
                ? true
                : undefined,
        };
        if (meta.convName || meta.isGroup !== undefined) noteConversation(convId, meta);
      }

      const colKey = (colPath || "") + "::" + convId;
      const from = Math.max(0, msgs.length - 120);
      // Wider window: every tracked message contributes cheap type/empty flags
      // (so a recall of an older loaded message still changes the signature),
      // while only the recent tail hashes content on every store update.
      const processFrom = Math.max(0, msgs.length - RECALL_SCAN_WINDOW);

      let contentSig = msgs.length + "|";
      for (let i = processFrom; i < msgs.length; i++) {
        const m = msgs[i];
        if (!m) continue;
        const id = idOf(m);
        if (!id) continue;
        const mt = msgTypeOf(m);
        const c = contentOf(m);
        const emp = isEmpty(c) || isExplicitUndo(m) || (mt != null && learnedUndoTypes.has(mt)) ? 0 : 1;
        contentSig += id + ":" + (mt == null ? "" : mt) + "=" + emp + (i >= from ? "#" + hashStr(asStr(c).slice(0, MAX_STR)) : "") + ";";
      }
      if (convSig.get(colKey) === contentSig) continue;
      convSig.set(colKey, contentSig);

      const currentIds = [];
      const currentIdSet = new Set();

      // Once the collection changed, ingest originals across the wider window
      // so older loaded messages (scrolled-up pages) are archived and can be
      // recovered if they are recalled later.
      for (let i = processFrom; i < msgs.length; i++) {
        const m = msgs[i];
        const id = idOf(m);
        if (!id) continue;
        currentIds.push(id);
        currentIdSet.add(id);

        loadedMessages.set(id, { message: m, conversationId: convId });
        if (loadedMessages.size > 4000) loadedMessages.delete(loadedMessages.keys().next().value);

        const c = contentOf(m);
        const mt = msgTypeOf(m);
        const cStr = asStr(c);
        const explicitUndo = isExplicitUndo(m);
        const contentEmpty = isEmpty(c);
        const typeIsUndo = mt != null && learnedUndoTypes.has(mt);
        const empty = contentEmpty || explicitUndo || typeIsUndo;

        if (!empty) rememberOriginal(m);

        const p = prev.get(id);
        if (!p) {
          prev.set(id, { c: cStr, empty, t: mt, convId });
          if (prev.size > 20000) prev.delete(prev.keys().next().value);
          if (!empty) {
            send("msg", pack(m, convId));
            emitFlow("state_msg", { convId, msgId: id, msgType: mt, fromUid: fromUidOf(m) });
          } else if (typeIsUndo || explicitUndo) {
            send("recall", {
              type: "HISTORY_RECALL",
              recallReason: recallReasonOf(m),
              msgIds: [id],
              cliMsgIds: m.cliMsgId != null && String(m.cliMsgId) !== "" ? [String(m.cliMsgId)] : undefined,
              conversationId: String(convId),
              sentAt: tsOf(m),
              fromUid: fromUidOf(m),
              dName: displayNameOf(m),
            });
          }
        } else if (!p.empty && empty) {
          let recallKind = "DIFF_RECALL";
          if (mt != null && mt !== p.t) {
            if (!learnedUndoTypes.has(mt)) {
              learnedUndoTypes.add(mt);
              send("hook-status", "learned-undo-msgType:" + mt);
              emitDiagnostics();
              recallKind = "TYPE_FLIP_RECALL";
            } else if (!PLACEHOLDER.test(cStr)) {
              recallKind = "TYPE_FLIP_RECALL";
            }
          }
          send("recall", {
            type: recallKind,
            recallReason: recallReasonOf(m),
            msgIds: [id],
            cliMsgIds: m.cliMsgId != null && String(m.cliMsgId) !== "" ? [String(m.cliMsgId)] : undefined,
            conversationId: String(convId),
            newMsgType: mt,
            prevMsgType: p.t,
          });
          emitFlow("state_recall", { convId, msgId: id, recallType: recallKind, prevMsgType: p.t, newMsgType: mt });
          prev.set(id, { c: cStr, empty: true, t: mt, convId });
          scheduleEnhance();
        } else if (!p.empty && mt != null && mt !== p.t && (cStr.length === 0 || cStr === "{}" || PLACEHOLDER.test(cStr))) {
          learnedUndoTypes.add(mt);
          send("recall", {
            type: "TYPE_FLIP_RECALL",
            msgIds: [id],
            cliMsgIds: m.cliMsgId != null && String(m.cliMsgId) !== "" ? [String(m.cliMsgId)] : undefined,
            conversationId: String(convId),
            newMsgType: mt,
            prevMsgType: p.t,
          });
          emitFlow("state_recall", { convId, msgId: id, recallType: "TYPE_FLIP_RECALL", prevMsgType: p.t, newMsgType: mt });
          prev.set(id, { c: cStr, empty: true, t: mt, convId });
          scheduleEnhance();
        } else if (p.c !== cStr) {
          prev.set(id, { c: cStr, empty, t: mt, convId });
          if (!empty) {
            send("msg", pack(m, convId));
            emitFlow("state_edit", { convId, msgId: id, msgType: mt });
          }
        }
      }

      const prevIds = convPrevIds.get(colKey);
      if (prevIds && prevIds.length >= 3 && currentIds.length >= 2) {
        for (let i = 1; i < prevIds.length - 1; i++) {
          const oldId = prevIds[i];
          if (currentIdSet.has(oldId)) continue;
          const p = prev.get(oldId);
          if (!p || p.empty) continue;
          let hasBefore = false;
          for (let b = i - 1; b >= 0; b--) {
            if (currentIdSet.has(prevIds[b])) {
              hasBefore = true;
              break;
            }
          }
          if (!hasBefore) continue;
          let hasAfter = false;
          for (let a = i + 1; a < prevIds.length; a++) {
            if (currentIdSet.has(prevIds[a])) {
              hasAfter = true;
              break;
            }
          }
          if (hasBefore && hasAfter) {
            p.empty = true;
            send("recall", {
              type: "DELETED_RECALL",
              msgIds: [oldId],
              conversationId: String(convId),
              prevMsgType: p.t,
            });
            emitFlow("state_recall", { convId, msgId: oldId, recallType: "DELETED_RECALL" });
            scheduleEnhance();
          }
        }
      }
      convPrevIds.set(colKey, currentIds);
    }
  }

  // ---- CSS-agnostic in-Zalo overlay + inline media -------------------------
  function isMessagePropObject(o) {
    return !!(
      o &&
      typeof o === "object" &&
      !Array.isArray(o) &&
      (msgTypeOf(o) !== undefined || contentOf(o) !== undefined || fromUidOf(o) !== undefined || tsOf(o) !== undefined)
    );
  }

  function idsFromMessageObj(o) {
    if (!o || typeof o !== "object") return [];
    const out = [];
    for (const k of ["msgId", "globalMsgId", "cliMsgId", "messageId"]) {
      if (o[k] != null && o[k] !== "") {
        const s = String(o[k]);
        if (!out.includes(s)) out.push(s);
      }
    }
    if (isMessagePropObject(o) && o.id != null && o.id !== "") {
      const s = String(o.id);
      if (!out.includes(s)) out.push(s);
    }
    return out;
  }

  function msgIdsOfNode(el) {
    const out = [];
    const add = (val) => {
      if (val != null && val !== "") {
        const s = String(val);
        if (!out.includes(s)) out.push(s);
      }
    };
    const fk = fiberKey(el);
    let f = fk ? el[fk] : null;
    let d = 0;
    while (f && d < 45) {
      const ps = f.memoizedProps;
      if (ps && typeof ps === "object") {
        for (const key of ["data", "message", "msg"]) {
          if (ps[key] && typeof ps[key] === "object") {
            idsFromMessageObj(ps[key]).forEach(add);
          }
        }
        // Check explicit message-ID props on the fiber itself; never bare ps.id
        // because DOM fibers expose element HTML id attributes (e.g. "mtc-...").
        for (const k of ["msgId", "globalMsgId", "cliMsgId", "messageId"]) {
          if (ps[k] != null && ps[k] !== "") add(ps[k]);
        }
        if (!out.length) {
          for (const k in ps) {
            const v = ps[k];
            if (isMessagePropObject(v)) {
              idsFromMessageObj(v).forEach(add);
            }
          }
        }
        if (out.length) break;
      }
      f = f.return;
      d++;
    }
    // Also collect DOM bb_msg_id_* fallback (often cliMsgId) when not already present.
    let cur = el;
    for (let depth = 0; cur && depth < 10; depth++) {
      const domId = cur.id || (cur.getAttribute && cur.getAttribute("id")) || "";
      const m = /^bb_msg_id_([A-Za-z0-9_-]+)$/.exec(String(domId));
      if (m) {
        add(m[1]);
        break;
      }
      cur = cur.parentElement;
    }
    return out;
  }

  function msgIdOfNode(el) {
    const ids = msgIdsOfNode(el);
    return ids.length ? ids[0] : null;
  }
  const msgIdOfUndoSpan = msgIdOfNode;

  function injectStyle() {
    if (document.getElementById("zcap-style")) return;
    const st = document.createElement("style");
    st.id = "zcap-style";
    st.textContent =
      ".zcap-restored{display:inline-block;margin-top:4px;padding:3px 8px;border-radius:8px;" +
      "background:rgba(45,212,191,.16);border:1px solid rgba(45,212,191,.5);color:#0b7a6e;" +
      "font-style:normal;font-size:13px;line-height:1.4;white-space:pre-wrap;word-break:break-word;max-width:420px}" +
      ".zcap-restored b{font-style:normal;opacity:.7;margin-right:4px}" +
      ".zcap-restored-media{display:block;max-width:min(260px,100%);max-height:260px;object-fit:contain;margin-top:6px;border-radius:8px}" +
      ".zcap-restored-media.sticker{max-width:180px;max-height:180px;background:transparent}" +
      ".zcap-none{color:#b45309;background:rgba(245,158,11,.12);border-color:rgba(245,158,11,.4)}";
    (document.head || document.documentElement).appendChild(st);
  }

  function findUndoElements() {
    const found = new Set();
    const classic = document.querySelectorAll("span.undo-message");
    classic.forEach((el) => {
      if (el.closest && el.closest(".conv-item")) return;
      found.add(el);
    });
    const candidates = document.querySelectorAll("span, p, div");
    for (let i = 0; i < candidates.length; i++) {
      const el = candidates[i];
      if (found.has(el)) continue;
      if (el.classList && el.classList.contains("zcap-restored")) continue;
      if (el.children && el.children.length > 0) continue;
      const txt = (el.textContent || "").trim();
      if (txt.length < 5 || txt.length > 120) continue;
      if (!PLACEHOLDER.test(txt)) continue;
      if (el.closest && el.closest(".conv-item")) continue;
      found.add(el);
    }
    return [...found];
  }

  function enhance() {
    injectStyle();
    const spans = findUndoElements();
    spans.forEach((s) => {
      const ids = msgIdsOfNode(s);
      if (!ids.length) return;
      let matchedId = null;
      let o = null;
      for (let i = 0; i < ids.length; i++) {
        const cand = originals.get(String(ids[i]));
        if (cand) {
          matchedId = String(ids[i]);
          o = cand;
          break;
        }
      }
      const id = matchedId || String(ids[0]);
      const signature = JSON.stringify([
        id,
        (o && o.content) || "",
        !!(o && o.hasMedia),
        o && o.mediaKind,
        (o && o.mediaUrl) || "",
        (o && o.mediaFallbackUrl) || "",
        (o && o.mediaPort) || 0,
      ]);
      const host = s.parentElement || s;
      const existingBoxes = host.querySelectorAll ? [...host.querySelectorAll(".zcap-restored")] : [];
      const hasMatchingBox = existingBoxes.some((old) => {
        const oldId = (old && old.dataset && old.dataset.messageId) || (old && old.getAttribute && old.getAttribute("data-message-id"));
        return oldId === String(id);
      });
      if (s.getAttribute("data-zcap") === signature && hasMatchingBox) return;
      s.setAttribute("data-zcap", signature);
      for (const old of existingBoxes) {
        const oldId = (old && old.dataset && old.dataset.messageId) || (old && old.getAttribute && old.getAttribute("data-message-id"));
        if (old && old.remove && (!oldId || oldId === String(id) || ids.includes(String(oldId)))) old.remove();
      }
      const box = document.createElement("span");
      if (box.dataset) box.dataset.messageId = String(id);
      else if (box.setAttribute) box.setAttribute("data-message-id", String(id));
      box.className = "zcap-restored";
      if (box.style) box.style.display = "block";
      if (o && o.content) box.appendChild(document.createTextNode("🔓 " + o.content));
      if (o && o.hasMedia && ["image", "sticker"].includes(o.mediaKind)) {
        const image = document.createElement("img");
        image.className = "zcap-restored-media" + (o.mediaKind === "sticker" ? " sticker" : "");
        image.alt = o.mediaKind === "sticker" ? "Sticker đã thu hồi" : "Ảnh đã thu hồi";
        image.loading = "lazy";
        image.referrerPolicy = "no-referrer";
        const allowedUrl = (value) => {
          try {
            const url = new URL(value);
            if (url.username || url.password || url.hash) return "";
            if (
              url.protocol === "http:" &&
              !url.search &&
              url.hostname === "127.0.0.1" &&
              url.port === String(o.mediaPort) &&
              /^[a-f0-9]{64}$/.test(o.mediaToken || "") &&
              url.pathname.startsWith("/inline-media/" + o.mediaToken + "/") &&
              /^\/inline-media\/[a-f0-9]{64}\/[\w.-]+$/.test(url.pathname)
            ) {
              return url.href;
            }
            if (
              url.protocol === "https:" &&
              ["zalo.me", "zaloapp.com", "zadn.vn", "zdn.vn", "z-cdn.me"].some(
                (domain) => url.hostname === domain || url.hostname.endsWith("." + domain)
              )
            ) {
              return url.href;
            }
          } catch {}
          return "";
        };
        const local = allowedUrl(o.mediaUrl);
        const fallback = allowedUrl(o.mediaFallbackUrl);
        if (local) {
          let triedFallback = false;
          image.src = local;
          image.onerror = () => {
            if (!triedFallback && fallback) {
              triedFallback = true;
              image.src = fallback;
              return;
            }
            image.onerror = null;
            image.replaceWith(document.createTextNode("Không tải được tệp media đã lưu."));
          };
          box.appendChild(image);
        } else if (fallback) {
          image.src = fallback;
          image.onerror = () => {
            image.onerror = null;
            image.replaceWith(document.createTextNode("Không tải được tệp media đã lưu."));
          };
          box.appendChild(image);
        } else {
          box.appendChild(document.createTextNode(o.mediaKind === "sticker" ? "Sticker đã thu hồi" : "Ảnh đã thu hồi"));
        }
      } else if (o && o.hasMedia) {
        if (o.content) box.appendChild(document.createElement("br"));
        const mediaLabel =
          o.mediaKind === "video"
            ? "Video đã ghi nhận trong kho."
            : o.mediaKind === "audio"
              ? "Tin nhắn thoại đã ghi nhận trong kho."
              : "Tệp đã ghi nhận trong kho.";
        box.appendChild(document.createTextNode(mediaLabel));
      }
      if ((o && o.content) || (o && o.hasMedia)) {
        // Recovered content rendered inside bubble
      } else {
        box.className += " zcap-none";
        box.textContent = "Chưa tìm thấy bản gốc trong kho.";
      }
      host.appendChild(box);
      emitFlow("dom_overlay", { msgId: id, recovered: !!((o && o.content) || (o && o.hasMedia)) });
    });
  }

  // ---- CSS-agnostic global sidebar recall detection -------------------------
  function convIdOfRow(el) {
    const fk = fiberKey(el);
    let f = fk ? el[fk] : null;
    let d = 0;
    while (f && d < 50) {
      const ps = f.memoizedProps;
      if (ps) {
        const c = ps.conversation || ps.thread || ps.chat;
        if (c && (c.userId != null || c.conversationId != null || c.threadId != null || c.id != null)) {
          const cid = String(c.userId ?? c.conversationId ?? c.threadId ?? c.id);
          noteConversation(cid, {
            convName: c.groupName || c.convName || c.displayName || c.zName || c.name,
            isGroup: typeof c.isGroup === "boolean" ? c.isGroup : c.groupId != null || c.groupName ? true : undefined,
          });
          return cid;
        }
        for (const k of ["conversationId", "convId", "userId", "threadId", "chatId", "id"]) {
          if (ps[k] != null && /^[-A-Za-z0-9_]+$/.test(String(ps[k])) && String(ps[k]).length > 5) return String(ps[k]);
        }
        if (ps.data && ps.data.conversationId != null) return String(ps.data.conversationId);
      }
      f = f.return;
      d++;
    }
    return null;
  }

  const sidebarPrev = new Map();
  const sidebarReported = new Set();

  function scanSidebar() {
    let rows = [...document.querySelectorAll(".conv-item")];
    if (rows.length === 0) {
      const listItems = document.querySelectorAll("[role='listitem'], [data-id], [data-conv-id]");
      for (let i = 0; i < listItems.length; i++) {
        if (convIdOfRow(listItems[i])) rows.push(listItems[i]);
      }
    }
    rows.forEach((row) => {
      const cid = convIdOfRow(row);
      if (!cid) return;
      const prevEl = row.querySelector("span.inline") || row.querySelector("[class*='preview'], [class*='last-msg']");
      const nameEl = row.querySelector(".truncate") || row.querySelector("[class*='name'], [class*='title']");
      let preview = prevEl ? (prevEl.textContent || "").trim() : "";
      let name = nameEl ? (nameEl.textContent || "").trim() : undefined;
      if (!preview) {
        const leaves = [...row.querySelectorAll("span, div")].filter(
          (el) => (!el.children || el.children.length === 0) && (el.textContent || "").trim().length > 0
        );
        if (leaves.length >= 2) {
          if (!name) name = (leaves[0].textContent || "").trim();
          preview = (leaves[leaves.length - 1].textContent || "").trim();
        }
      }
      if (name) noteConversation(cid, { convName: name });
      if (!preview) return;
      const isPlaceholder = PLACEHOLDER.test(preview);
      if (isPlaceholder) {
        const prior = sidebarPrev.get(cid);
        if (prior && !PLACEHOLDER.test(prior) && !/^(?:Bạn:\s*)?(?:Hình ảnh|Ảnh|Sticker|Nhãn dán|Video)$/i.test(prior)) {
          const key = cid + "\u0000" + prior;
          if (!sidebarReported.has(key)) {
            sidebarReported.add(key);
            if (sidebarReported.size > 5000) sidebarReported.delete(sidebarReported.values().next().value);
            // Sidebar detection has no message object, so the exact kind is unknown;
            // emit the generic user-recall class. The authoritative WIRE/store recall,
            // when present, still carries the precise reason (e2ee_undo/delete_everyone).
            send("recall", { type: "SIDEBAR_RECALL", recallReason: "undo", conversationId: cid, convName: name, originalText: prior });
            emitFlow("sidebar_recall", { convId: cid, convName: name });
          }
        }
      } else {
        sidebarPrev.set(cid, preview);
      }
    });
  }

  function collectRenderedMedia() {
    for (const element of Array.from(document.querySelectorAll('[class*="sticker"]')).slice(0, 500)) {
      const key = fiberKey(element);
      let fiber = key && element[key];
      for (let depth = 0; fiber && depth < 20; depth++, fiber = fiber.return) {
        const sticker = fiber.memoizedProps && fiber.memoizedProps.sticker;
        if (!sticker || sticker.id == null) continue;
        const url = sticker.stickerGifUrl || sticker.stickerWebpUrl || sticker.stickerUrl;
        if (typeof url !== "string" || !/^https?:\/\//i.test(url)) continue;
        for (const [messageId, loaded] of loadedMessages) {
          const content = contentOf(loaded.message);
          if (!content || content.catId == null || String(content.id) !== String(sticker.id)) continue;
          if (renderedMedia.get(messageId) === url) continue;
          renderedMedia.set(messageId, url);
          rememberOriginal(loaded.message);
          send("msg", pack(loaded.message, loaded.conversationId));
        }
        break;
      }
    }
    for (const image of Array.from(document.querySelectorAll("img")).slice(0, 1000)) {
      const url = image.currentSrc || image.src;
      if (!/^https?:\/\//i.test(url || "")) continue;
      const id = msgIdOfUndoSpan(image);
      const loaded = id != null && loadedMessages.get(String(id));
      const content = loaded && contentOf(loaded.message);
      const lmt = loaded && msgTypeOf(loaded.message);
      const isImgOrSticker = [2, 4, 5, 7, 11, 13, 401, 402, 403, 404, 2502, 2503].includes(lmt) || /photo|sticker|gif/i.test(String(lmt || "")) || (content && content.catId != null);
      if (!loaded || !isImgOrSticker) continue;
      if (renderedMedia.get(String(id)) === url) continue;
      renderedMedia.set(String(id), url);
      if (renderedMedia.size > 4000) renderedMedia.delete(renderedMedia.keys().next().value);
      rememberOriginal(loaded.message);
      send("msg", pack(loaded.message, loaded.conversationId));
    }
  }

  // ---- read-only runtime flow tracer (WS + HTTP + XHR + Redux actions) ------
  const observedWsCmds = new Set();
  const observedActions = new Set();
  const ZALO_WS_CMD_NAMES = {
    1: "AUTHEN_KEY_EXCHANGE", 2: "PING_HEARTBEAT", 4: "PING_ACTIVE",
    501: "PUSH_MSG_1_1", 502: "PUSH_STATUS_1_1", 504: "CLEAR_UNREADS_1_1",
    510: "PULL_MSG_1_1", 511: "PULL_MSG_GROUP", 513: "PULL_E2EE_MSG_1_1", 514: "PULL_E2EE_MSG_GROUP",
    516: "E2EE_SESSION_OFFLINE", 518: "E2EE_OFFLINE_ACK_1_1", 519: "E2EE_OFFLINE_ACK_GROUP",
    521: "PUSH_MSG_GROUP", 522: "PUSH_STATUS_GROUP", 524: "CLEAR_UNREADS_GROUP",
    530: "PUSH_LIST_INTERACTIVE_FILE", 532: "VERIFY_MSG", 533: "HAS_MSG", 534: "PUSH_MISS_MSG",
    537: "PULL_LIST_INTERACTIVE_FILE", 564: "E2EE_GET_KEY_ID", 570: "GET_MSG", 571: "PRELOAD",
    575: "GET_STATUS_MSG", 576: "GET_STATUS_MSG_GROUP", 577: "GET_LAST_DELIVER_SEEN",
    601: "CTRL_PUSH_CTRL", 602: "CTRL_ACTION", 603: "CTRL_PULL_CTRL", 604: "CTRL_PULL_VOIP",
    610: "CTRL_PULL_REACT", 611: "CTRL_PULL_REACT_BIG_GR", 612: "CTRL_PUSH_REACT",
    613: "CTRL_PUSH_CLEAR_REACT", 614: "CTRL_GET_LAST_SEEN_REACT",
    620: "CLOUD_PUSH", 621: "CLOUD_NEED_VERIFY", 623: "CLOUD_DONE_MIGRATE",
  };

  function parseZaloWsFrame(data) {
    try {
      let bytes = null;
      if (data instanceof ArrayBuffer) bytes = new Uint8Array(data);
      else if (ArrayBuffer.isView(data)) bytes = new Uint8Array(data.buffer, data.byteOffset, data.byteLength);
      else if (typeof data === "string") {
        return { kind: "text", size: data.length, preview: data.slice(0, 120) };
      }
      if (!bytes || bytes.length < 4) return null;
      const ver = bytes[0];
      const cmd = bytes[1] | (bytes[2] << 8);
      const subCmd = bytes[3];
      let meta = {};
      if (bytes.length > 4) {
        const txt = new TextDecoder("utf-8", { fatal: false }).decode(bytes.subarray(4, Math.min(bytes.length, 512)));
        if (txt.startsWith("{")) {
          try {
            const j = JSON.parse(txt);
            meta = {
              encrypt: j.encrypt,
              reqId: j.reqId,
              eventId: j.eventId,
              hasKey: typeof j.key === "string" && j.key.length > 0,
              dataLen: typeof j.data === "string" ? j.data.length : undefined,
            };
          } catch (_) {
            const encM = txt.match(/"encrypt"\s*:\s*(\d+)/);
            const reqM = txt.match(/"reqId"\s*:\s*"([^"]{1,40})"/);
            const keyM = txt.match(/"key"\s*:\s*"[^"]+"/);
            if (encM) meta.encrypt = Number(encM[1]);
            if (reqM) meta.reqId = reqM[1];
            if (keyM) meta.hasKey = true;
          }
        }
      }
      observedWsCmds.add(cmd);
      return { kind: "zalo_bin", ver, cmd, cmdName: ZALO_WS_CMD_NAMES[cmd] || ("CMD_" + cmd), subCmd, size: bytes.length, meta };
    } catch (_) {
      return null;
    }
  }

  // ---- Ghost mode helpers ----------------------------------------------------
  // Endpoints observed in official Zalo PC 26.12.20 (renderer axios requests):
  //   seen:   /api/message/seen, /api/message/seenv2, /api/group/seen,
  //           /api/group/seenv2, /api/e2ee/pc/t/message/seen, /api/e2ee/pc/t/group/seen
  //   typing: /api/message/typing, /api/group/typing
  // Matching is done on the path only (domain/version agnostic, query ignored).
  const GHOST_OK_BODY = '{"error_code":0,"error_message":"","data":null}';
  function ghostUrlDecision(url) {
    const path = String(url || "").split(/[?#]/)[0];
    if (!path) return null;
    if (
      ghostConfig.hideSeen &&
      (/\/api\/(?:message|group)\/seen(?:v\d+)?$/i.test(path) || /\/api\/e2ee\/.*\/seen(?:\/v?\d+)?$/i.test(path))
    ) return "seen";
    if (ghostConfig.hideTyping && /\/api\/(?:message|group)\/typing(?:v\d+)?$/i.test(path)) return "typing";
    return null;
  }
  function ghostFetchResponse(url) {
    try {
      if (typeof Response === "function") {
        return new Response(GHOST_OK_BODY, {
          status: 200,
          statusText: "OK",
          headers: { "content-type": "application/json; charset=utf-8" },
        });
      }
    } catch (_) {}
    return {
      ok: true,
      status: 200,
      statusText: "OK",
      url: String(url || ""),
      redirected: false,
      headers: {
        get(name) { return /content-type/i.test(String(name)) ? "application/json; charset=utf-8" : null; },
      },
      json() { return Promise.resolve(JSON.parse(GHOST_OK_BODY)); },
      text() { return Promise.resolve(GHOST_OK_BODY); },
      arrayBuffer() { return Promise.resolve(new TextEncoder().encode(GHOST_OK_BODY).buffer); },
    };
  }
  function fakeXhrRespond(xhr, decision, url) {
    const set = (name, value) => {
      try { Object.defineProperty(xhr, name, { configurable: true, enumerable: true, get() { return value; } }); } catch (_) {}
    };
    set("readyState", 4);
    set("status", 200);
    set("statusText", "OK");
    set("responseURL", String(url || ""));
    set("responseText", GHOST_OK_BODY);
    set("response", String(xhr.responseType || "").toLowerCase() === "json" ? JSON.parse(GHOST_OK_BODY) : GHOST_OK_BODY);
    try {
      xhr.getAllResponseHeaders = () => "content-type: application/json; charset=utf-8\r\n";
      xhr.getResponseHeader = (name) => (/content-type/i.test(String(name)) ? "application/json; charset=utf-8" : null);
    } catch (_) {}
    const fire = (type) => {
      try {
        if (typeof xhr.dispatchEvent === "function" && typeof Event === "function") xhr.dispatchEvent(new Event(type));
        else if (typeof xhr["on" + type] === "function") xhr["on" + type]({ type, target: xhr });
      } catch (_) {}
    };
    const respond = () => { fire("readystatechange"); fire("load"); fire("loadend"); };
    if (typeof setTimeout === "function") setTimeout(respond, 0);
    else respond();
    emitFlow("ghost", { action: decision, via: "xhr", url: String(url || "").split(/[?#]/)[0] });
  }
  function wsFrameCommand(data) {
    try {
      let bytes = null;
      if (typeof ArrayBuffer !== "undefined" && data instanceof ArrayBuffer) bytes = new Uint8Array(data);
      else if (data && ArrayBuffer.isView && ArrayBuffer.isView(data)) bytes = new Uint8Array(data.buffer, data.byteOffset, data.byteLength);
      if (!bytes || bytes.length < 4 || bytes[0] !== 1) return null;
      return bytes[1] | (bytes[2] << 8);
    } catch (_) {
      return null;
    }
  }

  function installNetworkFlowObserver() {
    if (window.__zcapNetHooked) return;
    window.__zcapNetHooked = true;

    // Delayed "seen": when hideSeen is on and seenDelaySeconds > 0, the original
    // POST is held back and replayed after the delay. Replay bypasses the ghost
    // wrappers (native open/send/fetch) so Zalo finally reports the read.
    const delayedSeenQueue = [];
    function replayDelayedSeen(item, sync) {
      try {
        item.replay(!!sync);
        emitFlow("ghost", { action: "seen-replay", via: item.via, url: String(item.url || "").split(/[?#]/)[0] });
      } catch (_) {}
    }
    function queueDelayedSeen(item) {
      const seconds = Number(ghostConfig.seenDelaySeconds);
      if (!(seconds > 0)) return;
      const ms = Math.min(3600, seconds) * 1000;
      delayedSeenQueue.push(item);
      if (delayedSeenQueue.length > 200) delayedSeenQueue.shift();
      setTimeout(function () {
        const index = delayedSeenQueue.indexOf(item);
        if (index >= 0) delayedSeenQueue.splice(index, 1);
        replayDelayedSeen(item, false);
      }, ms);
    }
    window.__zcapFlushDelayedSeen = function () {
      const pending = delayedSeenQueue.splice(0);
      for (let i = 0; i < pending.length; i++) replayDelayedSeen(pending[i], false);
      return pending.length;
    };
    try {
      window.addEventListener("beforeunload", function () {
        const pending = delayedSeenQueue.splice(0);
        for (let i = 0; i < pending.length; i++) replayDelayedSeen(pending[i], true);
      });
    } catch (_) {}

    try {
      const OrigWS = window.WebSocket;
      if (typeof OrigWS === "function") {
        const emitWsFrame = (stage, url, raw) => {
          const cleanUrl = String(url || "").split("?")[0];
          if (typeof Blob !== "undefined" && raw instanceof Blob && typeof raw.arrayBuffer === "function") {
            raw.arrayBuffer().then((buf) => {
              const parsed = parseZaloWsFrame(buf);
              if (parsed) emitFlow(stage, Object.assign({ url: cleanUrl }, parsed));
            }).catch(() => {});
            return;
          }
          const parsed = parseZaloWsFrame(raw);
          if (parsed) emitFlow(stage, Object.assign({ url: cleanUrl }, parsed));
        };

        const origSend = OrigWS.prototype.send;
        OrigWS.prototype.send = function (data) {
          try {
            // Ghost "online": drop the client's PING_ACTIVE (cmd 4) heartbeat so the
            // server does not treat this client as actively present.
            if (ghostConfig.hideOnline && wsFrameCommand(data) === 4) {
              emitFlow("ghost", { action: "online", via: "ws", cmd: 4, url: String(this.url || "").split("?")[0] });
              return;
            }
            emitWsFrame("ws_send", this.url, data);
          } catch (_) {}
          return origSend.apply(this, arguments);
        };

        const WrappedWS = function (url, protocols) {
          const ws = protocols !== undefined ? new OrigWS(url, protocols) : new OrigWS(url);
          try {
            ws.addEventListener("message", (ev) => {
              try {
                emitWsFrame("ws_recv", ws.url, ev && ev.data);
              } catch (_) {}
            });
          } catch (_) {}
          return ws;
        };
        WrappedWS.prototype = OrigWS.prototype;
        try {
          Object.setPrototypeOf(WrappedWS, OrigWS);
        } catch (_) {}
        for (const c of ["CONNECTING", "OPEN", "CLOSING", "CLOSED"]) {
          if (OrigWS[c] !== undefined) WrappedWS[c] = OrigWS[c];
        }
        window.WebSocket = WrappedWS;
      }
    } catch (_) {}

    try {
      if (typeof window.fetch === "function") {
        const origFetch = window.fetch;
        window.fetch = function (input, init) {
          const t0 = Date.now();
          const rawUrl = typeof input === "string" ? input : (input && input.url) || "";
          const method = (init && init.method) || (input && input.method) || "GET";
          try {
            const decision = String(method).toUpperCase() === "POST" ? ghostUrlDecision(rawUrl) : null;
            if (decision) {
              emitFlow("ghost", { action: decision, via: "fetch", url: rawUrl.split(/[?#]/)[0] });
              if (decision === "seen" && Number(ghostConfig.seenDelaySeconds) > 0) {
                const target = typeof input === "string" ? input : rawUrl;
                const replayInit = init && typeof init === "object" ? Object.assign({}, init) : undefined;
                queueDelayedSeen({ via: "fetch", url: rawUrl, replay: function () { return origFetch(target, replayInit); } });
              }
              return Promise.resolve(ghostFetchResponse(rawUrl));
            }
          } catch (_) {}
          const p = origFetch.apply(this, arguments);
          try {
            const cleanUrl = rawUrl.split("?")[0];
            if (/zalo|zing/i.test(cleanUrl)) {
              Promise.resolve(p).then(
                (res) => {
                  emitFlow("http", { method, url: cleanUrl, status: res && res.status, durationMs: Date.now() - t0 });
                },
                (err) => {
                  emitFlow("http", {
                    method,
                    url: cleanUrl,
                    status: 0,
                    error: String((err && err.message) || err),
                    durationMs: Date.now() - t0,
                  });
                }
              );
            }
          } catch (_) {}
          return p;
        };
      }
    } catch (_) {}

    try {
      if (typeof window.XMLHttpRequest === "function") {
        const OrigXHR = window.XMLHttpRequest;
        const origOpen = OrigXHR.prototype.open;
        const origSendXhr = OrigXHR.prototype.send;
        window.XMLHttpRequest.prototype.open = function (method, url) {
          try {
            this.__zcapMethod = String(method || "GET").toUpperCase();
            this.__zcapUrl = String(url || "").split("?")[0];
            this.__zcapRawUrl = String(url || "");
            this.__zcapGhostDecision = null;
          } catch (_) {}
          return origOpen.apply(this, arguments);
        };
        window.XMLHttpRequest.prototype.send = function () {
          try {
            const rawUrl = this.__zcapRawUrl || this.__zcapUrl || "";
            const method = this.__zcapMethod || "GET";
            const decision = method === "POST" ? ghostUrlDecision(rawUrl) : null;
            if (decision) {
              this.__zcapGhostDecision = decision;
              if (decision === "seen" && Number(ghostConfig.seenDelaySeconds) > 0) {
                const ghostMethod = method, ghostUrl = rawUrl, ghostBody = arguments.length ? arguments[0] : null;
                queueDelayedSeen({ via: "xhr", url: rawUrl, replay: function (sync) {
                  const replayXhr = new OrigXHR();
                  origOpen.call(replayXhr, ghostMethod, ghostUrl);
                  try { replayXhr.setRequestHeader("Content-Type", "application/x-www-form-urlencoded"); } catch (_) {}
                  origSendXhr.call(replayXhr, ghostBody, sync ? false : true);
                } });
              }
              fakeXhrRespond(this, decision, rawUrl);
              return undefined;
            }
            const cleanUrl = this.__zcapUrl || "";
            if (/zalo|zing/i.test(cleanUrl)) {
              const t0 = Date.now();
              this.addEventListener("loadend", () => {
                try {
                  emitFlow("http", { method, url: cleanUrl, status: this.status || 0, durationMs: Date.now() - t0, via: "xhr" });
                } catch (_) {}
              }, { once: true });
            }
          } catch (_) {}
          return origSendXhr.apply(this, arguments);
        };
      }
    } catch (_) {}
  }

  function installDispatchObserver(store) {
    if (!store || typeof store.dispatch !== "function" || store.__zcapDispatchWrapped) return;
    store.__zcapDispatchWrapped = true;
    const origDispatch = store.dispatch;
    let lastActionAt = 0;
    const NOISY = /MOUSE|HOVER|SCROLL|TOOLTIP|FOCUS|BLUR|RESIZE|TYPING_TICK|HEARTBEAT/i;
    store.dispatch = function (action) {
      try {
        if (action && typeof action === "object" && typeof action.type === "string") {
          const t = action.type;
          if (!observedActions.has(t)) {
            observedActions.add(t);
            send("action-type", t);
          }
          const now = Date.now();
          const important = /MSG|MESSAGE|UNDO|RECALL|DELETE|CONV|CHAT|SYNC|SOCKET|PUSH|ITEM|LIST/i.test(t);
          if ((important || now - lastActionAt > 400) && !NOISY.test(t)) {
            lastActionAt = now;
            const payload = action.payload || action.data || action;
            emitFlow("redux_action", {
              actionType: t,
              convId:
                payload && (payload.conversationId || payload.convId || payload.threadId)
                  ? String(payload.conversationId || payload.convId || payload.threadId)
                  : undefined,
              msgId: payload && idOf(payload) ? idOf(payload) : undefined,
            });
          }
        }
      } catch (_) {}
      return origDispatch.apply(this, arguments);
    };
  }

  function emitDiagnostics() {
    send("diagnostics", {
      hookVersion: HOOK_VERSION,
      discoveredPath: discoveredPath || "pending",
      learnedUndoTypes: [...learnedUndoTypes],
      wsCmds: [...observedWsCmds].sort((a, b) => a - b),
      actionTypeCount: observedActions.size,
      trackedMessages: prev.size,
      originalsCount: originals.size,
      ghost: Object.assign({}, ghostConfig),
      ua: typeof navigator !== "undefined" ? navigator.userAgent : "",
    });
  }

  let enhTimer = null;
  function scheduleEnhance() {
    if (!enhTimer) {
      enhTimer = setTimeout(() => {
        enhTimer = null;
        try { collectRenderedMedia(); } catch (e) {}
        try { enhance(); } catch (e) {}
        try { scanSidebar(); } catch (e) {}
      }, 120);
    }
  }

  function startOverlay() {
    scheduleEnhance();
    const mo = new MutationObserver(() => scheduleEnhance());
    if (document.body) mo.observe(document.body, { childList: true, subtree: true });
    const tEnh = setInterval(() => {
      scheduleEnhance();
      // Safety net for future Zalo versions that mutate the store without a
      // dispatch: re-scan periodically even if subscribe never fires.
      try { const s = window.__zcapMsgStore; if (s) scan(s); } catch (e) {}
    }, 2500);
    const tDiag = setInterval(emitDiagnostics, 15000);
    return () => {
      try {
        mo.disconnect();
      } catch (_) {}
      clearInterval(tEnh);
      clearInterval(tDiag);
    };
  }

  window.__zcapDebug = {
    extractMessageCollections,
    parseZaloWsFrame,
    learnedUndoTypes,
    idOf,
    msgIdOfNode,
    msgIdsOfNode,
    contentOf,
    isEmpty,
    scan,
    enhance,
    scanSidebar,
    ghostConfig,
    ghostUrlDecision,
    wsFrameCommand,
  };

  let tries = 0;
  function install() {
    installNetworkFlowObserver();
    const store = findMsgStore();
    if (!store) {
      if (tries++ < 600) {
        setTimeout(install, 1000);
        return "waiting";
      }
      send("hook-status", "msg-store-not-found");
      emitDiagnostics();
      return "not-found";
    }
    if (store.__zcapMsgHooked && store.__zcapVersion === HOOK_VERSION) return "already";
    if (typeof window.__zcapCleanup === "function") {
      try {
        window.__zcapCleanup();
      } catch (_) {}
    }
    store.__zcapMsgHooked = true;
    store.__zcapVersion = HOOK_VERSION;
    window.__zcapMsgStore = store;
    send("hook-status", "msg-store-found");

    installDispatchObserver(store);

    // Harvest uid -> display-name pairs from the store (friends, group members,
    // profile caches) so events that only carry a uid (e.g. group join/leave)
    // resolve a real name everywhere nameOf() is used, including past records.
    // Read-only, bounded BFS, throttled; conservative matching avoids false names.
    let __lastNameHarvest = 0;
    function harvestNames(s) {
      const now = Date.now();
      if (now - __lastNameHarvest < 20000) return;
      __lastNameHarvest = now;
      const NAME_KEYS = ["dName", "displayName", "zaloName", "zName", "fullName", "name"];
      const CONV_NAME_KEYS = ["groupName", "convName", "displayName", "zaloName", "zName", "title", "name"];
      const UID = /^\d{6,}$/;
      const CONV_ID = /^(?:g)?\d{6,}$/i;
      const out = [], seen = new Set();
      const convMap = new Map();
      const convNameOf = (v, id) => {
        if (!v || typeof v !== "object") return "";
        for (const k of CONV_NAME_KEYS) {
          const s2 = v[k];
          if (typeof s2 === "string") {
            const t = s2.trim();
            if (t && t !== "undefined" && t.length <= 256 && !UID.test(t) && t !== id && t !== "g" + id && "g" + t !== id) return t;
          }
        }
        return "";
      };
      const noteConv = (id, v, keyHint) => {
        if (!v || typeof v !== "object" || Array.isArray(v)) return;
        // Never treat message records as conversations.
        if (v.msgId != null || v.cliMsgId != null || v.globalMsgId != null) return;
        const keyId = keyHint != null && CONV_ID.test(String(keyHint)) ? String(keyHint) : null;
        const explicit = v.groupId ?? v.groupID ?? v.conversationId ?? v.convId ?? v.threadId ?? null;
        let cid = keyId || (explicit != null && CONV_ID.test(String(explicit)) ? String(explicit) : null);
        const isGroup = typeof v.isGroup === "boolean" ? v.isGroup : (v.groupId != null || v.groupID != null || v.groupName != null ? true : undefined);
        if (!cid && isGroup === false) cid = uidOfVal(v);
        if (!cid) return;
        const name = convNameOf(v, cid);
        if (!name && isGroup === undefined) return;
        const prev = convMap.get(cid) || { conversationId: cid };
        if (name) prev.convName = name;
        if (isGroup !== undefined) prev.isGroup = isGroup;
        convMap.set(cid, prev);
      };
      const nameOfVal = (v) => {
        if (!v || typeof v !== "object") return null;
        for (const k of NAME_KEYS) { const s2 = v[k]; if (typeof s2 === "string") { const t = s2.trim(); if (t && !UID.test(t) && t !== "undefined" && t.length <= 256) return t; } }
        return null;
      };
      const uidOfVal = (v) => {
        if (!v || typeof v !== "object") return null;
        for (const k of ["userId", "uid", "id", "globalId"]) { const x = v[k]; if ((typeof x === "string" || typeof x === "number") && UID.test(String(x))) return String(x); }
        return null;
      };
      let state;
      try { state = s.getState(); } catch { return; }
      const queue = [{ node: state, depth: 0 }];
      let visited = 0;
      while (queue.length && visited < 20000 && out.length < 8000) {
        const { node, depth } = queue.shift();
        if (!node || typeof node !== "object" || depth > 8) continue;
        visited++;
        let count = 0;
        const entries = (node instanceof Map || Object.prototype.toString.call(node) === "[object Map]") ? node.entries() : Object.entries(node);
        for (const [k, v] of entries) {
          if (count++ > 2000) break;
          if (!v || typeof v !== "object") continue;
          if (UID.test(String(k))) { const nm = nameOfVal(v); if (nm && !seen.has(String(k))) { seen.add(String(k)); out.push([String(k), nm]); } }
          const uid = uidOfVal(v), nm2 = nameOfVal(v);
          if (uid && nm2 && !seen.has(uid)) { seen.add(uid); out.push([uid, nm2]); }
          if (convMap.size < 1000) noteConv(k, v, k);
          if (depth < 8) {
            if (Array.isArray(v)) { for (let i = 0; i < Math.min(v.length, 3000); i++) { const e = v[i]; if (e && typeof e === "object") queue.push({ node: e, depth: depth + 1 }); } }
            else queue.push({ node: v, depth: depth + 1 });
          }
        }
      }
      for (let i = 0; i < out.length; i += 1000) send("names", out.slice(i, i + 1000));
      // Conversation/group names come from the same read-only store harvest so
      // archive cards, filters and activity rows show names instead of long IDs.
      for (const c of convMap.values()) send("conversation", c);
    }

    const run = () => {
      try {
        scan(store);
        harvestNames(store);
      } catch (e) {
        send("error", "scan:" + (e && e.message));
      }
    };
    const unsubscribe = store.subscribe(run);
    scan(store);
    try { harvestNames(store); } catch (_) {}
    const stopOverlay = startOverlay();
    window.__zcapCleanup = () => {
      if (enhTimer) {
        clearTimeout(enhTimer);
        enhTimer = null;
      }
      if (typeof unsubscribe === "function") {
        try {
          unsubscribe();
        } catch (_) {}
      }
      if (typeof stopOverlay === "function") stopOverlay();
    };
    emitDiagnostics();
    send("hook-status", "installed-v3-overlay");
    return "installed";
  }

  return install();
})();
