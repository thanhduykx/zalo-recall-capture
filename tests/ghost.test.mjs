// Copyright (c) Thanh Duy-Steve Author (@thanhduykx) - original contributions.
// Ghost mode: read receipts / typing / activity suppression in hook.js.
import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import vm from "node:vm";
import { fileURLToPath } from "node:url";
import { GHOST_DEFAULTS, normalizeGhostSettings, ghostActive, hasGhostField } from "../ghost.mjs";

const __dir = path.dirname(fileURLToPath(import.meta.url));
const HOOK_SRC = fs.readFileSync(path.join(__dir, "..", "hook.js"), "utf8");
const tick = (ms = 5) => new Promise((resolve) => setTimeout(resolve, ms));
const frame = (...bytes) => new Uint8Array(bytes).buffer;

class FakeXHR extends EventTarget {
  constructor() {
    super();
    this.readyState = 0;
    this.status = 0;
    this.statusText = "";
    this.responseText = "";
    this.response = "";
    this.responseType = "";
    this.responseURL = "";
    this.sent = false;
    FakeXHR.instances.push(this);
  }
  open(method, url) {
    this.method = method;
    this.url = url;
    this.readyState = 1;
  }
  send(body) {
    this.sent = true;
    this.body = body;
  }
  getAllResponseHeaders() {
    return "";
  }
  getResponseHeader() {
    return null;
  }
}
FakeXHR.instances = [];

class FakeWebSocket {
  constructor(url) {
    this.url = url;
    this.sentFrames = [];
  }
  addEventListener() {}
  send(data) {
    this.sentFrames.push(data);
  }
}

function createHarness(initialConfig) {
  FakeXHR.instances = [];
  const events = [];
  const fetchCalls = [];
  const fetchImpl = (input, init) => {
    fetchCalls.push({ url: typeof input === "string" ? input : input && input.url, method: (init && init.method) || "GET" });
    return Promise.resolve(new Response('{"error_code":0,"data":[]}', { status: 200 }));
  };
  const emptyElement = () => ({
    style: {},
    dataset: {},
    classList: { contains: () => false, add() {} },
    setAttribute() {},
    appendChild() {},
    remove() {},
    querySelectorAll: () => [],
    querySelector: () => null,
    closest: () => null,
    children: [],
  });
  const document = {
    head: emptyElement(),
    body: emptyElement(),
    documentElement: emptyElement(),
    getElementById: () => null,
    createElement: () => emptyElement(),
    createTextNode: (text) => ({ nodeType: 3, textContent: text }),
    querySelectorAll: () => [],
  };
  // Fresh subclasses per harness: hook.js wraps the prototype methods, and the
  // same wrapper must not leak between independent test contexts.
  class XHR extends FakeXHR {}
  class WS extends FakeWebSocket {}
  const sandbox = {
    window: null,
    document,
    location: { href: "https://chat.zalo.me/" },
    navigator: { userAgent: "Mozilla/5.0 Zalo/26.12.20" },
    MutationObserver: class { observe() {} },
    TextDecoder,
    TextEncoder,
    Uint8Array,
    ArrayBuffer,
    Event,
    Response,
    XMLHttpRequest: XHR,
    WebSocket: WS,
    fetch: fetchImpl,
    setTimeout,
    setInterval: () => 1,
    clearTimeout,
    clearInterval() {},
  };
  if (initialConfig) sandbox.__zcapConfig = initialConfig;
  sandbox.__REDUX_STORE__ = {
    getState: () => ({ conversations: { alls: {} } }),
    subscribe: () => () => {},
    dispatch: (action) => action,
  };
  sandbox.window = sandbox;
  sandbox.__zcap = (raw) => events.push(JSON.parse(raw));
  const context = vm.createContext(sandbox);
  vm.runInContext(HOOK_SRC, context);
  return {
    sandbox,
    events,
    fetchCalls,
    setConfig: (cfg) => sandbox.__zcapSetConfig(cfg),
    xhr: (method, url, body) => {
      const xhr = new sandbox.XMLHttpRequest();
      xhr.open(method, url);
      xhr.send(body);
      return xhr;
    },
  };
}

test("ghost settings only keep known fields and valid delay seconds", () => {
  const normalized = normalizeGhostSettings({ hideSeen: true, hideTyping: "yes", hideOnline: true, evil: 1, seenDelaySeconds: 12 });
  assert.deepEqual(normalized, { hideSeen: true, hideTyping: false, hideOnline: true, seenDelaySeconds: 12 });
  assert.deepEqual(normalizeGhostSettings(null), { ...GHOST_DEFAULTS });
  assert.equal(normalizeGhostSettings({ seenDelaySeconds: -1 }).seenDelaySeconds, 0);
  assert.equal(normalizeGhostSettings({ seenDelaySeconds: 999999 }).seenDelaySeconds, 0);
  assert.equal(normalizeGhostSettings({ seenDelaySeconds: 1.5 }).seenDelaySeconds, 0);
  assert.equal(normalizeGhostSettings({ seenDelaySeconds: 3600 }).seenDelaySeconds, 3600);
  assert.equal(ghostActive(normalized), true);
  assert.equal(ghostActive({ hideSeen: false, hideTyping: false, hideOnline: false, seenDelaySeconds: 30 }), false);
  assert.equal(hasGhostField({ seenDelaySeconds: 5 }), true);
  assert.equal(hasGhostField({ hideSeen: "yes" }), false);
  assert.equal(hasGhostField({}), false);
});

test("ghost defaults to off and leaves Zalo requests untouched", async () => {
  const h = createHarness();
  assert.equal(h.sandbox.__zcapDebug.ghostConfig.hideSeen, false);
  const xhr = h.xhr("POST", "https://tt-chat4.zalo.me/api/message/seen?zpw_ver=1");
  assert.equal(xhr.sent, true, "real XHR must be sent when ghost mode is off");
  await h.sandbox.fetch("https://tt-chat4.zalo.me/api/message/seenv2?x=1", { method: "POST", body: "params=x" });
  assert.equal(h.fetchCalls.length, 1, "real fetch must run when ghost mode is off");
  await tick();
  assert.equal(h.events.filter((e) => e.kind === "flow" && e.data.stage === "ghost").length, 0);
});

test("hideSeen suppresses every read-receipt endpoint via XHR and answers like Zalo", async () => {
  const h = createHarness();
  h.setConfig({ hideSeen: true });
  const urls = [
    "https://tt-chat4.zalo.me/api/message/seen?zpw_ver=1",
    "https://tt-chat4.zalo.me/api/message/seenv2?x=1",
    "https://tt-group4.zalo.me/api/group/seen?x=1",
    "https://tt-group4.zalo.me/api/group/seenv2?x=1",
    "https://e2ee-chat.zalo.me/api/e2ee/pc/t/message/seen?x=1",
    "https://e2ee-group.zalo.me/api/e2ee/pc/t/group/seen?x=1",
  ];
  for (const url of urls) {
    const xhr = h.xhr("POST", url);
    assert.equal(xhr.sent, false, "seen request must be dropped: " + url);
    let loadend = 0;
    xhr.addEventListener("loadend", () => loadend++);
    await tick();
    assert.equal(xhr.readyState, 4, "fake response settles: " + url);
    assert.equal(xhr.status, 200);
    assert.equal(JSON.parse(xhr.responseText).error_code, 0);
    assert.equal(xhr.responseText, xhr.response);
    assert.equal(xhr.getResponseHeader("content-type"), "application/json; charset=utf-8");
    assert.equal(loadend, 1, "axios-style loadend fires once");
  }
  const ghostFlows = h.events.filter((e) => e.kind === "flow" && e.data.stage === "ghost");
  assert.equal(ghostFlows.length, urls.length);
  assert(ghostFlows.every((e) => e.data.action === "seen" && e.data.via === "xhr"));
});

test("hideSeen leaves delivered, typing and lookalike paths alone and only blocks POST", () => {
  const h = createHarness();
  h.setConfig({ hideSeen: true });
  const untouched = [
    ["POST", "https://tt-chat4.zalo.me/api/message/delivered?x=1"],
    ["POST", "https://tt-chat4.zalo.me/api/message/deliveredv2?x=1"],
    ["POST", "https://tt-chat4.zalo.me/api/message/typing?x=1"],
    ["GET", "https://tt-chat4.zalo.me/api/message/seen?x=1"],
    ["POST", "https://tt-chat4.zalo.me/api/preloadconvers/get-last-seen?x=1"],
    ["POST", "https://tt-chat4.zalo.me/api/message/seen/extra?x=1"],
  ];
  for (const [method, url] of untouched) {
    const xhr = h.xhr(method, url);
    assert.equal(xhr.sent, true, method + " " + url + " must still be sent");
  }
});

test("hideTyping suppresses only the typing endpoints", async () => {
  const h = createHarness();
  h.setConfig({ hideTyping: true });
  for (const url of ["https://tt-chat4.zalo.me/api/message/typing?x=1", "https://tt-group4.zalo.me/api/group/typing?x=1"]) {
    const xhr = h.xhr("POST", url);
    assert.equal(xhr.sent, false, url);
    await tick();
    assert.equal(xhr.status, 200);
  }
  const seen = h.xhr("POST", "https://tt-chat4.zalo.me/api/message/seen?x=1");
  assert.equal(seen.sent, true, "seen must still be sent when only hideTyping is on");
  assert.equal(h.events.filter((e) => e.kind === "flow" && e.data.stage === "ghost" && e.data.action === "typing").length, 2);
});

test("fetch-based seen/typing requests are suppressed with a synthetic success response", async () => {
  const h = createHarness();
  h.setConfig({ hideSeen: true, hideTyping: true });
  const seen = await h.sandbox.fetch("https://tt-chat4.zalo.me/api/message/seen?x=1", { method: "POST", body: "params=x" });
  assert.equal(h.fetchCalls.length, 0, "seen fetch must not hit the network");
  assert.equal(seen.status, 200);
  assert.equal((await seen.json()).error_code, 0);
  const typing = await h.sandbox.fetch("https://tt-group4.zalo.me/api/group/typing?x=1", { method: "POST", body: "params=x" });
  assert.equal(typing.status, 200);
  assert.equal(h.fetchCalls.length, 0);
  await h.sandbox.fetch("https://tt-chat4.zalo.me/api/message/seen?x=1", { method: "GET" });
  assert.equal(h.fetchCalls.length, 1, "non-POST fetch passes through");
});

test("hideOnline drops only WS PING_ACTIVE (cmd 4) frames", () => {
  const h = createHarness();
  h.setConfig({ hideOnline: true });
  const ws = new h.sandbox.WebSocket("wss://ws.zalo.me/");
  const pingActive = frame(1, 4, 0, 1, 0x7b, 0x7d);
  const ping = frame(1, 2, 0, 1, 0x7b, 0x7d);
  const text = "plain-text-frame";
  ws.send(pingActive);
  ws.send(ping);
  ws.send(text);
  assert.deepEqual(ws.sentFrames, [ping, text]);
  assert.equal(h.sandbox.__zcapDebug.wsFrameCommand(pingActive), 4);
  assert.equal(h.sandbox.__zcapDebug.wsFrameCommand(ping), 2);
  assert.equal(h.sandbox.__zcapDebug.wsFrameCommand(new Uint8Array([1, 2])), null);
  const ghostFlows = h.events.filter((e) => e.kind === "flow" && e.data.stage === "ghost");
  assert.equal(ghostFlows.length, 1);
  assert.equal(ghostFlows[0].data.action, "online");
  // Disabling the flag restores the heartbeat immediately.
  h.setConfig({ hideOnline: false });
  ws.send(pingActive);
  assert.equal(ws.sentFrames.length, 3);
});

test("pre-seeded window.__zcapConfig is honoured before the agent pushes settings", () => {
  const h = createHarness({ hideSeen: true });
  assert.equal(h.sandbox.__zcapDebug.ghostConfig.hideSeen, true);
  const xhr = h.xhr("POST", "https://tt-chat4.zalo.me/api/message/seen?x=1");
  assert.equal(xhr.sent, false);
});

test("seenDelaySeconds holds the seen POST and replays it after the delay", async () => {
  const h = createHarness();
  h.setConfig({ hideSeen: true, seenDelaySeconds: 0.04 });
  const xhr = h.xhr("POST", "https://tt-chat4.zalo.me/api/message/seenv2?zpw_ver=1", "params=fixture");
  assert.equal(xhr.sent, false, "held back");
  assert.equal(FakeXHR.instances.filter((i) => i.sent).length, 0);
  await tick(80);
  const sent = FakeXHR.instances.filter((i) => i.sent);
  assert.equal(sent.length, 1, "replayed exactly once");
  assert.equal(sent[0].method, "POST");
  assert.match(sent[0].url, /\/api\/message\/seenv2/);
  assert.equal(sent[0].body, "params=fixture");
  const actions = h.events.filter((e) => e.kind === "flow" && e.data.stage === "ghost").map((e) => e.data.action);
  assert.deepEqual(actions, ["seen", "seen-replay"]);

  const f = createHarness();
  f.setConfig({ hideSeen: true, seenDelaySeconds: 0.04 });
  const response = await f.sandbox.fetch("https://tt-chat4.zalo.me/api/message/seen?x=1", { method: "POST", body: "params=fixture" });
  assert.equal(response.status, 200);
  assert.equal(f.fetchCalls.length, 0, "fetch also held back");
  await tick(80);
  assert.equal(f.fetchCalls.length, 1, "fetch replayed after delay");
  assert.equal(f.fetchCalls[0].method, "POST");
});

test("ghost suppresses future seen/typing version suffixes (seen v3, typing v2)", () => {
  const h = createHarness();
  h.setConfig({ hideSeen: true, hideTyping: true });
  for (const url of [
    "https://tt-chat4.zalo.me/api/message/seenv3?x=1",
    "https://tt-group4.zalo.me/api/group/seenv7?x=1",
    "https://e2ee-chat.zalo.me/api/e2ee/pc/t/message/seen/v3?x=1",
    "https://tt-chat4.zalo.me/api/message/typingv2?x=1",
  ]) {
    const xhr = h.xhr("POST", url);
    assert.equal(xhr.sent, false, "suppressed: " + url);
  }
  const delivered = h.xhr("POST", "https://tt-chat4.zalo.me/api/message/seenx?x=1");
  assert.equal(delivered.sent, true, "unknown suffix must not be suppressed");
});
