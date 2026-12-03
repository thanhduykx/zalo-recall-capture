import assert from 'node:assert/strict';
import test from 'node:test';
import { resolveRecallOriginal, unseenRecallIds } from '../recall-originals.mjs';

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
test('preserves an existing usable snapshot, including a sidebar preview source', () => {
  const snapshot = { content: 'preview fixture', source: 'sidebar' };
  assert.equal(resolveRecallOriginal(snapshot, new Map(), usable), snapshot);
});
test('does not duplicate history recalls after reopening the same chat', () => {
  assert.deepEqual(unseenRecallIds(['1001', '1002', '1002'], new Set(['1001'])), ['1002']);
});
