// Copyright (c) Thanh Duy-Steve Author (@thanhduykx) - original contributions. https://github.com/thanhduykx
const DEFAULT_PAGE_SIZE = 30;
const MAX_PAGE_SIZE = 100;
const vietnamDate = new Intl.DateTimeFormat('en-US-u-ca-iso8601-nu-latn', {
  timeZone: 'Asia/Ho_Chi_Minh', year: 'numeric', month: '2-digit', day: '2-digit', era: 'short',
});

function dateKey(time) {
  const parts = Object.fromEntries(vietnamDate.formatToParts(time).map(part => [part.type, part.value]));
  const year = parts.era === 'BC' ? 1 - Number(parts.year) : Number(parts.year);
  return year * 10000 + Number(parts.month) * 100 + Number(parts.day);
}

function boundedInteger(value, max, fallback) {
  const integer = Math.trunc(value);
  return Number.isNaN(integer) ? fallback : Math.min(max, Math.max(1, integer));
}

function fold(value) {
  // Unlike the Vietnamese vowels, đ does not decompose under NFD.
  return value.toLowerCase().normalize('NFD').replace(/\p{M}/gu, '').replace(/đ/g, 'd');
}

const graphemes = new Intl.Segmenter('vi', { granularity: 'grapheme' });
const MAX_MARKS = 64;

export function searchTerms(value) {
  return [...new Set(fold(value).split(/\s+/).filter(Boolean))];
}

function mergeRanges(ranges) {
  const merged = [];
  for (const [start, end] of ranges.sort((a, b) => a[0] - b[0])) {
    const last = merged.at(-1);
    if (last && start <= last[1]) last[1] = Math.max(last[1], end);
    else merged.push([start, end]);
  }
  return merged;
}

/** Match the same accentless text as the query, but return original text boundaries. */
export function highlightRanges(value, terms) {
  if (!terms.length) return [];
  const plain = fold(value);
  const found = [];
  for (const term of terms) {
    let at = 0;
    for (let i = 0; i < MAX_MARKS; i++) {
      const start = plain.indexOf(term, at);
      if (start === -1) break;
      found.push([start, start + term.length]);
      at = start + 1;
    }
  }
  const matches = mergeRanges(found).slice(0, MAX_MARKS);
  if (!matches.length) return [];
  const segments = graphemes.segment(value);
  const ranges = [];
  let originalOffset = 0, foldedOffset = 0, originalStart;
  for (const point of value) {
    const width = point.charCodeAt(0) < 128 ? 1 : fold(point).length;
    const foldedEnd = foldedOffset + width;
    while (matches.length) {
      const [start, end] = matches[0];
      if (start >= foldedEnd) break;
      originalStart ??= segments.containing(originalOffset).index;
      if (end > foldedEnd) break;
      const last = segments.containing(originalOffset);
      ranges.push([originalStart, last.index + last.segment.length]);
      originalStart = undefined;
      matches.shift();
    }
    if (!matches.length) break;
    originalOffset += point.length;
    foldedOffset = foldedEnd;
  }
  return mergeRanges(ranges);
}

function compareMessages(a, b, oldestFirst) {
  // Equal UTC instants can differ in fractional precision. Break ties by ID,
  // independently of the host locale and the order of records in the file.
  if (a.time !== b.time) return oldestFirst ? a.time - b.time : b.time - a.time;
  if (a.message.id === b.message.id) return 0;
  return a.message.id < b.message.id ? -1 : 1;
}

/** Query normalized records without mutating them. Page numbers start at 1, even for empty results. */
export function queryMessages(messages, options) {
  return createMessageQuery(messages)(options);
}

/** One index per open archive; searchable text and local dates are computed on demand. */
export function createMessageQuery(messages) {
  const entries = messages.map(message => ({ message, time: Date.parse(message.timestamp) }));
  let previous, matches;
  return ({
    search = '', conversation = '', mode = 'all', sort = 'newest',
    from = '', to = '', page = 1, pageSize = DEFAULT_PAGE_SIZE,
  } = {}) => {
    const filters = [search, conversation, mode, from, to, sort];
    if (!previous || filters.some((value, i) => value !== previous[i])) {
      matches = matchingEntries(entries, { search, conversation, mode, sort, from, to });
      previous = filters;
    }
    return slicePage(matches, page, pageSize);
  };
}

function matchingEntries(entries, { search, conversation, mode, sort, from, to }) {
  const terms = searchTerms(search);
  const startDay = from ? Number(from.replaceAll('-', '')) : -Infinity;
  const endDay = to ? Number(to.replaceAll('-', '')) : Infinity;
  const matches = [];
  for (const entry of entries) {
    const { message } = entry;
    if (conversation !== '' && message.conversation !== conversation) continue;
    if (mode === 'recalled' && !message.recalled) continue;
    if (from || to) {
      const day = entry.day ??= dateKey(entry.time);
      if (day < startDay || day > endDay) continue;
    }
    if (terms.length) {
      const visible = entry.visible ??= fold(`${message.conversation ?? ''} ${message.author} ${message.text}`);
      if (!terms.every(term => visible.includes(term))) continue;
    }
    matches.push(entry);
  }
  return matches.sort((a, b) => compareMessages(a, b, sort === 'oldest'));
}

function slicePage(matches, page, pageSize) {
  const size = boundedInteger(pageSize, MAX_PAGE_SIZE, DEFAULT_PAGE_SIZE);
  const total = matches.length;
  const pages = Math.max(1, Math.ceil(total / size));
  const current = boundedInteger(page, pages, 1);
  const start = (current - 1) * size;
  const rows = matches.slice(start, start + size).map(({ message }) => message);
  return { rows, total, page: current, pages };
}
