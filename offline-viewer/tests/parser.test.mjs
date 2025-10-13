// Copyright (c) Thanh Duy-Steve Author (@thanhduykx) - original contributions. https://github.com/thanhduykx
import assert from 'node:assert/strict';
import test from 'node:test';
import { parseArchive, parseArchiveBytes } from '../parser.mjs';

const row = {
  id: 'example-1',
  conversation: 'Nhóm mẫu',
  author: 'Người thử',
  text: 'Xin chào 🌿',
  timestamp: '2024-02-29T23:59:59.123Z',
  recalled: false,
};
const archive = (messages = [row]) => ({ format: 'recall-offline-v1', messages });
const asText = (messages) => JSON.stringify(archive(messages));
const checkInvalid = (value) => assert.throws(() => parseArchive(value), Error);

test('returns only messages in input order, retaining literal Unicode, markup, punctuation and whitespace', () => {
  const input = [
    { ...row, id: 'b', text: '  "<img>"\n\\"a": {"x":true}  ', recalled: true },
    { ...row, id: 'a', timestamp: '2024-03-01T00:00:00Z' },
  ];
  assert.deepEqual(parseArchive(asText(input)), input);
  assert.deepEqual(parseArchive('\uFEFF' + asText([])), []);
});

test('requires JSON text and never treats paths or addresses as input sources', () => {
  for (const input of [
    null, true, 1, archive(), [], undefined, '', ' \t', '{broken', 'null', '[]', '42',
    'C:\\test\\mock.json', 'https://example.invalid/mock.json', asText() + ' trailing',
  ]) checkInvalid(input);
});

test('requires the exact archive and message shape', () => {
  for (const bad of [
    {}, { messages: [] }, { format: 'recall-offline-v1' }, { ...archive(), format: 'other' },
    { ...archive(), url: 'https://example.invalid/' }, { ...archive(), file: 'mock.json' },
    { ...archive(), ['__proto__']: {} }, archive(null), archive({}), archive(['mock']),
    archive([null]), archive([[]]), archive([{ ...row, attachment: 'file' }]),
  ]) checkInvalid(JSON.stringify(bad));
  for (const key of Object.keys(row)) {
    const missing = { ...row };
    delete missing[key];
    checkInvalid(asText([missing]));
    const badTypes = key === 'recalled'
      ? [null, 0, 1, {}, [], 'true', 'false']
      : [null, 0, true, {}, [], '', '  \n\t', '\ud800'];
    for (const value of badTypes) {
      if (key !== 'conversation' || value !== null) checkInvalid(asText([{ ...row, [key]: value }]));
    }
  }
});

test('validates actual UTC dates and rejects calendar rollover or local timestamps', () => {
  for (const timestamp of [
    '2024-02-29T23:59:59Z', '2024-02-29T23:59:59.1Z',
    '2024-02-29T23:59:59.01Z', '2024-02-29T23:59:59.001Z',
  ]) assert.equal(parseArchive(asText([{ ...row, timestamp }]))[0].timestamp, timestamp);
  for (const timestamp of [
    'yesterday', '2023-02-29T07:30:01Z', '2024-04-31T12:00:00Z', '2024-13-10T00:00:00Z',
    '2024-02-29T24:00:00Z', '2024-02-29T20:60:00Z', '2024-02-29T10:10:60Z',
    '2024-02-29', '2024-02-29T01:02:03', '2024-02-29T01:02:03+07:00',
    '2024-02-29T01:02:03.0000Z', '2024-02-29T01:02:03Z\n',
  ]) checkInvalid(asText([{ ...row, timestamp }]));
});

test('rejects repeated IDs, duplicate JSON keys, escaped equivalents and shadowed invalid values', () => {
  checkInvalid(asText([row, { ...row, conversation: 'Khác' }]));
  for (const duplicate of [
    asText().replace('"format":', '"format":null,"format":'),
    asText().replace('"messages":', '"messages":[{"hidden":42}],"messages":'),
    asText().replace('"id":', '"\\u0069d":"other","id":'),
    asText().replace('"text":', '"text":"old","text":'),
    asText().replace('"recalled":', '"recalled":true,"recalled":'),
  ]) checkInvalid(duplicate);
});

test('accepts exactly 2,000 rows and rejects one extra', () => {
  const rows = Array.from({ length: 2000 }, (_, i) => ({ ...row, id: String(i) }));
  assert.equal(parseArchive(asText(rows)).length, 2000);
  checkInvalid(asText([...rows, { ...row, id: 'extra' }]));
});

test('applies the 2 MiB cap to UTF-8 bytes, not JavaScript code units', () => {
  const limit = 2 * 1024 * 1024;
  const base = asText();
  const atLimit = base + ' '.repeat(limit - Buffer.byteLength(base, 'utf8'));
  assert.equal(parseArchive(atLimit).length, 1);
  assert.ok(atLimit.length + 1 < limit);
  assert.throws(() => parseArchive(atLimit + ' '), /2 MiB/);
  assert.throws(() => parseArchive('x'.repeat(limit + 1)), /2 MiB/);
});

test('errors identify the bad row without echoing its contents', () => {
  const secret = 'mock-not-for-display';
  assert.throws(() => parseArchive(asText([row, { ...row, id: 'x', timestamp: secret }])), (error) => {
    assert.match(error.message, /2/);
    assert.match(error.message, /timestamp/);
    assert.ok(!error.message.includes(secret));
    return true;
  });
  assert.throws(() => parseArchive('{' + secret), (error) => !error.message.includes(secret));
});

test('validates file UTF-8 bytes, including a BOM and the byte cap', () => {
  assert.deepEqual(parseArchiveBytes(Buffer.from('\uFEFF' + asText())), [row]);
  assert.throws(() => parseArchiveBytes(Uint8Array.of(0xc3, 0x28)), /UTF-8/);
  assert.throws(() => parseArchiveBytes(new ArrayBuffer(2 * 1024 * 1024 + 1)), /2 MiB/);
});


test('unknown conversation preserves Vietnamese text without guessing a name', () => {
  const unknown = { ...row, id: 'unlinked-1', conversation: null, text: 'Tiếng Việt đậm dấu và chuỗi gốc' };
  assert.deepEqual(parseArchiveBytes(new TextEncoder().encode(asText([unknown, row]))), [unknown, row]);
});
