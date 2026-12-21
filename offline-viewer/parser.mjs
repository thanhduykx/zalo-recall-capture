// Copyright (c) Thanh Duy-Steve Author (@thanhduykx) - original contributions. https://github.com/thanhduykx
// Self-contained data format. JSON values are never resolved as files, URLs or markup.
export const ARCHIVE_FORMAT = 'recall-offline-v1';
export const MAX_ARCHIVE_BYTES = 2 * 1024 * 1024;
export const MAX_MESSAGES = 2000;

const ARCHIVE_KEYS = ['format', 'messages'];
const TEXT_KEYS = ['id', 'conversation', 'author', 'text', 'timestamp'];
const MESSAGE_KEYS = [...TEXT_KEYS, 'recalled'];
const UTC_TIMESTAMP = /^(\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2})(?:\.(\d{1,3}))?Z$/;

function hasExactKeys(value, keys) {
  return value !== null && typeof value === 'object' && !Array.isArray(value)
    && Object.keys(value).length === keys.length
    && keys.every(key => Object.hasOwn(value, key));
}

function isUtcTimestamp(value) {
  const match = UTC_TIMESTAMP.exec(value);
  if (!match) return false;
  // Date.parse can silently roll 31 April into May. Require a round-trip.
  const normalized = match[1] + '.' + (match[2] ?? '').padEnd(3, '0') + 'Z';
  const time = Date.parse(normalized);
  return Number.isFinite(time) && new Date(time).toISOString() === normalized;
}

// JSON.parse silently keeps only the last occurrence of a key. Once the exact
// flat schema is validated, each additional colon outside a JSON string is
// necessarily a shadowed member, including when its name used Unicode escapes.
function countMembers(json) {
  let quoted = false;
  let count = 0;
  for (let i = 0; i < json.length; i++) {
    if (quoted && json[i] === '\\') i++;
    else if (json[i] === '"') quoted = !quoted;
    else if (!quoted && json[i] === ':') count++;
  }
  return count;
}

function validateMessage(row, index, ids) {
  const prefix = 'Tin nhắn số ' + (index + 1) + ': ';
  if (!hasExactKeys(row, MESSAGE_KEYS)) {
    throw new Error(prefix + 'cần đúng các trường ' + MESSAGE_KEYS.join(', ') + '.');
  }
  for (const key of TEXT_KEYS) {
    const value = row[key];
    if (key === 'conversation' && value === null) continue;
    if (typeof value !== 'string' || !value.trim() || /[\uD800-\uDFFF]/u.test(value)) {
      throw new Error(prefix + key + ' phải là chuỗi Unicode không trống.');
    }
  }
  if (typeof row.recalled !== 'boolean') {
    throw new Error(prefix + 'recalled phải là true hoặc false.');
  }
  if (!isUtcTimestamp(row.timestamp)) {
    throw new Error(prefix + 'timestamp phải là thời gian UTC hợp lệ, ví dụ 2024-01-01T08:30:00Z.');
  }
  if (ids.has(row.id)) throw new Error(prefix + 'id trùng với tin nhắn trước.');
  ids.add(row.id);
}

/** Validate an entire manually authored archive, returning its rows in source order. */
export function parseArchive(text) {
  if (typeof text !== 'string') throw new Error('Cần nhập nội dung JSON dạng văn bản.');
  if (text.length > MAX_ARCHIVE_BYTES || new TextEncoder().encode(text).length > MAX_ARCHIVE_BYTES) {
    throw new Error('Nội dung JSON vượt quá 2 MiB.');
  }

  const json = text.startsWith('\uFEFF') ? text.slice(1) : text;
  let archive;
  try {
    archive = JSON.parse(json);
  } catch {
    // Native parse errors may contain an excerpt of the message.
    throw new Error('JSON không hợp lệ. Hãy kiểm tra dấu ngoặc, dấu phẩy và dấu nháy kép.');
  }
  if (!hasExactKeys(archive, ARCHIVE_KEYS) || archive.format !== ARCHIVE_FORMAT) {
    throw new Error('Cần đúng hai trường format ("' + ARCHIVE_FORMAT + '") và messages.');
  }
  if (!Array.isArray(archive.messages)) throw new Error('messages phải là một mảng tin nhắn.');
  if (archive.messages.length > MAX_MESSAGES) {
    throw new Error('Mỗi lần chỉ đọc tối đa ' + MAX_MESSAGES + ' tin nhắn.');
  }

  const ids = new Set();
  archive.messages.forEach((row, index) => validateMessage(row, index, ids));
  const expected = ARCHIVE_KEYS.length + MESSAGE_KEYS.length * archive.messages.length;
  if (countMembers(json) !== expected) throw new Error('JSON có tên trường bị trùng.');
  return archive.messages;
}

/** Decode a user-selected UTF-8 file without substituting unreadable bytes. */
export function parseArchiveBytes(bytes) {
  if (bytes.byteLength > MAX_ARCHIVE_BYTES) throw new Error('Tệp lớn hơn 2 MiB.');
  let text;
  try {
    text = new TextDecoder('utf-8', { fatal: true }).decode(bytes);
  } catch {
    throw new Error('Tệp phải dùng mã hóa UTF-8.');
  }
  return parseArchive(text);
}
