// Copyright (c) Thanh Duy-Steve Author (@thanhduykx) - original contributions. https://github.com/thanhduykx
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
  assert(validateMitmRecord({ kind: 'recall', at: message.at, data: { type: 'MITM_RECALL', msgIds: ['9007199254740995'], conversationId: '12', recallReason: 'delete_everyone', fromUid: '12', dName: 'Alice', sentAt: message.at } }));
  assert(validateMitmRecord({ kind: 'msg', at: message.at, data: { ...message.data, isGroup: true, convName: 'Team', fileName: 'a.pdf', cliMsgId: '12345', fromQuote: true, quote: { msgId: '850', cliMsgId: '8500', fromUid: '12', dName: 'Alice', text: 'Quoted text', ts: message.at } } }));
  assert(!validateMitmRecord({ kind: 'msg', at: message.at, data: { ...message.data, fromQuote: 'yes' } }));
  assert(!validateMitmRecord({ kind: 'msg', at: message.at, data: { ...message.data, quote: { msgId: 'bad-id', text: 'x' } } }));
  assert(!validateMitmRecord({ kind: 'msg', at: message.at, data: { ...message.data, quote: { text: 'missing id' } } }));
  assert(validateMitmRecord({ kind: 'conversation', at: message.at, data: { conversationId: '99', convName: 'Team Dev', isGroup: true } }));
  assert(validateMitmRecord({ kind: 'reaction', at: message.at, data: { conversationId: '99', fromUid: '12', targetMsgId: '400', targetCliMsgId: '4000', rIcon: '/-heart', rType: 5, isGroup: true, ts: message.at } }));
  assert(validateMitmRecord({ kind: 'control', at: message.at, data: { conversationId: '99', act: 'join', convName: 'Team Dev', actorUid: '12', isGroup: true, ts: message.at } }));
  assert(!validateMitmRecord({ kind: 'reaction', at: message.at, data: { conversationId: '99', fromUid: '12', targetMsgId: 'bad-id', rIcon: '/-heart', rType: 5 } }));
  assert(!validateMitmRecord({ kind: 'reaction', at: message.at, data: { conversationId: '99', fromUid: '12', targetMsgId: '400', targetCliMsgId: 'bad-id', rIcon: '/-heart', rType: 5 } }));
  assert(!validateMitmRecord({ kind: 'reaction', at: message.at, data: { conversationId: '99', fromUid: '12', targetMsgId: '400', rIcon: '/-heart', rType: 5, ts: -5 } }));
  assert(!validateMitmRecord({ kind: 'control', at: message.at, data: { conversationId: '99', act: 'join', isGroup: 'yes' } }));
});

test('MITM host allowlist excludes unrelated and lookalike domains', () => {
  const scope = new RegExp(ZALO_HOST_PATTERN);
  assert(scope.test('ws.chat.zalo.me:443'));
  assert(scope.test('zaloapp.com:443'));
  for (const host of ['zalo.me.evil.example:443', 'evilzalo.me:443', 'example.com:443']) assert(!scope.test(host));
});
