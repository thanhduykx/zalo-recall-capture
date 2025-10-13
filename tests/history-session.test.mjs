// Copyright (c) Thanh Duy-Steve Author (@thanhduykx) - original contributions. https://github.com/thanhduykx
import test from 'node:test';
import assert from 'node:assert/strict';
import { readZaloHistorySession } from '../history-session.mjs';
import { readZaloMessageHistory } from '../history-cache.mjs';

function renderer(session) {
  const calls = [];
  const runtime = function () { throw new Error('Must not execute modules'); };
  runtime.m = {};
  runtime.c = { profile: { exports: { default: {
    getSessionUserId: () => session.uid,
    getSessionUIN: () => session.dkey,
  } } } };
  return { alive: true, targetType: 'page', calls,
    async send(method, params) {
      calls.push({ method, params });
      if (method === 'Runtime.evaluate') return { result: { objectId: 'push' } };
      if (method === 'Runtime.getProperties') {
        if (params.objectId === 'push') return { internalProperties: [{ name: '[[Scopes]]', value: { objectId: 'scopes' } }] };
        if (params.objectId === 'scopes') return { result: [{ value: { objectId: 'closure', description: 'Closure' } }] };
        return { result: [{ value: { type: 'function', objectId: 'require' } }] };
      }
      if (method === 'Runtime.callFunctionOn') {
        const read = Function('return (' + params.functionDeclaration + ')')();
        return { result: { value: read.call(runtime) } };
      }
      return {};
    },
  };
}

test('reads the active account from loaded modules and releases CDP handles', async () => {
  const session = { uid: '123', dkey: 'synthetic-session-one' };
  const target = renderer(session);
  assert.deepEqual(await readZaloHistorySession([target]), session);
  assert.equal(target.calls.at(-1).method, 'Runtime.releaseObjectGroup');
  assert(!JSON.stringify(target.calls).includes(session.dkey), 'key must not be embedded in CDP commands');
  session.uid = '456'; session.dkey = 'synthetic-session-two';
  assert.deepEqual(await readZaloHistorySession([target]), session, 're-read session after account/key rotation');
});

test('missing/invalid sessions and detached renderers wait without throwing', async () => {
  for (const session of [{ uid: '', dkey: 'key' }, { uid: '../123', dkey: 'key' }, { uid: '123', dkey: '' }, { uid: '123', dkey: 'key\n' }]) {
    const target = renderer(session);
    assert.equal(await readZaloHistorySession([target]), null);
    assert.equal(target.calls.at(-1).method, 'Runtime.releaseObjectGroup');
  }
  const failed = { alive: true, targetType: 'page', send: async () => { throw Error('disconnected'); } };
  assert.equal(await readZaloHistorySession([failed]), null);
  const skipped = renderer({ uid: '123', dkey: 'key' }); skipped.alive = false;
  assert.equal(await readZaloHistorySession([skipped]), null);
  assert.equal(skipped.calls.length, 0);
});

test('no active session cannot fall back to a stale key from a previous login', async () => {
  const previous = process.env.ZCAP_ZALO_DKEY;
  process.env.ZCAP_ZALO_DKEY = 'synthetic-stale-key';
  try {
    assert.deepEqual(await readZaloMessageHistory(() => {}, { session: null }), {
      available: false, reason: 'no-dkey', items: [],
    });
  } finally {
    if (previous === undefined) delete process.env.ZCAP_ZALO_DKEY;
    else process.env.ZCAP_ZALO_DKEY = previous;
  }
});
