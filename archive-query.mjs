// Copyright (c) Thanh Duy-Steve Author (@thanhduykx) - original contributions. https://github.com/thanhduykx
import {timestampMs} from './message-time.mjs';

// Group ids reach us in two shapes: bare from the socket wire ("968…") and
// 'g'-prefixed from the DOM sidebar/store ("g968…"). A conversation's name is often
// stored under only one of them, so a lookup by the exact id alone misses the name
// (a recall from the wire shows the raw id). Resolve across both shapes, and never
// accept a placeholder name equal to the id itself (some records self-name).
function resolveConversation(conversationId, conversations) {
  const candidates = conversationId.startsWith('g')
    ? [conversationId, conversationId.slice(1)]
    : [conversationId, 'g' + conversationId];
  let convName = '', isGroup = null;
  for (const key of candidates) {
    const info = conversations.get(key);
    if (!info) continue;
    if (isGroup == null && info.isGroup != null) isGroup = info.isGroup;
    const name = info.convName;
    if (!convName && name && name !== key && name !== conversationId) convName = name;
  }
  return {convName, isGroup};
}

export function conversationView(record, conversations = new Map()) {
  const conversationId = String(record?.conversationId || '');
  const known = resolveConversation(conversationId, conversations);
  return {conversationId, convName: known.convName || record?.convName || '', isGroup: known.isGroup ?? record?.isGroup ?? null};
}

export function filterArchive(rows, params, getTime = row => row.ts) {
  const from = timestampMs(params.get('from')), to = timestampMs(params.get('to'));
  const conversation = params.get('conversation') || '', kind = params.get('kind') || '';
  const query = (params.get('q') || '').toLocaleLowerCase('vi');
  const filtered = [];
  for (const row of rows) {
    const time = timestampMs(getTime(row));
    if ((!from || time != null && time >= from) && (!to || time != null && time <= to)
      && (!conversation || row.conversationId === conversation)
      && (!kind || (kind === 'link' ? row.links?.length > 0 : row.mediaKind === kind && !!row.media || row.kind === kind))
      && (!query || [row.text,row.fromName,row.convName,row.conversationId,row.fileName,row.f,...(row.links || [])].some(value => String(value || '').toLocaleLowerCase('vi').includes(query)))) {
      filtered.push({row,time});
    }
  }
  const direction = params.get('sort') === 'asc' ? 1 : -1;
  return filtered.sort(({time:first},{time:second}) => {
    if (first == null) return second == null ? 0 : 1;
    if (second == null) return -1;
    return direction * (first - second);
  }).map(({row}) => row);
}
