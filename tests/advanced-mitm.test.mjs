// Copyright (c) Thanh Duy-Steve Author (@thanhduykx) - original contributions. https://github.com/thanhduykx
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import net from 'node:net';
import {spawn} from 'node:child_process';
import {once} from 'node:events';

async function stageAgent({advanced}) {
  const directory = await fs.mkdtemp(path.join(os.tmpdir(), 'zcap-advanced-test-'));
  const repository = new URL('../', import.meta.url);
  for (const entry of await fs.readdir(repository)) {
    if (/\.mjs$/.test(entry) || ['hook.js', 'viewer.html'].includes(entry)) {
      await fs.copyFile(new URL(entry, repository), path.join(directory, entry));
    }
  }
  await fs.mkdir(path.join(directory, 'data'), {recursive: true});
  if (advanced) await fs.writeFile(path.join(directory, 'advanced'), '1');
  return directory;
}

async function bootAgent(directory) {
  const reservation = net.createServer();
  reservation.listen(0, '127.0.0.1');
  await once(reservation, 'listening');
  const port = reservation.address().port;
  await new Promise(resolve => reservation.close(resolve));
  // No ZCAP_ZALO_EXE: the probe reports official-zalo-unavailable and the enable
  // path never reaches MitmTransport, so this test never touches a trust store.
  const child = spawn(process.execPath, ['capture-agent.mjs'], {
    cwd: directory, windowsHide: true, stdio: 'ignore',
    env: {...process.env, APPDATA: directory, ZCAP_VIEWER_PORT: String(port), ZCAP_CDP_PORT: '1', ZCAP_ZALO_EXE: ''},
  });
  const origin = `http://127.0.0.1:${port}`;
  let ready = false;
  for (let attempt = 0; attempt < 80; attempt++) {
    try { if ((await fetch(origin + '/api/stats', {signal: AbortSignal.timeout(500)})).ok) { ready = true; break; } } catch {}
    await new Promise(resolve => setTimeout(resolve, 50));
  }
  assert(ready, 'agent starts');
  return {child, origin};
}

const post = (origin, headers, body = '{}') =>
  fetch(origin + '/api/mitm/enable', {method: 'POST', headers, body});

async function teardown(child, directory) {
  child.kill();
  try { await once(child, 'exit'); } catch {}
  for (let attempt = 0; attempt < 10; attempt++) {
    try { await fs.rm(directory, {recursive: true, force: true}); break; } catch { await new Promise(r => setTimeout(r, 100)); }
  }
}

test('advanced MITM endpoints are gated by the advanced marker, Origin and update token', async () => {
  const directory = await stageAgent({advanced: true});
  const {child, origin} = await bootAgent(directory);
  try {
    const stats = await (await fetch(origin + '/api/stats')).json();
    assert.equal(stats.advanced, true, 'advanced build advertises the capability');
    assert.equal(stats.connection.transport, 'official', 'advanced starts in probe-only mode');

    // A real token exists but we never need it: every request below must be
    // refused before any CA trust or Zalo relaunch could occur.
    const token = (await (await fetch(origin + '/api/update/status')).json()).token;

    // Foreign Origin is rejected by the shared loopback guard (not a 404).
    assert.equal((await post(origin, {Origin: 'https://evil.example', 'Content-Type': 'application/json', 'X-Zcap-Update-Token': token})).status, 403);
    // Local Origin but wrong token is rejected by the endpoint itself.
    assert.equal((await post(origin, {Origin: origin, 'Content-Type': 'application/json', 'X-Zcap-Update-Token': 'nope'})).status, 403);
    // Missing token is rejected too.
    assert.equal((await post(origin, {Origin: origin, 'Content-Type': 'application/json'})).status, 403);
    // disable is guarded identically.
    assert.equal((await fetch(origin + '/api/mitm/disable', {method: 'POST', headers: {Origin: origin, 'Content-Type': 'application/json', 'X-Zcap-Update-Token': 'nope'}})).status, 403);
  } finally {
    await teardown(child, directory);
  }
});

test('non-advanced builds do not expose the MITM endpoints', async () => {
  const directory = await stageAgent({advanced: false});
  const {child, origin} = await bootAgent(directory);
  try {
    const stats = await (await fetch(origin + '/api/stats')).json();
    assert.notEqual(stats.advanced, true, 'default build is not advanced');
    const token = (await (await fetch(origin + '/api/update/status')).json()).token;
    // Same-origin, valid token: still unrouted, so it falls through to 404 and
    // never enables anything on a build that did not bundle the MITM runtime.
    const response = await post(origin, {Origin: origin, 'Content-Type': 'application/json', 'X-Zcap-Update-Token': token});
    assert.equal(response.status, 404);
  } finally {
    await teardown(child, directory);
  }
});
