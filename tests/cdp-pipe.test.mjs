// Copyright (c) Thanh Duy-Steve Author (@thanhduykx) - original contributions. https://github.com/thanhduykx
import test from 'node:test';
import assert from 'node:assert/strict';
import { fileURLToPath } from 'node:url';
import { CdpPipe } from '../cdp-pipe.mjs';
const fixture = fileURLToPath(new URL('./fixtures/cdp-pipe-app.mjs', import.meta.url));

test('child pipes connect without the two rejected flags and route session events', async t => {
  const pipe = new CdpPipe(process.execPath, { args: [fixture] });
  t.after(() => pipe.child?.kill());
  assert(!pipe.args.some(value => /remote-debugging-port|remote-allow-origins/.test(value)));
  assert.equal((await pipe.start()).userAgent, 'Zalo/fixture');
  const event = new Promise(resolve => pipe.attach('page-1', resolve, () => {}).then(session => pipe.request('Runtime.enable', {}, session)));
  assert.equal((await event).method, 'Runtime.bindingCalled');
  assert.equal(pipe.sessions.size, 1);
  const [sid] = pipe.sessions.keys();
  pipe.detach(sid);
  assert.equal(pipe.sessions.size, 0);
  const echoes = await Promise.all([1, 2, 3].map(number => pipe.request('Fixture.echo', { number })));
  assert.deepEqual(echoes.map(value => value.number), [1, 2, 3]);
});

test('pipe refusal, wrong app identity and command timeout surface as failures', async t => {
  for (const [argument, pattern] of [['--blocked-pipe', /CDP_PIPE_BLOCKED/], ['--bad-identity', /not Zalo/]]) {
    const pipe = new CdpPipe(process.execPath, { args: [fixture, argument], timeout: 1000 });
    t.after(() => pipe.child?.kill());
    await assert.rejects(pipe.start(), pattern);
  }
  const pipe = new CdpPipe(process.execPath, { args: [fixture], timeout: 5000 });
  t.after(() => pipe.child?.kill());
  await pipe.start();
  pipe.timeout = 100;
  await assert.rejects(pipe.request('Fixture.timeout'), /timeout/);
  assert.equal(pipe.pending.size, 0);
});

test('split and coalesced frames preserve reply boundaries', async () => {
  const pipe = new CdpPipe('unused');
  const replies = [];
  pipe.pending.set(1, { resolve: value => replies.push(value), reject: assert.fail });
  pipe.pending.set(2, { resolve: value => replies.push(value), reject: assert.fail });
  const frames = Buffer.from('{"id":1,"result":"a"}\0{"id":2,"result":"b"}\0');
  pipe.receive(frames.subarray(0, 7));
  assert.equal(replies.length, 0);
  pipe.receive(frames.subarray(7));
  assert.deepEqual(replies, ['a', 'b']);
});
