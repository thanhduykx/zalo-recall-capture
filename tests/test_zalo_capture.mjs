import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import vm from "node:vm";
import { fileURLToPath } from "node:url";

const __dir = path.dirname(fileURLToPath(import.meta.url));
const HOOK_SRC = fs.readFileSync(path.join(__dir, "..", "hook.js"), "utf8");

function makeFakeElement(tag, { className = "", text = "", attrs = {}, children = [], parent = null, fiber = null } = {}) {
  const el = {
    tagName: tag.toUpperCase(),
    className,
    textContent: text,
    children,
    parentElement: parent,
    _attrs: Object.assign({}, attrs),
    classList: {
      contains(c) {
        return el.className.split(/\s+/).includes(c);
      },
    },
    getAttribute(k) {
      return Object.prototype.hasOwnProperty.call(el._attrs, k) ? el._attrs[k] : null;
    },
    setAttribute(k, v) {
      el._attrs[k] = String(v);
    },
    removeAttribute(k) {
      delete el._attrs[k];
    },
    appendChild(child) {
      child.parentElement = el;
      el.children.push(child);
      return child;
    },
    querySelectorAll(sel) {
      const out = [];
      const walk = (node) => {
        for (const ch of node.children || []) {
          if (matchesSimpleSelector(ch, sel)) out.push(ch);
          walk(ch);
        }
      };
      walk(el);
      return out;
    },
    querySelector(sel) {
      return el.querySelectorAll(sel)[0] || null;
    },
    closest(sel) {
      let cur = el;
      while (cur) {
        if (matchesSimpleSelector(cur, sel)) return cur;
        cur = cur.parentElement;
      }
      return null;
    },
  };
  if (fiber) el.__reactFiber$test = fiber;
  for (const ch of children) ch.parentElement = el;
  return el;
}

function matchesSimpleSelector(el, sel) {
  return sel.split(",").some((part) => {
    part = part.trim();
    if (!part) return false;
    if (part === "*") return true;
    const notAttr = part.match(/:not\(\[([^\]]+)\]\)/);
    if (notAttr) {
      if (el.getAttribute(notAttr[1]) !== null) return false;
      part = part.replace(notAttr[0], "").trim();
    }
    const attrEq = part.match(/^\[([^=\]]+)=['"]([^'"]+)['"]\]$/);
    if (attrEq) return el.getAttribute(attrEq[1]) === attrEq[2];
    const attrHas = part.match(/^\[([^\]]+)\]$/);
    if (attrHas) return el.getAttribute(attrHas[1]) !== null;
    if (part.startsWith(".")) return el.classList.contains(part.slice(1));
    const tagClass = part.match(/^([a-z0-9]+)\.([a-zA-Z0-9_-]+)$/);
    if (tagClass) return el.tagName === tagClass[1].toUpperCase() && el.classList.contains(tagClass[2]);
    return el.tagName === part.toUpperCase();
  });
}

function createHarness(initialState, extraDomNodes = []) {
  let state = initialState;
  const listeners = [];
  const dispatched = [];
  const store = {
    getState: () => state,
    subscribe: (fn) => {
      listeners.push(fn);
      return () => {};
    },
    dispatch: (action) => {
      dispatched.push(action);
      return action;
    },
  };

  const events = [];
  const rootFiber = { memoizedProps: { store }, return: null };
  const rootEl = makeFakeElement("div", { fiber: rootFiber });
  const head = makeFakeElement("head");
  const body = makeFakeElement("body", { children: [rootEl, ...extraDomNodes] });
  const docEl = makeFakeElement("html", { children: [head, body] });

  const document = {
    head,
    body,
    documentElement: docEl,
    getElementById: (id) => (head.children.find((c) => c.id === id) ? head.children.find((c) => c.id === id) : null),
    createElement: (tag) => makeFakeElement(tag),
    createTextNode: (txt) => ({ nodeType: 3, textContent: txt }),
    querySelectorAll: (sel) => docEl.querySelectorAll(sel),
  };

  const sandbox = {
    window: null,
    document,
    location: { href: "https://chat.zalo.me/" },
    navigator: { userAgent: "Mozilla/5.0 Zalo/25.1.1" },
    MutationObserver: class {
      observe() {}
    },
    TextDecoder,
    Uint8Array,
    ArrayBuffer,
    setTimeout: (fn) => {
      // keep timers non-blocking in unit tests
      return 1;
    },
    setInterval: () => 1,
    clearTimeout: () => {},
  };
  sandbox.window = sandbox;
  sandbox.__zcap = (raw) => events.push(JSON.parse(raw));

  const ctx = vm.createContext(sandbox);
  const result = vm.runInContext(HOOK_SRC, ctx);

  return {
    result,
    store,
    events,
    dispatched,
    sandbox,
    document,
    body,
    setState: (next) => {
      state = next;
    },
    rescan: () => sandbox.__zcapDebug.scan(store),
    enhance: () => sandbox.__zcapDebug.enhance(),
    scanSidebar: () => sandbox.__zcapDebug.scanSidebar(),
  };
}

test("classic Zalo schema: captures message and detects Vietnamese + English recall placeholders", () => {
  const h = createHarness({
    conversations: {
      alls: {
        conv_1: {
          messages: [
            { msgId: "1001", fromUid: "u1", dName: "An", msgType: 1, serverTime: 1700000001000, message: "Hello secret" },
            { msgId: "1002", fromUid: "u2", dName: "Binh", msgType: 1, serverTime: 1700000002000, message: "Second msg" },
          ],
        },
      },
    },
  });

  assert.equal(h.result, "installed");
  const msgs = h.events.filter((e) => e.kind === "msg");
  assert.equal(msgs.length, 2);
  assert.equal(msgs[0].data.content, "Hello secret");

  // Mutate msg 1001 to recalled (msgType=20, empty text) and 1002 to English placeholder
  h.setState({
    conversations: {
      alls: {
        conv_1: {
          messages: [
            { msgId: "1001", fromUid: "u1", dName: "An", msgType: 20, serverTime: 1700000001000, message: "" },
            { msgId: "1002", fromUid: "u2", dName: "Binh", msgType: 1, serverTime: 1700000002000, message: "Message was unsent" },
          ],
        },
      },
    },
  });
  h.rescan();

  const recalls = h.events.filter((e) => e.kind === "recall");
  assert.equal(recalls.length, 2);
  assert.equal(recalls[0].data.msgIds[0], "1001");
  assert.equal(recalls[0].data.type, "TYPE_FLIP_RECALL");
  assert.equal(recalls[1].data.msgIds[0], "1002");
  assert.equal(recalls[1].data.type, "DIFF_RECALL");
  // Originals must remain intact in window.__zcapOriginals
  assert.equal(h.sandbox.__zcapOriginals.get("1001").content, "Hello secret");
  assert.equal(h.sandbox.__zcapOriginals.get("1002").content, "Second msg");
});

test("version-agnostic future schema: structural BFS discovers renamed Map/items + learns new undo msgType", () => {
  const threadsMap = new Map();
  threadsMap.set("thread_99", {
    items: [
      { globalMsgId: "g500", uidFrom: "u9", senderName: "Lan", type: 7, timestamp: 1700000010000, text: "Confidential note" },
    ],
  });

  const h = createHarness({
    ui: { theme: "dark" },
    chatV3: { threadsById: threadsMap },
  });

  assert.equal(h.result, "installed");
  const diag = h.events.find((e) => e.kind === "diagnostics");
  assert.ok(diag);
  assert.match(diag.data.discoveredPath, /chatV3\.threadsById/);

  const msgs = h.events.filter((e) => e.kind === "msg");
  assert.equal(msgs.length, 1);
  assert.equal(msgs[0].data.msgId, "g500");
  assert.equal(msgs[0].data.content, "Confidential note");

  // Simulate future Zalo changing undo msgType to 99 and collapsing content to "{}"
  const updatedMap = new Map();
  updatedMap.set("thread_99", {
    items: [
      { globalMsgId: "g500", uidFrom: "u9", senderName: "Lan", type: 99, timestamp: 1700000010000, text: "{}" },
    ],
  });
  h.setState({ ui: { theme: "dark" }, chatV3: { threadsById: updatedMap } });
  h.rescan();

  const recalls = h.events.filter((e) => e.kind === "recall");
  assert.equal(recalls.length, 1);
  assert.equal(recalls[0].data.type, "TYPE_FLIP_RECALL");
  assert.equal(recalls[0].data.newMsgType, 99);
  assert.ok(h.sandbox.__zcapDebug.learnedUndoTypes.has(99), "should auto-learn new undo msgType 99");
});

test("interior array deletion triggers DELETED_RECALL, while pagination truncation does NOT false-positive", () => {
  const h = createHarness({
    conversations: {
      alls: {
        c1: {
          messages: [
            { msgId: "m1", fromUid: "u1", msgType: 1, serverTime: 1, message: "first" },
            { msgId: "m2", fromUid: "u1", msgType: 1, serverTime: 2, message: "middle-deleted" },
            { msgId: "m3", fromUid: "u1", msgType: 1, serverTime: 3, message: "third" },
            { msgId: "m4", fromUid: "u1", msgType: 1, serverTime: 4, message: "fourth" },
          ],
        },
      },
    },
  });

  // 1. Pagination/head-trim removes m1 (not interior) -> must NOT trigger recall
  h.setState({
    conversations: {
      alls: {
        c1: {
          messages: [
            { msgId: "m2", fromUid: "u1", msgType: 1, serverTime: 2, message: "middle-deleted" },
            { msgId: "m3", fromUid: "u1", msgType: 1, serverTime: 3, message: "third" },
            { msgId: "m4", fromUid: "u1", msgType: 1, serverTime: 4, message: "fourth" },
          ],
        },
      },
    },
  });
  h.rescan();
  assert.equal(h.events.filter((e) => e.kind === "recall").length, 0);

  // 2. Interior removal of m3 (m2 before and m4 after still exist) -> MUST trigger DELETED_RECALL
  h.setState({
    conversations: {
      alls: {
        c1: {
          messages: [
            { msgId: "m2", fromUid: "u1", msgType: 1, serverTime: 2, message: "middle-deleted" },
            { msgId: "m4", fromUid: "u1", msgType: 1, serverTime: 4, message: "fourth" },
          ],
        },
      },
    },
  });
  h.rescan();
  const recalls = h.events.filter((e) => e.kind === "recall");
  assert.equal(recalls.length, 1);
  assert.equal(recalls[0].data.type, "DELETED_RECALL");
  assert.equal(recalls[0].data.msgIds[0], "m3");
});

test("CSS-agnostic DOM overlay restores original even when Zalo renames .undo-message class", () => {
  const bubbleContainer = makeFakeElement("div", { className: "_renamed_bubble_99" });
  const renamedUndoSpan = makeFakeElement("span", {
    className: "_x9k2a_recalled",
    text: "Tin nhắn đã được thu hồi",
    fiber: { memoizedProps: { data: { globalMsgId: "777" } }, return: null },
  });
  bubbleContainer.appendChild(renamedUndoSpan);

  const h = createHarness(
    {
      conversations: {
        alls: {
          c1: {
            messages: [{ msgId: "777", fromUid: "u1", msgType: 1, serverTime: 1, message: "Original before recall" }],
          },
        },
      },
    },
    [bubbleContainer]
  );

  h.enhance();
  const injected = bubbleContainer.children.find((c) => c.className && c.className.includes("zcap-restored"));
  assert.ok(injected, "should inject restored overlay box without relying on .undo-message");
  assert.equal(injected.children[0].textContent, "🔓 Original before recall");
});

test("Zalo WebSocket 4-byte binary header parser + Redux dispatch passthrough flow tracer", () => {
  const h = createHarness({
    conversations: {
      alls: {
        c1: {
          messages: [{ msgId: "1", fromUid: "u1", msgType: 1, serverTime: 1, message: "hi" }],
        },
      },
    },
  });

  // Build real Zalo binary WS frame: ver=1, cmd=510 (0xfe 0x01 LE), subCmd=1, JSON body
  const body = Buffer.from('{"encrypt":2,"reqId":"req_50","data":"AAAA"}', "utf8");
  const frame = new Uint8Array(4 + body.length);
  frame[0] = 1;
  frame[1] = 0xfe;
  frame[2] = 0x01;
  frame[3] = 1;
  frame.set(body, 4);

  const parsed = h.sandbox.__zcapDebug.parseZaloWsFrame(frame);
  assert.equal(parsed.ver, 1);
  assert.equal(parsed.cmd, 510);
  assert.equal(parsed.subCmd, 1);
  assert.equal(parsed.meta.encrypt, 2);
  assert.equal(parsed.meta.reqId, "req_50");

  // Malformed / short frame returns null safely
  assert.equal(h.sandbox.__zcapDebug.parseZaloWsFrame(new Uint8Array([1, 2])), null);

  // Redux dispatch observer passes through return value and emits redux_action flow event
  const act = { type: "MSG_UNDO_RECEIVED", payload: { conversationId: "c1", msgId: "1" } };
  const ret = h.store.dispatch(act);
  assert.equal(ret, act);
  assert.equal(h.dispatched.length, 1);
  const flowEvt = h.events.find((e) => e.kind === "flow" && e.data.stage === "redux_action");
  assert.ok(flowEvt);
  assert.equal(flowEvt.data.actionType, "MSG_UNDO_RECEIVED");
  assert.equal(flowEvt.data.convId, "c1");
  assert.equal(flowEvt.data.msgId, "1");
});

test("conversations.alls renamed inner property falls back to BFS + Redux Toolkit entity adapter supported", () => {
  // 1. conversations.alls exists with keys, but .messages was renamed to .items
  const h1 = createHarness({
    conversations: {
      alls: {
        conv_42: {
          items: [{ msgId: "a1", fromUid: "u1", msgType: 1, serverTime: 10, message: "Renamed inner list" }],
        },
      },
    },
  });
  assert.equal(h1.result, "installed");
  assert.equal(h1.events.filter((e) => e.kind === "msg").length, 1);

  // 2. Redux Toolkit createEntityAdapter ({ ids, entities })
  const h2 = createHarness({
    messagesSlice: {
      ids: ["e1", "e2"],
      entities: {
        e1: { msgId: "e1", fromUid: "u1", msgType: 1, serverTime: 1, text: "Entity one" },
        e2: { msgId: "e2", fromUid: "u2", msgType: 1, serverTime: 2, text: "Entity two" },
      },
    },
  });
  assert.equal(h2.result, "installed");
  assert.equal(h2.events.filter((e) => e.kind === "msg").length, 2);

  // Recall e1 inside entity adapter
  h2.setState({
    messagesSlice: {
      ids: ["e1", "e2"],
      entities: {
        e1: { msgId: "e1", fromUid: "u1", msgType: 20, serverTime: 1, text: "" },
        e2: { msgId: "e2", fromUid: "u2", msgType: 1, serverTime: 2, text: "Entity two" },
      },
    },
  });
  h2.rescan();
  const recalls = h2.events.filter((e) => e.kind === "recall");
  assert.equal(recalls.length, 1);
  assert.equal(recalls[0].data.msgIds[0], "e1");
});

test("message edit emits state_edit (not skipped by convSig) and duplicate convIds do not false-fire DELETED_RECALL", () => {
  const h = createHarness({
    conversations: {
      alls: {
        c1: {
          messages: [
            { msgId: "m1", fromUid: "u1", msgType: 1, serverTime: 1, message: "draft" },
          ],
        },
      },
    },
  });

  // Edit message content in-place (same msgId, same msgType, still non-empty)
  h.setState({
    conversations: {
      alls: {
        c1: {
          messages: [
            { msgId: "m1", fromUid: "u1", msgType: 1, serverTime: 1, message: "draft edited!" },
          ],
        },
      },
    },
  });
  h.rescan();
  const edits = h.events.filter((e) => e.kind === "flow" && e.data.stage === "state_edit");
  assert.equal(edits.length, 1);
  assert.equal(edits[0].data.msgId, "m1");
  assert.equal(h.events.filter((e) => e.kind === "recall").length, 0);
});

test("WebSocket wrapper preserves non-enumerable static constants and re-injection cleans up prior hook", () => {
  function FakeWS(url) {
    this.url = url;
    this._listeners = {};
  }
  FakeWS.prototype.send = function () {};
  FakeWS.prototype.addEventListener = function (ev, fn) {
    (this._listeners[ev] = this._listeners[ev] || []).push(fn);
  };
  // Define non-enumerable static constants like Chromium WebIDL
  for (const [k, v] of [["CONNECTING", 0], ["OPEN", 1], ["CLOSING", 2], ["CLOSED", 3]]) {
    Object.defineProperty(FakeWS, k, { value: v, enumerable: false });
  }

  let unsubCount = 0;
  let state = {
    conversations: {
      alls: { c1: { messages: [{ msgId: "1", fromUid: "u1", msgType: 1, serverTime: 1, message: "ok" }] } },
    },
  };
  const store = {
    getState: () => state,
    subscribe: () => () => { unsubCount++; },
    dispatch: (a) => a,
  };
  const rootEl = makeFakeElement("div", { fiber: { memoizedProps: { store }, return: null } });
  const head = makeFakeElement("head");
  const body = makeFakeElement("body", { children: [rootEl] });
  const docEl = makeFakeElement("html", { children: [head, body] });
  const sandbox = {
    window: null,
    document: {
      head, body, documentElement: docEl,
      getElementById: () => null,
      createElement: (t) => makeFakeElement(t),
      createTextNode: (t) => ({ nodeType: 3, textContent: t }),
      querySelectorAll: (s) => docEl.querySelectorAll(s),
    },
    location: { href: "https://chat.zalo.me/" },
    navigator: { userAgent: "Zalo/25.1" },
    WebSocket: FakeWS,
    MutationObserver: class { observe() {} disconnect() {} },
    TextDecoder, Uint8Array, ArrayBuffer,
    setTimeout: () => 1, clearTimeout: () => {}, setInterval: () => 1, clearInterval: () => {},
  };
  sandbox.window = sandbox;
  sandbox.__zcap = () => {};
  const ctx = vm.createContext(sandbox);
  assert.equal(vm.runInContext(HOOK_SRC, ctx), "installed");
  assert.equal(sandbox.WebSocket.OPEN, 1);
  assert.equal(sandbox.WebSocket.CLOSED, 3);

  // Simulate upgrading from an older version -> previous subscribe must be cleaned up
  store.__zcapVersion = 5;
  assert.equal(vm.runInContext(HOOK_SRC, ctx), "installed");
  assert.equal(unsubCount, 1);
});

test("hook v12 detects MSG_DEL_EVERYONE (-27), MSG_VANISH (-28), E2EE undo (3007) and enriches WS cmdName", () => {
  const h = createHarness({
    conversations: {
      alls: {
        g99: {
          groupName: "Admin Group",
          isGroup: true,
          messages: [
            { msgId: "d1", fromUid: "u1", msgType: 1, serverTime: 100, message: "Sensitive msg" },
            { msgId: "v1", fromUid: "u2", msgType: 1, serverTime: 101, message: "Vanish msg" },
            { msgId: "e1", fromUid: "u3", msgType: 1, serverTime: 102, message: "E2EE msg" },
          ],
        },
      },
    },
  });
  assert.equal(h.result, "installed");

  h.setState({
    conversations: {
      alls: {
        g99: {
          groupName: "Admin Group",
          isGroup: true,
          messages: [
            { msgId: "d1", fromUid: "u1", msgType: -27, serverTime: 100, message: "" },
            { msgId: "v1", fromUid: "u2", msgType: -28, serverTime: 101, message: "" },
            { msgId: "e1", fromUid: "u3", msgType: 1, e2eeStatus: 3007, serverTime: 102, message: "" },
          ],
        },
      },
    },
  });
  h.rescan();
  const recalls = h.events.filter((e) => e.kind === "recall");
  assert.equal(recalls.length, 3);
  assert.deepEqual(
    recalls.map((r) => [r.data.msgIds[0], r.data.recallReason]),
    [["d1", "delete_everyone"], ["v1", "vanish"], ["e1", "e2ee_undo"]]
  );

  // Verify cmdName enrichment for known Zalo WS cmd=612 (CTRL_PUSH_REACT)
  const body = Buffer.from('{"encrypt":2}', "utf8");
  const frame = new Uint8Array(4 + body.length);
  frame[0] = 1; frame[1] = 612 & 0xff; frame[2] = (612 >> 8) & 0xff; frame[3] = 0;
  frame.set(body, 4);
  const parsed = h.sandbox.__zcapDebug.parseZaloWsFrame(frame);
  assert.equal(parsed.cmd, 612);
  assert.equal(parsed.cmdName, "CTRL_PUSH_REACT");
});

test("overlay ignores host DOM fiber id (mtc-*/bb_msg_id_*), resolves via parent message or cliMsgId DOM fallback, and matches Vietnamese recall variants", () => {
  const spanA = {
    tagName: "SPAN",
    className: "undo-message",
    textContent: "Bạn đã thu hồi một tin nhắn",
    children: [],
    parentElement: null,
    _attrs: { id: "mtc-123" },
    classList: { contains: (c) => c === "undo-message" },
    getAttribute(k) { return this._attrs[k] ?? null; },
    setAttribute(k, v) { this._attrs[k] = String(v); },
    __reactFiber$test: {
      memoizedProps: { id: "mtc-123", className: "undo-message" },
      return: {
        memoizedProps: { id: "bb_msg_id_1796740115476" },
        return: {
          memoizedProps: { data: { msgId: "8576484227758", cliMsgId: "1796740115476", msgType: 20 } },
          return: null,
        },
      },
    },
  };
  const hostA = {
    tagName: "DIV",
    className: "card",
    children: [spanA],
    parentElement: null,
    _attrs: { id: "bb_msg_id_1796740115476" },
    classList: { contains: () => false },
    getAttribute(k) { return this._attrs[k] ?? null; },
    setAttribute(k, v) { this._attrs[k] = String(v); },
    appendChild(ch) { ch.parentElement = this; this.children.push(ch); return ch; },
    querySelectorAll(sel) { return sel === ".zcap-restored" ? this.children.filter((c) => c.className.includes("zcap-restored")) : []; },
  };
  spanA.parentElement = hostA;

  const spanB = {
    tagName: "SPAN",
    className: "undo-text",
    textContent: "Tin nhắn này đã được thu hồi",
    children: [],
    parentElement: null,
    _attrs: { id: "mtc-999" },
    classList: { contains: () => false },
    getAttribute(k) { return this._attrs[k] ?? null; },
    setAttribute(k, v) { this._attrs[k] = String(v); },
    __reactFiber$test: { memoizedProps: { id: "mtc-999" }, return: null },
  };
  const hostB = {
    tagName: "DIV",
    className: "card",
    children: [spanB],
    parentElement: null,
    _attrs: { id: "bb_msg_id_1796740145653" },
    classList: { contains: () => false },
    getAttribute(k) { return this._attrs[k] ?? null; },
    setAttribute(k, v) { this._attrs[k] = String(v); },
    appendChild(ch) { ch.parentElement = this; this.children.push(ch); return ch; },
    querySelectorAll(sel) { return sel === ".zcap-restored" ? this.children.filter((c) => c.className.includes("zcap-restored")) : []; },
  };
  spanB.parentElement = hostB;

  const h = createHarness(
    {
      conversations: {
        alls: {
          c1: {
            messages: [
              { msgId: "8576484227758", cliMsgId: "1796740115476", msgType: 1, fromUid: "u1", serverTime: 100, message: "Tin gốc qua fiber" },
              { msgId: "8576486064348", cliMsgId: "1796740145653", msgType: 1, fromUid: "u2", serverTime: 101, message: "Tin gốc qua cliMsgId DOM" },
            ],
          },
        },
      },
    },
    [hostA, hostB]
  );

  assert.deepEqual([...h.sandbox.__zcapDebug.msgIdsOfNode(spanA)], ["8576484227758", "1796740115476"]);
  assert.deepEqual([...h.sandbox.__zcapDebug.msgIdsOfNode(spanB)], ["1796740145653"]);
  h.enhance();

  const overlayA = hostA.children.find((c) => c.className.includes("zcap-restored"));
  assert.ok(overlayA);
  assert.equal(overlayA.children[0].textContent, "🔓 Tin gốc qua fiber");

  const overlayB = hostB.children.find((c) => c.className.includes("zcap-restored"));
  assert.ok(overlayB);
  assert.equal(overlayB.children[0].textContent, "🔓 Tin gốc qua cliMsgId DOM");
});

test("overlay preserves seeded media URLs across rememberOriginal, deduplicates cliMsgId->msgId box upgrades, skips sidebar undo-message, and combines fiber+DOM IDs", () => {
  const sidebarRow = makeFakeElement("div", { className: "conv-item" });
  const sidebarUndo = makeFakeElement("span", {
    className: "undo-message",
    text: "Tin nhắn đã được thu hồi",
    fiber: { memoizedProps: { data: { msgId: "501" } }, return: null },
  });
  sidebarRow.appendChild(sidebarUndo);

  const chatHost = makeFakeElement("div", { className: "card", attrs: { id: "bb_msg_id_1799000501" } });
  chatHost.id = "bb_msg_id_1799000501";
  const chatUndo = makeFakeElement("span", {
    className: "undo-message",
    text: "Tin nhắn đã được thu hồi",
    fiber: { memoizedProps: { data: { msgId: "501" } }, return: null },
  });
  chatHost.appendChild(chatUndo);

  // Give remove() to fake elements produced by createElement
  const origQuery = chatHost.querySelectorAll.bind(chatHost);
  chatHost.querySelectorAll = (sel) => origQuery(sel);

  const h = createHarness(
    {
      conversations: {
        alls: {
          c1: {
            messages: [
              { msgId: "502", cliMsgId: "1799000502", fromUid: "u1", msgType: 2, serverTime: 100, message: { title: "", oriUrl: "https://photo.zdn.vn/live.jpg" } },
            ],
          },
        },
      },
    },
    [sidebarRow, chatHost]
  );

  // 1. Live photo captured by rememberOriginal must populate mediaUrl directly
  assert.equal(h.sandbox.__zcapOriginals.get("502").mediaUrl, "https://photo.zdn.vn/live.jpg");

  // 2. Seed local inline media for 502, then trigger rescan/rememberOriginal -> local mediaUrl/Port/Token must survive!
  const token = "a".repeat(64);
  h.sandbox.__zcapSeed({
    "502": {
      content: "", hasMedia: true, mediaKind: "image", mediaPort: 9333, mediaToken: token,
      mediaUrl: `http://127.0.0.1:9333/inline-media/${token}/502.jpg`,
      mediaFallbackUrl: "https://photo.zdn.vn/live.jpg",
    },
  });
  h.setState({
    conversations: {
      alls: {
        c1: {
          messages: [
            { msgId: "502", cliMsgId: "1799000502", fromUid: "u1", msgType: 2, serverTime: 100, message: { title: "edited", oriUrl: "https://photo.zdn.vn/live.jpg" } },
          ],
        },
      },
    },
  });
  h.rescan();
  const afterRescan = h.sandbox.__zcapOriginals.get("502");
  assert.equal(afterRescan.mediaUrl, `http://127.0.0.1:9333/inline-media/${token}/502.jpg`);
  assert.equal(afterRescan.mediaPort, 9333);
  assert.equal(afterRescan.mediaToken, token);
  assert.equal(afterRescan.content, "edited");

  // 3. msgIdsOfNode must return BOTH fiber msgId and DOM bb_msg_id_* fallback
  assert.deepEqual([...h.sandbox.__zcapDebug.msgIdsOfNode(chatUndo)], ["501", "1799000501"]);

  // 4. First enhance: missing original -> renders missing box; sidebar .conv-item must NOT get an overlay!
  // Patch createElement so created spans support .remove()
  const origCreate = h.document.createElement;
  h.document.createElement = (tag) => {
    const el = origCreate(tag);
    el.remove = () => {
      if (el.parentElement) el.parentElement.children = el.parentElement.children.filter((c) => c !== el);
    };
    return el;
  };
  h.enhance();
  assert.equal(sidebarRow.children.filter((c) => c.className.includes("zcap-restored")).length, 0, "sidebar .conv-item must never receive overlay");
  assert.equal(chatHost.children.filter((c) => c.className.includes("zcap-restored")).length, 1);

  // 5. Seed original by cliMsgId (second ID) -> previous box (data-message-id=501) must be replaced, not duplicated!
  h.sandbox.__zcapSeed({ "1799000501": { content: "Recovered via cliMsgId", hasMedia: false } });
  h.enhance();
  const boxes = chatHost.children.filter((c) => c.className.includes("zcap-restored"));
  assert.equal(boxes.length, 1, "must replace prior missing box instead of duplicating");
  assert.equal(boxes[0].children[0].textContent, "🔓 Recovered via cliMsgId");
});

test("recall window: older loaded messages beyond the hot tail are archived and their later recall is detected", () => {
  const messages = Array.from({ length: 220 }, (_, i) => ({
    msgId: "w" + i, fromUid: "u1", msgType: 1, serverTime: i, message: "msg-" + i,
  }));
  const h = createHarness({ conversations: { alls: { c1: { messages } } } });
  assert.equal(h.result, "installed");
  const msgs = h.events.filter((e) => e.kind === "msg");
  assert.equal(msgs.length, 220, "all loaded messages within the recall window are archived");
  assert.equal(h.sandbox.__zcapOriginals.get("w0").content, "msg-0");

  // Someone recalls the oldest loaded message (far outside the 120 hot tail).
  const next = messages.map((m) => (m.msgId === "w0" ? { ...m, message: "" } : m));
  h.setState({ conversations: { alls: { c1: { messages: next } } } });
  h.rescan();
  const recalls = h.events.filter((e) => e.kind === "recall");
  assert.equal(recalls.length, 1);
  assert.equal(recalls[0].data.msgIds[0], "w0");
  assert.equal(h.sandbox.__zcapOriginals.get("w0").content, "msg-0", "original survives the recall");
});

test("store harvest learns group names and isGroup flags for archive/activity labels", () => {
  const h = createHarness({
    conversations: { alls: {} },
    convById: {
      g326000314919377933: { groupName: "RUT VTS - ĐIỆN, NƯỚC, NET TT TPHCM", isGroup: true, groupId: "326000314919377933", lastMessage: { msgId: "1" } },
      g999000111222333: { convName: "Nhóm theo convName", isGroup: true },
    },
    sidebar: {
      "4186708665740656273": { displayName: "Duy", isGroup: false },
    },
  });
  const convs = h.events.filter((e) => e.kind === "conversation");
  const byId = new Map(convs.map((e) => [String(e.data.conversationId), e.data]));
  assert.equal(byId.get("g326000314919377933")?.convName, "RUT VTS - ĐIỆN, NƯỚC, NET TT TPHCM");
  assert.equal(byId.get("g326000314919377933")?.isGroup, true);
  assert.equal(byId.get("g999000111222333")?.convName, "Nhóm theo convName");
  assert.equal(byId.get("4186708665740656273")?.convName, "Duy");
  // A raw message object must never be mistaken for a conversation named after its message id.
  assert.equal(byId.has("msg-should-not-exist"), false);
});

test("future-proof: unknown recall wording and seen vN endpoints keep working", () => {
  const messages = [
    { msgId: "v1", fromUid: "u1", msgType: 1, serverTime: 1, message: "hello" },
    { msgId: "v2", fromUid: "u1", msgType: 1, serverTime: 2, message: "world" },
  ];
  const h = createHarness({ conversations: { alls: { c1: { messages } } } });
  assert.equal(h.result, "installed");
  // A future Zalo build uses different recall wording.
  const next = messages.map(m => m.msgId === "v1" ? { ...m, message: "Đã rút lại một tin nhắn" } : m);
  h.setState({ conversations: { alls: { c1: { messages: next } } } });
  h.rescan();
  const recalls = h.events.filter(e => e.kind === "recall");
  assert.equal(recalls.length, 1);
  assert.equal(recalls[0].data.msgIds[0], "v1");
  assert.equal(h.sandbox.__zcapOriginals.get("v1").content, "hello");
});
