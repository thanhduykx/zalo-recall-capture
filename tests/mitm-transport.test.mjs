import test from 'node:test';
import assert from 'node:assert/strict';
import { validateMitmRecord, ZALO_HOST_PATTERN } from '../mitm-transport.mjs';

test('MITM ingestion accepts bounded message and recall records only', () => {
  const message = { kind: 'msg', at: 1796320000000, data: { msgId: '9007199254740995', fromUid: '12', toUid: '0', conversationId: '12', msgType: 'webchat', ts: 1796320000000, dName: 'Fixture', content: 'fixture' } };
  assert(validateMitmRecord(message));
  assert(!validateMitmRecord({ ...message, data: { ...message.data, msgId: 9007199254740995 } }));
  assert(!validateMitmRecord({ ...message, data: { ...message.data, content: 'A'.repeat(8001) } }));
  assert(!validateMitmRecord({ ...message, data: { ...message.data, ts: Infinity } }));
  assert(!validateMitmRecord({ ...message, data: { ...message.data, msgId: '__proto__' } }));
  assert(!validateMitmRecord({ ...message, at: -1 }));
  assert(!validateMitmRecord({ ...message, kind: 'handshake-key' }));
  assert(validateMitmRecord({ kind: 'recall', at: message.at, data: { type: 'MITM_RECALL', msgIds: ['9007199254740995'], conversationId: '12' } }));
});

test('MITM host allowlist excludes unrelated and lookalike domains', () => {
  const scope = new RegExp(ZALO_HOST_PATTERN);
  assert(scope.test('ws.chat.zalo.me:443'));
  assert(scope.test('zaloapp.com:443'));
  for (const host of ['zalo.me.evil.example:443', 'evilzalo.me:443', 'example.com:443']) assert(!scope.test(host));
});
