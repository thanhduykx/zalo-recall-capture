// Copyright (c) Thanh Duy-Steve Author (@thanhduykx) - original contributions. https://github.com/thanhduykx
import assert from 'node:assert/strict';
import test from 'node:test';
import { createMessageQuery, highlightRanges, queryMessages, searchTerms } from '../query.mjs';

const sample = (id, fields = {}) => Object.freeze({
  id,
  conversation: 'Nhóm mẫu',
  author: 'Bạn A',
  text: 'Xin chào!',
  timestamp: '2026-04-06T12:00:00.000Z',
  recalled: false,
  ...fields,
});

test('newest first with deterministic ID ties, without editing source records', () => {
  const a = sample('a');
  const b = sample('b', { timestamp: '2026-04-06T12:00:00Z' });
  const c = sample('c', { timestamp: '2026-04-06T12:00:00.001Z' });
  const input = Object.freeze([b, c, a]);
  const result = { rows: [c, a, b], total: 3, page: 1, pages: 1 };
  assert.deepEqual(queryMessages(input), result);
  assert.deepEqual(queryMessages([a, c, b]), result);
});

test('all literal search terms match visible fields across Vietnamese spellings', () => {
  const match = sample('a', { author: 'Đỗ', text: 'Đường đến lớp [A]'.normalize('NFD') });
  const others = [
    sample('b', { author: 'Do', text: 'Đường đến lớp A' }),
    sample('c', { author: 'B', text: match.text }),
    sample('d', { conversation: 'Khác', author: 'Do', text: match.text }),
  ];
  const input = [match, ...others];
  const search = '   DUONG   do\tNHÓM   [a] ';
  assert.deepEqual(queryMessages(input, { search }).rows, [match]);
  assert.equal(queryMessages(input, { search: 'Đỗ' }).total, 3);
  assert.equal(queryMessages(input, { search: ' \n ' }).total, 4);
});

test('recalled mode intersects search and an exact, not folded, conversation', () => {
  const selected = sample('a', { recalled: true });
  const normal = sample('b');
  const otherText = sample('c', { recalled: true, text: 'Tạm biệt!' });
  const otherChat = sample('d', { recalled: true, conversation: 'Nhom mau' });
  const input = [normal, otherText, otherChat, selected];
  const filters = { conversation: 'Nhóm mẫu', search: 'chao' };
  assert.deepEqual(queryMessages(input, filters).rows, [selected, normal]);
  assert.deepEqual(queryMessages(input, { ...filters, mode: 'recalled' }).rows, [selected]);
  assert.equal(queryMessages(input, { mode: 'recalled' }).total, 3);
});

test('a reset or unmatched search yields one empty page even for stale page input', () => {
  const empty = { rows: [], total: 0, page: 1, pages: 1 };
  assert.deepEqual(queryMessages([], { page: 999 }), empty);
  assert.deepEqual(queryMessages([sample('not-indexed')], { search: 'not-indexed', page: 2 }), empty);
});

test('page bounds and totals reflect the filtered, sorted list', () => {
  const [a, b, c] = ['a', 'b', 'c'].map(id => sample(id, { recalled: true }));
  const input = [c, b, sample('0'), a];
  const options = { mode: 'recalled', pageSize: 2 };
  assert.deepEqual(queryMessages(input, { ...options, page: -4 }), {
    rows: [a, b], total: 3, page: 1, pages: 2,
  });
  assert.deepEqual(queryMessages(input, { ...options, page: 900 }), {
    rows: [c], total: 3, page: 2, pages: 2,
  });
});

test('page size defaults to 30 and is bounded to 1 through 100', () => {
  const input = Array.from({ length: 101 }, (_, i) => sample(String(i).padStart(3, '0')));
  assert.equal(queryMessages(input).rows.length, 30);
  assert.equal(queryMessages(input, { pageSize: 2000 }).rows.length, 100);
  assert.equal(queryMessages(input, { pageSize: 0 }).pages, 101);
  assert.deepEqual(queryMessages(input, { page: 2.9, pageSize: 1.9 }).rows, [input[1]]);
  assert.deepEqual(queryMessages(input, { page: NaN, pageSize: NaN }), queryMessages(input));
});

test('oldest order runs before pagination and retains ID ties', () => {
  const a = sample('a');
  const b = sample('b', { timestamp: '2026-04-06T12:00:00Z' });
  const c = sample('c', { timestamp: '2026-04-06T12:00:00.001Z' });
  const input = Object.freeze([b, c, a]);
  assert.deepEqual(queryMessages(input, { sort: 'oldest', pageSize: 2 }).rows, [a, b]);
  assert.deepEqual(queryMessages(input, { sort: 'oldest', pageSize: 2, page: 2 }).rows, [c]);
  assert.deepEqual(queryMessages(input, { sort: 'newest', pageSize: 2 }).rows, [c, a]);
});

test('VN day boundaries are inclusive and independent of browser or host locale', () => {
  const previous = sample('p', { timestamp: '2026-06-12T16:59:59.999Z' });
  const start = sample('s', { timestamp: '2026-06-12T17:00:00Z', recalled: true });
  const end = sample('e', { timestamp: '2026-06-13T16:59:59.999Z', recalled: true });
  const next = sample('n', { timestamp: '2026-06-13T17:00:00Z' });
  const query = createMessageQuery([previous, start, end, next]);
  assert.deepEqual(query({ from: '2026-06-13', to: '2026-06-13' }).rows, [end, start]);
  assert.deepEqual(query({ to: '2026-06-12' }).rows, [previous]);
  assert.deepEqual(query({ from: '2026-06-14' }).rows, [next]);
  assert.deepEqual(query({ from: '2026-06-13', mode: 'recalled', search: 'chao', sort: 'oldest' }).rows, [start, end]);
});

test('new search index uses the replacement archive, not previous names or text', () => {
  const original = createMessageQuery([sample('x', { text: 'Chỉ trong kho cũ' })]);
  const replacement = createMessageQuery([sample('x', { text: 'Kho mới' })]);
  assert.equal(original({ search: 'kho cu' }).total, 1);
  assert.equal(replacement({ search: 'kho cu' }).total, 0);
  assert.equal(replacement({ search: 'kho moi' }).total, 1);
});

test('local rollover after year 9999 is later than the maximum date control', () => {
  const last = sample('last', { timestamp: '9999-12-31T16:59:59Z' });
  const rollover = sample('next', { timestamp: '9999-12-31T17:00:00Z' });
  assert.deepEqual(queryMessages([last, rollover], { to: '9999-12-31' }).rows, [last]);
});

test('repeated paging keeps results consistent and changing a filter invalidates them', () => {
  const input = [
    sample('a', { text: 'Ánh sáng', recalled: true }),
    sample('b', { text: 'Đường đi', recalled: true }),
    sample('c', { text: 'Biển xanh' }),
  ];
  const query = createMessageQuery(input);
  const base = { mode: 'recalled', pageSize: 1 };
  const first = query(base);
  first.rows.length = 0;
  assert.deepEqual(query(base).rows, [input[0]]);
  assert.deepEqual(query({ ...base, page: 2 }).rows, [input[1]]);
  assert.deepEqual(query({ ...base, search: 'anh sang', page: 2 }), {
    page: 1, pages: 1, total: 1, rows: [input[0]],
  });
  assert.deepEqual(query({ ...base, mode: 'all', page: 3 }).rows, [input[2]]);
});

test('highlights accentless matches while preserving original graphemes and spacing', () => {
  const nfd = 'Đường'.normalize('NFD');
  const text = '☕ ' + nfd + '  <b>Hẹn</b> 👩🏽‍💻!';
  const marked = (query) => highlightRanges(text, searchTerms(query)).map(([start, end]) => text.slice(start, end));
  assert.deepEqual(marked('DUONG hen duong'), [nfd, 'Hẹn']);
  assert.deepEqual(marked('👩'), ['👩🏽‍💻']);
  assert.deepEqual(marked('<b>'), ['<b>']);
  assert.deepEqual(marked('kho khác'), []);
  assert.deepEqual(marked('   '), []);
});

test('overlapping terms merge and repeated marks are bounded', () => {
  assert.deepEqual(highlightRanges('aaaaa', searchTerms('aa aaa')), [[0, 5]]);
  assert.equal(highlightRanges('a.'.repeat(10000), searchTerms('a')).length, 64);
  const tail = 'abc '.repeat(50000) + 'Đích';
  assert.deepEqual(highlightRanges(tail, searchTerms('dich')), [[tail.length - 4, tail.length]]);
});

test('null conversation filters only unlinked messages and is not a search term', () => {
  const known = sample('a');
  const unknown = sample('b', { conversation: null, text: 'Đã gửi hồ sơ' });
  const query = createMessageQuery([known, unknown]);
  assert.equal(query().total, 2);
  assert.deepEqual(query({ conversation: null, search: 'da gui ho so' }).rows, [unknown]);
  assert.equal(query({ search: 'null' }).total, 0);
});
