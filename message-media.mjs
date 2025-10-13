// Copyright (c) Thanh Duy-Steve Author (@thanhduykx) - original contributions. https://github.com/thanhduykx
const URL_FIELDS = ['oriUrl','hdUrl','normalUrl','url','stickerUrl','thumbUrl','thumb','href','fileUrl','downloadUrl'];
export function mediaCandidates(record, {includePreviews = true} = {}) {
  const content = record.content && typeof record.content === 'object' ? record.content : {};
  let params = {}; try { params = typeof content.params === 'string' ? JSON.parse(content.params) : content.params || {}; } catch {}
  const candidates = [];
  for (const field of [...URL_FIELDS,'hd','png','webp','gif'].filter(field => includePreviews || !['thumbUrl','thumb'].includes(field))) for (const source of [record.media, content, params, content.normal, ...(includePreviews ? [content.thumbnail] : [])]) {
    const value = source?.[field];
    if (typeof value === 'string' && /^https?:\/\//i.test(value) && !candidates.includes(value)) candidates.push(value);
  }
  if (!candidates.length && content.id != null && /^\d{1,128}$/.test(String(content.id)) && content.catId != null) {
    candidates.push(`https://zalo-api.zadn.vn/api/emoticon/sticker/webpc?eid=${String(content.id)}&size=130`);
  }
  return candidates;
}
export function mediaKind(record) {
  const type = String(record.msgType ?? '').toLowerCase();
  // Numeric Zalo PC MSG_* constants: 4/13/401-404/2502=sticker, 2/5/7/11/2503=photo/doodle/gif, 3=voice, 18=video, 1805=link
  if (['4', '13', '401', '402', '403', '404', '2502'].includes(type) || type.includes('sticker') || record.content?.catId != null) return 'sticker';
  if (['2', '5', '7', '11', '2503'].includes(type) || /photo|image|gif|doodle/.test(type)) return 'image';
  if (type === '1805' || /link/.test(type)) return 'link';
  if (type === '3' || /voice|audio/.test(type)) return 'audio';
  if (type === '18' || /video/.test(type)) return 'video';
  return 'file';
}
export function mediaView(record) {
  const url = record.mediaLocal || mediaCandidates(record)[0];
  return {media: url || null, mediaKind: mediaKind(record), mediaSaved: !!record.mediaLocal, fileName: String(record.content?.fileName || record.content?.title || record.fileName || ''), links: messageLinks(record)};
}
export function trustedMediaUrl(value) {
  try { const url = new URL(value); return url.protocol === 'https:' && (!url.port || url.port === '443') && !url.username && !url.password && ['zalo.me','zaloapp.com','zadn.vn','zdn.vn','z-cdn.me'].some(domain => url.hostname === domain || url.hostname.endsWith('.'+domain)); } catch {return false;}
}
export function storedMediaExtension(url, contentType = '') {
  const mime = contentType.split(';')[0].trim().toLowerCase();
  const known = {
    'image/png':'.png','image/jpeg':'.jpg','image/gif':'.gif','image/webp':'.webp','image/jxl':'.jxl',
    'video/mp4':'.mp4','video/webm':'.webm','video/quicktime':'.mov',
    'audio/aac':'.aac','audio/amr':'.amr','audio/mp4':'.m4a','audio/mpeg':'.mp3','audio/ogg':'.ogg','audio/wav':'.wav',
    'application/pdf':'.pdf',
  };
  if (known[mime]) return known[mime];
  const extension = /\.(png|jpe?g|gif|webp|jxl|bmp|mp4|webm|mov|mp3|m4a|aac|amr|ogg|wav|pdf|docx?|xlsx?|pptx?|zip|rar|7z|txt|csv)(?:\?|$)/i.exec(url)?.[1];
  return extension ? '.'+extension.toLowerCase() : '.bin';
}

export function messageLinks(record) {
  const links = new Set();
  const content = record.content;
  for (const value of [typeof content === 'string' ? content : '',content?.text,content?.href,content?.url,record.media?.href,record.media?.url]) {
    if (typeof value !== 'string') continue;
    for (const match of value.matchAll(/https?:\/\/[^\s<>"']+/gi)) {
      try { const url = new URL(match[0]); if (!url.username && !url.password) links.add(url.href); } catch {}
    }
  }
  return [...links];
}
