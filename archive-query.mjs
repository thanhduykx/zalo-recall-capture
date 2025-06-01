import {timestampMs} from './message-time.mjs';

export function conversationView(record, conversations = new Map()) {
  const conversationId = String(record?.conversationId || '');
  const known = conversations.get(conversationId) || {};
  return {conversationId, convName: known.convName || record?.convName || '', isGroup: known.isGroup ?? record?.isGroup ?? null};
}

export function filterArchive(rows, params, getTime = row => row.ts) {
  const from = timestampMs(params.get('from')), to = timestampMs(params.get('to'));
  const conversation = params.get('conversation') || '', kind = params.get('kind') || '';
  const query = (params.get('q') || '').toLocaleLowerCase('vi');
  const filtered = rows.filter(row => {
    const time = timestampMs(getTime(row));
    return (!from || time != null && time >= from) && (!to || time != null && time <= to)
      && (!conversation || row.conversationId === conversation)
      && (!kind || (kind === 'link' ? row.links?.length > 0 : row.mediaKind === kind && !!row.media || row.kind === kind))
      && (!query || [row.text,row.fromName,row.convName,row.conversationId,row.fileName,row.f,...(row.links || [])].some(value => String(value || '').toLocaleLowerCase('vi').includes(query)));
  });
  const direction = params.get('sort') === 'asc' ? 1 : -1;
  return filtered.sort((a,b) => {
    const first = timestampMs(getTime(a)), second = timestampMs(getTime(b));
    if (first == null) return second == null ? 0 : 1;
    if (second == null) return -1;
    return direction * (first - second);
  });
}
