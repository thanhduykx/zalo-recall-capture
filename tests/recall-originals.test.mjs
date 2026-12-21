// Copyright (c) Thanh Duy-Steve Author (@thanhduykx) - original contributions. https://github.com/thanhduykx
import assert from 'node:assert/strict';
import test from 'node:test';
import { resolveRecallOriginal, unseenRecallIds, mergeCapturedOriginal } from '../recall-originals.mjs';

const usable = record => typeof record?.content === 'string' && record.content !== '' && record.content !== 'recalled';
test('joins a previously missing original when the same ID arrives later', () => {
  const archive = new Map();
  const snapshot = { msgId: '1001', missing: true };
  assert.equal(resolveRecallOriginal(snapshot, archive, usable).missing, true);
  archive.set('1001', { msgId: '1001', content: 'historical fixture', conversationId: '42' });
  const resolved = resolveRecallOriginal(snapshot, archive, usable);
  assert.equal(resolved.content, 'historical fixture');
  assert.equal(resolved.source, 'archive-late');
  assert.equal(snapshot.missing, true, 'Do not rewrite historical evidence');
});
test('never treats placeholders or a different ID as recovered originals', () => {
  const archive = new Map([['1001', { msgId: '1001', content: 'recalled' }], ['1002', { msgId: '1002', content: 'other fixture' }]]);
  assert.equal(resolveRecallOriginal({ msgId: '1001', missing: true }, archive, usable).missing, true);
  assert.equal(resolveRecallOriginal({ msgId: '1003', missing: true }, archive, usable).missing, true);
});
test('resolves a late original through the known client ID even when the primary entry is a placeholder', () => {
  const archive = new Map([['old', {msgId:'old',content:'recalled'}], ['new', {msgId:'new',cliMsgId:'client',content:'original'}]]);
  const index = new Map([['client','new']]);
  const snapshot = {msgId:'old',cliMsgId:'client',missing:true};
  const resolved = resolveRecallOriginal(snapshot,archive,usable,index);
  assert.equal(resolved.msgId,'new');
  assert.equal(resolved.content,'original');
  assert.equal(resolved.missing,false);
  assert.equal(snapshot.missing,true);
});
test('preserves an existing usable snapshot, including a sidebar preview source', () => {
  const snapshot = { content: 'preview fixture', source: 'sidebar' };
  assert.equal(resolveRecallOriginal(snapshot, new Map(), usable), snapshot);
});
test('does not duplicate history recalls after reopening the same chat', () => {
  assert.deepEqual(unseenRecallIds(['1001', '1002', '1002'], new Set(['1001'])), ['1002']);
});
test('mergeCapturedOriginal preserves metadata and merges media URLs without clobbering', () => {
  const prev = {
    msgId: '10', cliMsgId: '1000', dName: 'Alice', convName: 'Team', ts: 1700000000000,
    content: 'caption', quote: { msgId: '9', text: 'quoted' },
    media: { oriUrl: 'https://photo.zdn.vn/ori.jpg', hdUrl: 'https://photo.zdn.vn/hd.jpg' },
    mediaLocal: 'media/10.jpg',
  };
  const incoming = {
    msgId: '10', cliMsgId: undefined, dName: '', convName: undefined, ts: null,
    content: 'caption', quote: undefined,
    media: { thumbUrl: 'https://photo.zdn.vn/thumb.jpg' },
  };
  const merged = mergeCapturedOriginal(prev, incoming, usable);
  assert.equal(merged.cliMsgId, '1000');
  assert.equal(merged.dName, 'Alice');
  assert.equal(merged.convName, 'Team');
  assert.equal(merged.ts, 1700000000000);
  assert.equal(merged.quote.text, 'quoted');
  assert.equal(merged.mediaLocal, 'media/10.jpg');
  assert.equal(merged.media.oriUrl, 'https://photo.zdn.vn/ori.jpg');
  assert.equal(merged.media.hdUrl, 'https://photo.zdn.vn/hd.jpg');
  assert.equal(merged.media.thumbUrl, 'https://photo.zdn.vn/thumb.jpg');
});
test('mergeCapturedOriginal does not let e2eeStatus 3007 poison a saved E2EE original', () => {
  const e2eeUsable = record => record?.e2eeStatus !== 3007 && typeof record?.content === 'string' && record.content !== '';
  const prev = { msgId: '20', msgType: 'webchat', content: 'E2EE secret' };
  const undoUpdate = { msgId: '20', msgType: 'webchat', content: '', e2eeStatus: 3007 };
  const merged = mergeCapturedOriginal(prev, undoUpdate, e2eeUsable);
  assert.equal(merged.content, 'E2EE secret');
  assert.equal(merged.e2eeStatus, undefined);
  assert.equal(e2eeUsable(merged), true);
  const prevWithStatus = { msgId: '21', msgType: 'webchat', content: 'E2EE secret 2', e2eeStatus: 1 };
  const merged2 = mergeCapturedOriginal(prevWithStatus, undoUpdate, e2eeUsable);
  assert.equal(merged2.e2eeStatus, 1);
  assert.equal(e2eeUsable(merged2), true);
});
