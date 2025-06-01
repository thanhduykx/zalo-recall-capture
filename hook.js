/*
 * hook.js (v2) — injected into Zalo's renderer main world via CDP.
 *
 * Zalo keeps messages in a Redux store at:  state.conversations.alls[convId].messages[]
 * (field `message` = text, `msgType` 1 = text, `fromUid` "0" = you). Incoming messages,
 * edits and recalls all mutate that store, which then emits generic ITEM/LIST_CHANGED.
 *
 * Strategy: find that store, subscribe, and on each change scan the loaded
 * messages. Keep a per-msgId snapshot. A message whose content goes from non-empty to
 * empty / "[Tin nhắn đã thu hồi]" (object stays in place) == a RECALL ("thu hồi") or
 * delete-for-everyone. We already captured the original, so it is preserved.
 *
 * Sends records to the Node agent via the CDP binding window.__zcap(json).
 * Scope: the signed-in user's own account on this machine. It only READS store state
 * (plus store.subscribe); it never dispatches or alters Zalo behaviour.
 */
(function () {
  const BINDING = "__zcap";
  if (typeof window[BINDING] !== "function") return "no-binding";

  const send = (kind, data) => {
    try { window[BINDING](JSON.stringify({ kind, data, at: Date.now(), href: location.href })); }
    catch (e) { try { window[BINDING](JSON.stringify({ kind: "error", data: String(e && e.message || e), at: Date.now() })); } catch (_) {} }
  };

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
      if (/thumb|rawUrl|normalUrl|hdUrl|avatar|photoUrl|base64|buffer/i.test(k)) { out[k] = "[skipped]"; continue; }
      try { out[k] = trim(o[k], d + 1); } catch (e) { out[k] = "[err]"; }
    }
    return out;
  }

  const PLACEHOLDER = /^\s*[\[(]?(?:tin nhắn (?:đã (?:được )?)?|đã (?:được )?)?thu h[ồo]i[\])\s.]*$/i;
  function contentOf(m) {
    const c = m.message !== undefined ? m.message : (m.content !== undefined ? m.content : m.body);
    return c;
  }
  function asStr(c) { return typeof c === "string" ? c : (c == null ? "" : (() => { try { return JSON.stringify(c); } catch { return ""; } })()); }
  function isEmpty(c) {
    if (c == null) return true;
    if (typeof c === "string") return c.trim() === "" || PLACEHOLDER.test(c);
    if (typeof c === "object") {
      // media (image/file/link) carries a URL even when title is empty -> not empty
      for (const k of ["oriUrl", "normalUrl", "hdUrl", "thumbUrl", "thumb", "stickerUrl", "href", "url", "fileUrl", "downloadUrl"]) if (typeof c[k] === "string" && /^https?:/i.test(c[k])) return false;
      if (c.id != null && c.catId != null) return false;
      const s = c.title || c.text || c.caption || c.description || "";
      return (!s) || PLACEHOLDER.test(String(s));
    }
    return false;
  }

  // Extract media/file URLs so recalled media can be re-downloaded & kept.
  function mediaUrls(m) {
    const msg = m && contentOf(m);
    if (!msg || typeof msg !== "object") return undefined;
    const u = {};
    let params = {}; try {params = typeof msg.params === 'string' ? JSON.parse(msg.params) : msg.params || {};} catch {}
    for (const k of ['oriUrl','hdUrl','normalUrl','fileUrl','downloadUrl','url']) if(typeof params[k] === 'string' && /^https?:/i.test(params[k])) u[k] = params[k];
    const rendered = renderedMedia.get(String(m.msgId));
    if (rendered) u.url = rendered;
    for (const key of ['normal','thumbnail']) if (msg[key] && typeof msg[key].url === 'string' && /^https?:/i.test(msg[key].url)) u[key === 'normal' ? 'normalUrl' : 'thumbUrl'] = msg[key].url;
    for (const k of ["oriUrl", "normalUrl", "hdUrl", "thumbUrl", "thumb", "stickerUrl", "href", "url", "fileUrl", "downloadUrl"]) {
      if (typeof msg[k] === "string" && /^https?:/i.test(msg[k])) u[k] = msg[k];
    }
    return Object.keys(u).length ? u : undefined;
  }
  function pack(m, convId) {
    const c = contentOf(m);
    const media = mediaUrls(m);
    return {
      msgId: String(m.msgId),
      cliMsgId: m.cliMsgId != null ? String(m.cliMsgId) : undefined,
      fromUid: m.fromUid != null ? String(m.fromUid) : undefined,
      toUid: m.toUid != null ? String(m.toUid) : undefined,
      conversationId: String(convId),
      ...conversationInfo.get(String(convId)),
      msgType: m.msgType,
      ts: m.serverTime || m.sendDttm,
      dName: m.dName,
      content: trim(c),
      media,
      full: trim(m),
    };
  }

  // ---- find all Redux stores, then the one holding messages -------------------
  function fiberKey(el) {
    for (const k in el) if (k.startsWith("__reactContainer$") || k.startsWith("__reactFiber$") || k.startsWith("__reactInternalInstance$")) return k;
    return null;
  }
  function findAllStores() {
    const stores = new Set();
    const all = document.querySelectorAll("*");
    for (let i = 0; i < all.length; i++) {
      const k = fiberKey(all[i]);
      if (!k) continue;
      let f = all[i][k]; if (f && f.current) f = f.current;
      let d = 0;
      while (f && d < 60) {
        const cand = [f.memoizedProps && f.memoizedProps.store, f.stateNode && f.stateNode.store];
        for (const s of cand) if (s && typeof s.dispatch === "function" && typeof s.getState === "function" && typeof s.subscribe === "function") stores.add(s);
        f = f.return; d++;
      }
    }
    return [...stores];
  }
  function findMsgStore() {
    for (const s of findAllStores()) {
      try { const st = s.getState(); if (st && st.conversations && st.conversations.alls) return s; } catch (e) {}
    }
    return null;
  }

  // ---- snapshot + diff --------------------------------------------------------
  const prev = new Map();          // msgId -> { c:contentStr, empty:bool, t:msgType }
  const convSig = new Map();       // convId -> signature, to skip unchanged conversations
  let firstPass = true;

  // Originals preserved for the in-Zalo overlay (msgId -> {content, dName}); seeded
  // from disk by the agent and filled live. Never overwritten with empty content.
  const originals = (window.__zcapOriginals = window.__zcapOriginals || new Map());
  function rememberOriginal(m) {
    const id = String(m.msgId), c = contentOf(m);
    if (isEmpty(c) || m.msgType === 20) return;
    const text = typeof c === 'string' ? c : c.title || c.text || c.caption || '';
    const media = mediaUrls(m);
    const previous = originals.get(id);
    originals.set(id,{content:text || previous?.content || '',hasMedia:!!media || !!previous?.hasMedia,mediaKind:c?.catId != null ? 'sticker' : 'image',dName:m.dName,msgType:m.msgType,fromUid:m.fromUid != null ? String(m.fromUid) : undefined});
  }
  // Agent calls this to merge disk-stored originals into the page.
  window.__zcapSeed = function (obj) {
    try { for (const id in obj) if (obj[id] && (obj[id].content || obj[id].hasMedia)) originals.set(id,obj[id]); scheduleEnhance(); return originals.size; } catch {return -1;}
  };

  const MSG_UNDO = 20; // learned from the bundle/runtime (props.data.msgType === 20 on recalled)

  function scan(store) {
    let st; try { st = store.getState(); } catch (e) { return; }
    const alls = st && st.conversations && st.conversations.alls;
    if (!alls) return;
    for (const convId in alls) {
      const conv = alls[convId];
      if (!conv || !Array.isArray(conv.messages)) continue;
      const metadata = {convName: conv.groupName || conv.displayName || conv.name || '', isGroup: typeof conv.isGroup === 'boolean' ? conv.isGroup : conv.groupId != null || conv.groupName ? true : undefined};
      noteConversation(convId, metadata);
      const msgs = conv.messages;
      const sig = msgs.length + ":" + (msgs.length ? msgs[msgs.length - 1].msgId + ":" + (msgs[msgs.length - 1].msgType) : "0");
      // Note: a recall changes msgType of an existing msg, which changes neither length nor
      // last id — so we cannot skip purely on sig. We cheaply hash content of last 60 msgs.
      let contentSig = "";
      const from = Math.max(0, msgs.length - 120);
      for (let i = from; i < msgs.length; i++) { const m = msgs[i]; if (m) contentSig += m.msgId + ':' + m.msgType + '=' + asStr(contentOf(m)).slice(0,MAX_STR) + ';'; }
      const fullSig = sig + "|" + contentSig;
      if (convSig.get(convId) === fullSig) continue;
      convSig.set(convId, fullSig);

      for (let i = from; i < msgs.length; i++) {
        const m = msgs[i];
        if (!m || m.msgId == null) continue;
        const id = String(m.msgId);
        loadedMessages.set(id, { message:m, conversationId:convId });
        if (loadedMessages.size > 4000) loadedMessages.delete(loadedMessages.keys().next().value);
        const c = contentOf(m);
        const empty = isEmpty(c) || m.msgType === MSG_UNDO;
        const cStr = asStr(c);
        if (!empty) rememberOriginal(m);
        const p = prev.get(id);
        if (!p) {
          prev.set(id, { c: cStr, empty, t: m.msgType });
          if (!empty) send("msg", pack(m, convId));
          // History can contain a recall before this run. Preserve the ID so the
          // agent can join a disk-stored or subsequently observed original.
          if (m.msgType === MSG_UNDO) send("recall", { type: "HISTORY_RECALL", msgIds: [id], conversationId: String(convId), sentAt:m.serverTime || m.sendDttm,fromUid:m.fromUid != null ? String(m.fromUid) : undefined,dName:m.dName });
        } else if (!p.empty && empty) {
          // content disappeared in place => recall / delete-for-everyone
          send("recall", { type: "DIFF_RECALL", msgIds: [id], conversationId: String(convId), newMsgType: m.msgType, prevMsgType: p.t });
          prev.set(id, { c: cStr, empty, t: m.msgType });
          scheduleEnhance();
        } else if (p.c !== cStr) {
          prev.set(id, { c: cStr, empty, t: m.msgType });
          if (!empty) send("msg", pack(m, convId)); // edit / content update
        }
      }
    }
    firstPass = false;
  }

  // ---- in-Zalo overlay: show recovered original under the "đã thu hồi" note ----
  function msgIdOfUndoSpan(span) {
    let f = fiberKey(span) ? span[fiberKey(span)] : null;
    let d = 0;
    while (f && d < 40) {
      const ps = f.memoizedProps;
      if (ps) {
        if (ps.data && ps.data.msgId != null) return String(ps.data.msgId);
        if (ps.message && ps.message.msgId != null) return String(ps.message.msgId);
        if (ps.msgId != null) return String(ps.msgId);
        for (const k in ps) { const v = ps[k]; if (v && typeof v === "object" && v.msgId != null && (v.msgType != null || v.message !== undefined)) return String(v.msgId); }
      }
      f = f.return; d++;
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
      ".zcap-restored-media{display:block;max-width:min(260px,100%);max-height:260px;object-fit:contain;margin-top:6px;border-radius:8px}" +
      ".zcap-restored-media.sticker{max-width:180px;max-height:180px;background:transparent}" +
      ".zcap-none{color:#b45309;background:rgba(245,158,11,.12);border-color:rgba(245,158,11,.4)}";
    (document.head || document.documentElement).appendChild(st);
  }
  function enhance() {
    injectStyle();
    const spans = document.querySelectorAll('span.undo-message');
    spans.forEach(s => {
      const id = msgIdOfUndoSpan(s);
      if (!id) return;
      const o = originals.get(String(id));
      const signature = JSON.stringify([id,o?.content || '',!!o?.hasMedia,o?.mediaKind,o?.mediaUrl || '',o?.mediaFallbackUrl || '',o?.mediaPort || 0]);
      if (s.getAttribute('data-zcap') === signature) return;
      s.setAttribute('data-zcap',signature);
      const host = s.parentElement || s;
      for (const old of host.querySelectorAll('.zcap-restored')) if(old.dataset.messageId === String(id)) old.remove();
      const box = document.createElement('span'); box.dataset.messageId=String(id);
      box.className = 'zcap-restored';box.style.display='block';
      if(o?.content) box.appendChild(document.createTextNode('🔓 '+o.content));
      if(o?.hasMedia&&['image','sticker'].includes(o.mediaKind)) {
        const image=document.createElement('img');
        image.className='zcap-restored-media'+(o.mediaKind==='sticker'?' sticker':'');
        image.alt=o.mediaKind==='sticker'?'Sticker đã thu hồi':'Ảnh đã thu hồi';
        image.loading='lazy';image.referrerPolicy='no-referrer';
        const allowedUrl=value=>{
          try{
            const url=new URL(value);
            if(url.username||url.password||url.search||url.hash)return '';
            if(url.protocol==='http:'&&url.hostname==='127.0.0.1'&&url.port===String(o.mediaPort)&&/^[a-f0-9]{64}$/.test(o.mediaToken||'')&&url.pathname.startsWith('/inline-media/'+o.mediaToken+'/')&&/^\/inline-media\/[a-f0-9]{64}\/[\w.-]+$/.test(url.pathname))return url.href;
            if(url.protocol==='https:'&&['zalo.me','zaloapp.com','zadn.vn','zdn.vn','z-cdn.me'].some(domain=>url.hostname===domain||url.hostname.endsWith('.'+domain)))return url.href;
          }catch{}
          return '';
        };
        const local=allowedUrl(o.mediaUrl), fallback=allowedUrl(o.mediaFallbackUrl);
        if(local){
          image.src=local;
          image.onerror=()=>{image.onerror=null;if(fallback)image.src=fallback;else image.replaceWith(document.createTextNode('Không tải được tệp media đã lưu.'));};
          box.appendChild(image);
        }else if(fallback){image.src=fallback;box.appendChild(image);}
        else box.appendChild(document.createTextNode(o.mediaKind==='sticker'?'Sticker đã thu hồi':'Ảnh đã thu hồi'));
      }else if(o?.hasMedia){
        box.appendChild(document.createTextNode(o.mediaKind==='video'?'Video đã ghi nhận trong kho.':'Tệp đã ghi nhận trong kho.'));
      }
      if(o?.content||o?.hasMedia) {
        // Recovered content is rendered in the same recalled-message bubble.
      } else {box.className+=' zcap-none';box.textContent='Chưa tìm thấy bản gốc trong kho.';}
      host.appendChild(box);
    });
  }

  // ---- GLOBAL sidebar recall detection (covers unopened conversations) --------
  // Each .conv-item shows the last-message preview in span.inline and the name in
  // .truncate. We snapshot each conversation's preview; when it flips to the recall
  // placeholder while we held real prior text, we report a recall with that text.
  function convIdOfRow(el) {
    let f = fiberKey(el) ? el[fiberKey(el)] : null, d = 0;
    while (f && d < 50) {
      const ps = f.memoizedProps;
      if (ps) {
        const c = ps.conversation;
        if (c && (c.userId != null || c.conversationId != null)) {
          const cid = String(c.userId != null ? c.userId : c.conversationId);
          noteConversation(cid,{convName:c.groupName || c.displayName || c.name,isGroup:typeof c.isGroup === 'boolean' ? c.isGroup : c.groupId != null || c.groupName ? true : undefined});
          return cid;
        }
        for (const k of ["conversationId", "convId", "userId", "threadId", "id"]) {
          if (ps[k] != null && /^[-A-Za-z0-9]+$/.test(String(ps[k])) && String(ps[k]).length > 5) return String(ps[k]);
        }
        if (ps.data && ps.data.conversationId != null) return String(ps.data.conversationId);
      }
      f = f.return; d++;
    }
    return null;
  }
  function noteConversation(cid, metadata) {
    const previous = conversationInfo.get(String(cid)) || {};
    const merged = {...previous};
    if (typeof metadata.convName === 'string' && metadata.convName.trim()) merged.convName = metadata.convName.slice(0,256);
    if (typeof metadata.isGroup === 'boolean') merged.isGroup = metadata.isGroup;
    if (JSON.stringify(previous) !== JSON.stringify(merged)) {
      conversationInfo.set(String(cid), merged);
      send('conversation', {conversationId:String(cid), ...merged});
    }
  }
  const sidebarPrev = new Map();     // convId -> last real preview text
  const sidebarReported = new Set(); // convId + "\\u0000" + originalText (dedup)
  function scanSidebar() {
    const rows = document.querySelectorAll(".conv-item");
    rows.forEach((row) => {
      const cid = convIdOfRow(row);
      if (!cid) return;
      const prevEl = row.querySelector("span.inline");
      const nameEl = row.querySelector(".truncate");
      const preview = prevEl ? (prevEl.textContent || "").trim() : "";
      const name = nameEl ? (nameEl.textContent || "").trim() : undefined;
      if (name) noteConversation(cid, {convName:name});
      if (!preview) return;
      const isPlaceholder = PLACEHOLDER.test(preview);
      if (isPlaceholder) {
        const prior = sidebarPrev.get(cid);
        if (prior && !PLACEHOLDER.test(prior) && !/^(?:Bạn:\s*)?(?:Hình ảnh|Ảnh|Sticker|Nhãn dán|Video)$/i.test(prior)) {
          const key = cid + "\\u0000" + prior;
          if (!sidebarReported.has(key)) {
            sidebarReported.add(key);
            send("recall", { type: "SIDEBAR_RECALL", conversationId: cid, convName: name, originalText: prior });
          }
        }
      } else {
        sidebarPrev.set(cid, preview);
      }
    });
  }

  let enhTimer = null;
  function collectRenderedMedia() {
    // Sticker messages often contain only id/category. Read the resolved asset
    // from the mounted sticker component, without guessing a CDN URL or API.
    for (const element of Array.from(document.querySelectorAll('[class*="sticker"]')).slice(0, 500)) {
      const key = fiberKey(element);
      let fiber = key && element[key];
      for (let depth=0; fiber && depth<20; depth++, fiber=fiber.return) {
        const sticker = fiber.memoizedProps && fiber.memoizedProps.sticker;
        if (!sticker || sticker.id == null) continue;
        const url = sticker.stickerGifUrl || sticker.stickerWebpUrl || sticker.stickerUrl;
        if (typeof url !== 'string' || !/^https?:\/\//i.test(url)) continue;
        for (const [messageId, loaded] of loadedMessages) {
          const content = contentOf(loaded.message);
          if (!content || content.catId == null || String(content.id) !== String(sticker.id)) continue;
          if (renderedMedia.get(messageId) === url) continue;
          renderedMedia.set(messageId, url);
          rememberOriginal(loaded.message); send('msg',pack(loaded.message,loaded.conversationId));
        }
        break;
      }
    }
    for (const image of Array.from(document.querySelectorAll('img')).slice(0, 1000)) {
      const url = image.currentSrc || image.src;
      if (!/^https?:\/\//i.test(url || '')) continue;
      const id = msgIdOfUndoSpan(image);
      const loaded = id != null && loadedMessages.get(String(id));
      const content = loaded && contentOf(loaded.message);
      if (!loaded || !(loaded.message.msgType === 2 || (content && content.catId != null))) continue;
      if (renderedMedia.get(String(id)) === url) continue;
      renderedMedia.set(String(id),url);
      if (renderedMedia.size > 4000) renderedMedia.delete(renderedMedia.keys().next().value);
      rememberOriginal(loaded.message); send('msg', pack(loaded.message, loaded.conversationId));
    }
  }
  function scheduleEnhance() { if (!enhTimer) enhTimer = setTimeout(() => { enhTimer = null; try { collectRenderedMedia(); enhance(); scanSidebar(); } catch (e) {} }, 120); }
  function startOverlay() {
    scheduleEnhance();
    const mo = new MutationObserver(() => scheduleEnhance());
    mo.observe(document.body, { childList: true, subtree: true });
    // periodic safety sweep (covers virtualized list re-renders)
    setInterval(scheduleEnhance, 2500);
  }

  let tries = 0;
  function install() {
    const store = findMsgStore();
    if (!store) {
      if (tries++ < 90) { setTimeout(install, 1000); return; }
      send("hook-status", "msg-store-not-found");
      return;
    }
    const HOOK_VERSION = 10; // bump when hook.js changes so a re-inject re-scans/re-subscribes
    if (store.__zcapMsgHooked && store.__zcapVersion === HOOK_VERSION) return "already";
    store.__zcapMsgHooked = true;
    store.__zcapVersion = HOOK_VERSION;
    window.__zcapMsgStore = store;
    send("hook-status", "msg-store-found");

    let timer = null;
    const run = () => { timer = null; try { scan(store); } catch (e) { send("error", "scan:" + (e && e.message)); } };
    store.subscribe(run); // Capture the original synchronously before a fast recall replaces it.
    scan(store);        // initial snapshot of already-loaded messages
    startOverlay();     // start showing recovered originals inside Zalo
    send("hook-status", "installed-v3-overlay");
    return "installed";
  }

  return install();
})();
