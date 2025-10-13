// Copyright (c) Thanh Duy-Steve Author (@thanhduykx) - original contributions. https://github.com/thanhduykx
// Read-only live checks. Start Zalo and the agent with the appropriate launcher first.
import assert from 'node:assert/strict';

async function readJson(url) {
  const response = await fetch(url, { signal: AbortSignal.timeout(5000) });
  assert(response.ok, `HTTP ${response.status} at ${url}`);
  return response.json();
}

async function inspectHook(url) {
  const socket = new WebSocket(url);
  try {
    return await new Promise((resolve, reject) => {
      const timeout = setTimeout(() => reject(new Error('CDP inspection timed out')), 5000);
      const finish = (callback, value) => { clearTimeout(timeout); callback(value); };
      socket.addEventListener('error', () => finish(reject, new Error('CDP WebSocket failed')));
      socket.addEventListener('open', () => socket.send(JSON.stringify({
        id: 1, method: 'Runtime.evaluate', params: {
          expression: '({hasStore:!!window.__zcapMsgStore,hookVersion:window.__zcapMsgStore?.__zcapVersion})',
          returnByValue: true,
        },
      })));
      socket.addEventListener('message', ({ data }) => {
        try {
          const reply = JSON.parse(data);
          if (reply.id !== 1) return;
          if (reply.error || reply.result?.exceptionDetails) {
            finish(reject, new Error('CDP evaluation failed'));
          } else finish(resolve, reply.result?.result?.value);
        } catch (error) { finish(reject, error); }
      });
    });
  } finally { socket.close(); }
}

try {
  const cdpPort = Number(process.env.ZCAP_CDP_PORT || 9222);
  const viewerPort = Number(process.env.ZCAP_VIEWER_PORT || 9333);
  for (const port of [cdpPort, viewerPort]) assert(Number.isInteger(port) && port > 0 && port < 65536, 'Invalid port');
  const stats = await readJson(`http://127.0.0.1:${viewerPort}/api/stats`);
  if (stats.connection?.transport === 'mitm') {
    assert.equal(stats.connection.state, 'connected', 'MITM proxy is disconnected');
    assert(stats.connection.httpsResponses > 0, 'No Zalo HTTPS responses seen');
    assert(stats.connection.decodedFrames > 0, 'No decoded application frames; TLS interception alone is insufficient');
    assert(stats.connection.capturedThisRun > 0, 'No real message records received in this MITM session');
    console.log(JSON.stringify({ passed: true, ...stats.connection, messages: stats.messages, recalls: stats.recalls }));
  } else if (stats.connection?.transport === 'pipe') {
    assert.equal(stats.connection.state, 'connected', 'Pipe is disconnected');
    assert(stats.connection.hookInstalled, 'Message store hook is not installed');
    assert(stats.connection.capturedThisRun > 0, 'No live records received on pipe; open a conversation first');
    console.log(JSON.stringify({ passed: true, ...stats.connection, messages: stats.messages, recalls: stats.recalls }));
  } else {
  const cdp = `http://127.0.0.1:${cdpPort}`;
  const version = await readJson(`${cdp}/json/version`);
  const zaloVersion = /Zalo\/([^\s]+)/.exec(version['User-Agent'] || '')?.[1];
  assert(zaloVersion, 'CDP does not belong to Zalo');
  const targets = await readJson(`${cdp}/json/list`);
  const mainPage = targets.find(target => target.type === 'page' && /\/pc-dist\/index\.html(?:\?|$)/.test(target.url));
  assert(mainPage?.webSocketDebuggerUrl, 'Zalo main page is missing');
  const socketUrl = new URL(mainPage.webSocketDebuggerUrl);
  assert(socketUrl.protocol === 'ws:' && socketUrl.hostname === '127.0.0.1' && Number(socketUrl.port) === cdpPort, 'Unexpected CDP endpoint');
  const hook = await inspectHook(socketUrl.href);
  assert(hook?.hasStore && hook.hookVersion >= 5, 'Message capture hook is not installed');
  assert(stats.messages > 0, 'No messages captured; open a conversation first');
  console.log(JSON.stringify({ passed: true, zaloVersion, hookVersion: hook.hookVersion, messages: stats.messages, recalls: stats.recalls }));
  }
  const expectedText = process.env.ZCAP_EXPECT_RECALLED_TEXT;
  if (expectedText) {
    const base = `http://127.0.0.1:${viewerPort}`;
    const archive = await readJson(`${base}/api/search?q=${encodeURIComponent(expectedText)}&limit=1000`);
    const recalled = await readJson(`${base}/api/recalled`);
    const originals = new Set(archive.results.filter(item => item.text === expectedText).map(item => String(item.msgId)));
    assert(originals.size > 0, 'Expected test message was not captured');
    const matched = recalled.recalls.flatMap(event => event.items).filter(item => item.recovered && item.text === expectedText && originals.has(String(item.msgId)));
    assert(matched.length > 0, 'Expected original was not recovered by message ID after recall');
    console.log(JSON.stringify({ recallCheckPassed: true, matchedOriginals: matched.length }));
  }
} catch (error) {
  console.error(`LIVE CHECK FAILED: ${error.message}`);
  process.exitCode = 1;
}
