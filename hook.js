/*
 * hook.js (v3 — Version-Agnostic & Flow-Aware)
 * Injected into Zalo's renderer main world via CDP.
 *
 * Designed to survive Zalo PC updates without hardcoded store paths, CSS class
 * names, or a single MSG_UNDO enum:
 *  1. Structural Store Discovery: tries fast-path `state.conversations.alls`,
 *     then falls back to bounded BFS across all React/Redux stores to locate
 *     any collection holding message-like records.
 *  2. Universal Field Extractors: resolves msgId, content, sender, timestamp,
 *     msgType, displayName, and media URLs across schema variations.
 *  3. Behavioral Recall Detection + Enum Auto-Learning:
 *     - DIFF_RECALL: content disappears or turns into a recall placeholder.
 *     - TYPE_FLIP_RECALL: msgType mutates while content empties/degrades
 *       (auto-learns the new undo msgType value).
 *     - DELETED_RECALL: a previously seen message vanishes from the interior
 *       of a conversation list while older & newer neighbors remain.
 *     - SIDEBAR_RECALL: sidebar preview flips from real text to placeholder.
 *  4. CSS-Agnostic DOM Overlay & Sidebar Scanner: falls back to text/Fiber
 *     heuristics if Zalo renames `.undo-message` or `.conv-item`.
 *  5. Read-Only Runtime Flow Tracer: observes Redux dispatches, WebSocket
 *     frames (decoding Zalo's 4-byte binary header [ver, cmd, subCmd]), and
 *     fetch/XHR API endpoints without altering Zalo behavior.
 *
 * Scope: the signed-in user's own account on this machine. Data stays local.
 */
(function () {
  const BINDING = "__zcap";
  if (typeof window[BINDING] !== "function") return "no-binding";

  const HOOK_VERSION = 7;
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
    /thu h[ồo]i|đã được thu hồi|tin nhắn đã thu|tin nhắn đã bị xóa|message (was |has been )?(recalled|unsent|deleted)|unsent a message/i;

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
    for (const k of ["serverTime", "sendDttm", "ts", "timestamp", "localDttm", "createdAt"]) {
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
    const st = typeof m.status === "string" ? m.status.toLowerCase() : "";
    if (st === "recalled" || st === "undo" || st === "unsent" || st === "deleted") return true;
    const act = typeof m.action === "string" ? m.action.toLowerCase() : "";
    if (act === "undo" || act === "recall" || act === "unsend") return true;
    return false;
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

  const MEDIA_URL_KEYS = ["oriUrl", "normalUrl", "hdUrl", "thumbUrl", "href", "url", "src", "downloadUrl"];

  function isEmpty(c) {
    if (c == null) return true;
    if (typeof c === "string") return c.trim() === "" || PLACEHOLDER.test(c);
    if (typeof c === "object") {
      for (const k of MEDIA_URL_KEYS) {
        if (typeof c[k] === "string" && /^https?:/i.test(c[k])) return false;
      }
      const s = c.title || c.text || c.caption || c.description || "";
      return !s || PLACEHOLDER.test(String(s));
    }
    return false;
  }

  function mediaUrls(m) {
    if (!m || typeof m !== "object") return undefined;
    const u = {};
    const sources = [contentOf(m), m];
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

  function pack(m, convId) {
    const c = contentOf(m);
    const media = mediaUrls(m);
    return {
      msgId: idOf(m),
      cliMsgId: m.cliMsgId != null ? String(m.cliMsgId) : undefined,
      fromUid: fromUidOf(m),
      toUid: toUidOf(m),
      conversationId: String(convId),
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
    // Redux Toolkit createEntityAdapter: { ids: [...], entities: { ... } }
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

  // Extracts [{ convId, messages, path }] from ANY Redux state tree.
  // Fast-path: state.conversations.alls[convId].messages[]
  // Fallback: bounded BFS finding arrays, Maps, or Redux Toolkit entity maps of message-like items.
  let discoveredPath = null;
  function extractMessageCollections(st) {
    if (!st || typeof st !== "object") return [];

    // 1. Fast-path: classic Zalo PC structure (only short-circuit if actual message arrays were found)
    const alls = st.conversations && st.conversations.alls;
    if (alls && typeof alls === "object") {
      const fast = [];
      for (const convId in alls) {
        const conv = alls[convId];
        if (conv && Array.isArray(conv.messages)) {
          fast.push({ convId: String(convId), messages: conv.messages, path: "conversations.alls" });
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
          results.push({ convId: String(cid), messages: node, path: path || "root" });
          if (!discoveredPath) discoveredPath = path || "root";
        }
        continue;
      }

      // Redux Toolkit entity adapter { ids, entities }
      const entityArr = extractEntityArray(node);
      if (entityArr) {
        const cid = convHint || path || "default";
        results.push({ convId: String(cid), messages: entityArr, path: path || "root" });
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
            results.push({ convId: String(k), messages: v, path: p });
            if (!discoveredPath) discoveredPath = p;
          } else {
            queue.push({ node: v, path: path ? path + ".*" : "*", convHint: String(k), depth: depth + 1 });
          }
        }
        continue;
      }

      // Check direct known message-array properties on a conversation object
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
          results.push({ convId: cid, messages: arr, path: p });
          if (!discoveredPath) discoveredPath = p;
          matchedChildArr = true;
          break;
        }
      }
      if (matchedChildArr) continue;

      // Normalized message dictionary { [msgId]: msgObj }
      if (depth >= 1 && looksLikeMessageDict(node)) {
        const arr = Object.values(node).filter(isMessageLike);
        if (arr.length > 0) {
          const cid = convHint || path || "default";
          results.push({ convId: String(cid), messages: arr, path: path || "root" });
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
    // Also check well-known window globals in case a future version exposes the store there
    for (const gk of ["__REDUX_STORE__", "__store__", "store", "zaloStore"]) {
      try {
        if (isStoreLike(window[gk])) stores.add(window[gk]);
      } catch (_) {}
    }
    return [...stores];
  }

  function findMsgStore() {
    const stores = findAllStores();
    // Pass 1: fast-path
    for (const s of stores) {
      try {
        const st = s.getState();
        if (st && st.conversations && st.conversations.alls) {
          discoveredPath = "conversations.alls";
          return s;
        }
      } catch (e) {}
    }
    // Pass 2: structural discovery across any store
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
  const prev = new Map(); // msgId -> { c, empty, t, convId }
  const convSig = new Map(); // convId -> signature
  const convPrevIds = new Map(); // convId -> ordered array of msgIds from last scan
  const learnedUndoTypes = new Set([20]); // seeded with known Zalo undo type; auto-expands on runtime observation

  const originals = (window.__zcapOriginals = window.__zcapOriginals || new Map());
  function rememberOriginal(m) {
    const id = idOf(m);
    if (!id) return;
    const c = contentOf(m);
    if (isEmpty(c)) return;
    if (!originals.has(id)) {
      originals.set(id, {
        content: typeof c === "string" ? c : asStr(c),
        dName: displayNameOf(m),
        msgType: msgTypeOf(m),
        fromUid: fromUidOf(m),
      });
    }
  }

  window.__zcapSeed = function (obj) {
    try {
      let n = 0;
      for (const id in obj) {
        if (!originals.has(id) && obj[id] && obj[id].content) {
          originals.set(id, obj[id]);
          n++;
        }
      }
      if (n) scheduleEnhance();
      return originals.size;
    } catch (e) {
      return -1;
    }
  };

  function emitFlow(stage, detail) {
    send("flow", Object.assign({ stage }, detail));
  }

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
      const { convId, messages: msgs, path: colPath } = collections[ci];
      if (!Array.isArray(msgs)) continue;
      const colKey = (colPath || "") + "::" + convId;

      // Fast O(n) signature covering all loaded messages (includes content length & boundary chars so edits aren't skipped)
      let contentSig = msgs.length + "|";
      for (let i = 0; i < msgs.length; i++) {
        const m = msgs[i];
        if (!m) continue;
        const id = idOf(m);
        if (!id) continue;
        const mt = msgTypeOf(m);
        const c = contentOf(m);
        const cStr = typeof c === "string" ? c : asStr(c);
        const emp = isEmpty(c) || isExplicitUndo(m) || (mt != null && learnedUndoTypes.has(mt)) ? 0 : 1;
        const cFp = cStr.length ? cStr.length + "." + cStr.charCodeAt(0) + "." + cStr.charCodeAt(cStr.length - 1) : "0";
        contentSig += id + ":" + (mt == null ? "" : mt) + "=" + emp + "#" + cFp + ";";
      }
      if (convSig.get(colKey) === contentSig) continue;
      convSig.set(colKey, contentSig);

      const currentIds = [];
      const currentIdSet = new Set();

      for (let i = 0; i < msgs.length; i++) {
        const m = msgs[i];
        const id = idOf(m);
        if (!id) continue;
        currentIds.push(id);
        currentIdSet.add(id);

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
          if (!empty) {
            send("msg", pack(m, convId));
            emitFlow("state_msg", { convId, msgId: id, msgType: mt, fromUid: fromUidOf(m) });
          }
        } else if (!p.empty && empty) {
          // Content disappeared or became undo/placeholder in place
          let recallKind = "DIFF_RECALL";
          if (mt != null && mt !== p.t) {
            recallKind = "TYPE_FLIP_RECALL";
            if (!learnedUndoTypes.has(mt)) {
              learnedUndoTypes.add(mt);
              send("hook-status", "learned-undo-msgType:" + mt);
              emitDiagnostics();
            }
          }
          send("recall", {
            type: recallKind,
            msgIds: [id],
            conversationId: convId,
            newMsgType: mt,
            prevMsgType: p.t,
          });
          emitFlow("state_recall", { convId, msgId: id, recallType: recallKind, prevMsgType: p.t, newMsgType: mt });
          prev.set(id, { c: cStr, empty: true, t: mt, convId });
          scheduleEnhance();
        } else if (!p.empty && mt != null && mt !== p.t && (cStr.length === 0 || cStr === "{}" || PLACEHOLDER.test(cStr))) {
          // Edge case: msgType changed + content collapsed to empty JSON object
          learnedUndoTypes.add(mt);
          send("recall", {
            type: "TYPE_FLIP_RECALL",
            msgIds: [id],
            conversationId: convId,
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

      // Interior-deletion detector (delete-for-everyone / hard unsend):
      // Only fires if BOTH an earlier AND a later neighbor from the previous
      // snapshot are still present in currentIdSet (prevents pagination false positives).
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
              conversationId: convId,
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

  // ---- CSS-agnostic in-Zalo overlay -----------------------------------------
  function msgIdOfNode(el) {
    const fk = fiberKey(el);
    let f = fk ? el[fk] : null;
    let d = 0;
    while (f && d < 45) {
      const ps = f.memoizedProps;
      if (ps && typeof ps === "object") {
        if (ps.data && idOf(ps.data)) return idOf(ps.data);
        if (ps.message && idOf(ps.message)) return idOf(ps.message);
        if (idOf(ps)) return idOf(ps);
        for (const k in ps) {
          const v = ps[k];
          if (v && typeof v === "object" && idOf(v) && (msgTypeOf(v) !== undefined || contentOf(v) !== undefined)) {
            return idOf(v);
          }
        }
      }
      f = f.return;
      d++;
    }
    return null;
  }

  function injectStyle() {
    if (document.getElementById("zcap-style")) return;
    const st = document.createElement("style");
    st.id = "zcap-style";
    st.textContent =
      ".zcap-restored{display:inline-block;margin-top:4px;padding:3px 8px;border-radius:8px;" +
      "background:rgba(45,212,191,.16);border:1px solid rgba(45,212,191,.5);color:#0b7a6e;" +
      "font-style:normal;font-size:13px;line-height:1.4;white-space:pre-wrap;word-break:break-word;max-width:420px}" +
      ".zcap-restored b{font-style:normal;opacity:.7;margin-right:4px}" +
      ".zcap-none{color:#b45309;background:rgba(245,158,11,.12);border-color:rgba(245,158,11,.4)}";
    (document.head || document.documentElement).appendChild(st);
  }

  function findUndoElements() {
    const found = new Set();
    // Fast-path: classic Zalo class
    const classic = document.querySelectorAll("span.undo-message:not([data-zcap])");
    classic.forEach((el) => found.add(el));
    // Version-agnostic fallback: leaf text elements matching recall placeholder
    const candidates = document.querySelectorAll("span:not([data-zcap]), p:not([data-zcap]), div:not([data-zcap])");
    for (let i = 0; i < candidates.length; i++) {
      const el = candidates[i];
      if (found.has(el)) continue;
      if (el.classList && el.classList.contains("zcap-restored")) continue;
      if (el.children && el.children.length > 0) continue; // leaf elements only
      const txt = (el.textContent || "").trim();
      if (txt.length < 5 || txt.length > 120) continue;
      if (!PLACEHOLDER.test(txt)) continue;
      // Skip sidebar preview items (handled by scanSidebar)
      if (el.closest && el.closest(".conv-item")) continue;
      found.add(el);
    }
    return [...found];
  }

  function enhance() {
    injectStyle();
    const els = findUndoElements();
    els.forEach((s) => {
      if (s.getAttribute("data-zcap")) return;
      const id = msgIdOfNode(s);
      if (!id) return; // fiber not ready or not a message bubble
      s.setAttribute("data-zcap", "1");
      const o = originals.get(id);
      const box = document.createElement("span");
      if (o && o.content) {
        box.className = "zcap-restored";
        box.appendChild(document.createTextNode("🔓 " + o.content));
      } else {
        box.className = "zcap-restored zcap-none";
        box.textContent = "🔓 (không có bản gốc — thu hồi trước khi bật công cụ)";
      }
      const host = s.parentElement || s;
      host.appendChild(document.createElement("br"));
      host.appendChild(box);
      emitFlow("dom_overlay", { msgId: id, recovered: !!(o && o.content) });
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
          return String(c.userId ?? c.conversationId ?? c.threadId ?? c.id);
        }
        for (const k of ["conversationId", "convId", "userId", "threadId", "chatId", "id"]) {
          if (ps[k] != null && /^[-A-Za-z0-9_]+$/.test(String(ps[k])) && String(ps[k]).length > 5) {
            return String(ps[k]);
          }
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
    // Version-agnostic fallback if .conv-item is renamed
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
      // Generic fallback if both selectors miss: use leaf text nodes
      if (!preview) {
        const leaves = [...row.querySelectorAll("span, div")].filter(
          (el) => (!el.children || el.children.length === 0) && (el.textContent || "").trim().length > 0
        );
        if (leaves.length >= 2) {
          if (!name) name = (leaves[0].textContent || "").trim();
          preview = (leaves[leaves.length - 1].textContent || "").trim();
        }
      }
      if (!preview) return;
      const isPlaceholder = PLACEHOLDER.test(preview);
      if (isPlaceholder) {
        const prior = sidebarPrev.get(cid);
        if (prior && !PLACEHOLDER.test(prior)) {
          const key = cid + "\u0000" + prior;
          if (!sidebarReported.has(key)) {
            sidebarReported.add(key);
            send("recall", { type: "SIDEBAR_RECALL", conversationId: cid, convName: name, originalText: prior });
            emitFlow("sidebar_recall", { convId: cid, convName: name });
          }
        }
      } else {
        sidebarPrev.set(cid, preview);
      }
    });
  }

  // ---- read-only runtime flow tracer (WS + HTTP + Redux actions) ------------
  const observedWsCmds = new Set();
  const observedActions = new Set();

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
      const cmd = bytes[1] | (bytes[2] << 8); // uint16 LE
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
            // Partial JSON (frame > 512B): extract encrypt/reqId safely via regex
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
      return { kind: "zalo_bin", ver, cmd, subCmd, size: bytes.length, meta };
    } catch (_) {
      return null;
    }
  }

  function installNetworkFlowObserver() {
    if (window.__zcapNetHooked) return;
    window.__zcapNetHooked = true;

    // 1. WebSocket read-only observer (never alters frames)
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
        try { Object.setPrototypeOf(WrappedWS, OrigWS); } catch (_) {}
        for (const c of ["CONNECTING", "OPEN", "CLOSING", "CLOSED"]) {
          if (OrigWS[c] !== undefined) WrappedWS[c] = OrigWS[c];
        }
        window.WebSocket = WrappedWS;
      }
    } catch (_) {}

    // 2. Fetch read-only observer (records endpoint + status + duration, strips encrypted params)
    try {
      if (typeof window.fetch === "function") {
        const origFetch = window.fetch;
        window.fetch = function (input, init) {
          const t0 = Date.now();
          const rawUrl = typeof input === "string" ? input : (input && input.url) || "";
          const method = (init && init.method) || (input && input.method) || "GET";
          const p = origFetch.apply(this, arguments);
          try {
            const cleanUrl = rawUrl.split("?")[0];
            if (/zalo|zing/i.test(cleanUrl)) {
              Promise.resolve(p).then(
                (res) => {
                  emitFlow("http", { method, url: cleanUrl, status: res && res.status, durationMs: Date.now() - t0 });
                },
                (err) => {
                  emitFlow("http", { method, url: cleanUrl, status: 0, error: String((err && err.message) || err), durationMs: Date.now() - t0 });
                }
              );
            }
          } catch (_) {}
          return p;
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
              convId: payload && (payload.conversationId || payload.convId || payload.threadId) ? String(payload.conversationId || payload.convId || payload.threadId) : undefined,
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
      ua: typeof navigator !== "undefined" ? navigator.userAgent : "",
    });
  }

  let enhTimer = null;
  function scheduleEnhance() {
    if (!enhTimer) {
      enhTimer = setTimeout(() => {
        enhTimer = null;
        try {
          enhance();
          scanSidebar();
        } catch (e) {}
      }, 120);
    }
  }

  function startOverlay() {
    scheduleEnhance();
    const mo = new MutationObserver(() => scheduleEnhance());
    if (document.body) mo.observe(document.body, { childList: true, subtree: true });
    const tEnh = setInterval(scheduleEnhance, 2500);
    const tDiag = setInterval(emitDiagnostics, 15000);
    return () => {
      try { mo.disconnect(); } catch (_) {}
      clearInterval(tEnh);
      clearInterval(tDiag);
    };
  }

  // Expose internal helpers on window.__zcapDebug for diagnostics & automated tests
  window.__zcapDebug = {
    extractMessageCollections,
    parseZaloWsFrame,
    learnedUndoTypes,
    idOf,
    contentOf,
    isEmpty,
    scan,
    enhance,
    scanSidebar,
  };

  let tries = 0;
  function install() {
    installNetworkFlowObserver();
    const store = findMsgStore();
    if (!store) {
      if (tries++ < 90) {
        setTimeout(install, 1000);
        return "waiting";
      }
      send("hook-status", "msg-store-not-found");
      emitDiagnostics();
      return "not-found";
    }
    if (store.__zcapMsgHooked && store.__zcapVersion === HOOK_VERSION) return "already";
    // Clean up any prior hook version's subscriptions/observers before upgrading
    if (typeof window.__zcapCleanup === "function") {
      try { window.__zcapCleanup(); } catch (_) {}
    }
    store.__zcapMsgHooked = true;
    store.__zcapVersion = HOOK_VERSION;
    window.__zcapMsgStore = store;
    send("hook-status", "msg-store-found:" + (discoveredPath || "structural"));

    installDispatchObserver(store);

    let timer = null;
    const run = () => {
      timer = null;
      try {
        scan(store);
      } catch (e) {
        send("error", "scan:" + (e && e.message));
      }
    };
    const unsubscribe = store.subscribe(() => {
      if (!timer) timer = setTimeout(run, 200);
    });
    scan(store);
    const stopOverlay = startOverlay();
    window.__zcapCleanup = () => {
      if (timer) { clearTimeout(timer); timer = null; }
      if (enhTimer) { clearTimeout(enhTimer); enhTimer = null; }
      if (typeof unsubscribe === "function") { try { unsubscribe(); } catch (_) {} }
      if (typeof stopOverlay === "function") stopOverlay();
    };
    emitDiagnostics();
    send("hook-status", "installed-v7-version-agnostic-flow");
    return "installed";
  }

  return install();
})();
