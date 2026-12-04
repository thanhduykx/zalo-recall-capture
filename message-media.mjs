const URL_FIELDS = ['oriUrl','hdUrl','normalUrl','url','stickerUrl','thumbUrl','thumb','href'];
export function mediaCandidates(record) {
  const content = record.content && typeof record.content === 'object' ? record.content : {};
  let params = {}; try { params = typeof content.params === 'string' ? JSON.parse(content.params) : content.params || {}; } catch {}
  const candidates = [];
  for (const source of [record.media, content, params, content.normal, content.thumbnail]) for (const field of [...URL_FIELDS,'hd','png','webp','gif']) {
    const value = source?.[field];
    if (typeof value === 'string' && /^https?:\/\//i.test(value) && !candidates.includes(value)) candidates.push(value);
  }
  return candidates;
}
export function mediaKind(record) {
  const type = String(record.msgType || '').toLowerCase();
  if (type.includes('sticker') || record.content?.catId != null) return 'sticker';
  if (type === '2' || /photo|image|gif/.test(type)) return 'image';
  if (/video/.test(type)) return 'video';
  return 'file';
}
export function mediaView(record) {
  const url = record.mediaLocal || mediaCandidates(record)[0];
  return url ? { media: url, mediaKind: mediaKind(record) } : { media: null, mediaKind: mediaKind(record) };
}
export function trustedMediaUrl(value) {
  try { const url = new URL(value); return url.protocol === 'https:' && (!url.port || url.port === '443') && !url.username && !url.password && ['zalo.me','zaloapp.com','zadn.vn','zdn.vn','z-cdn.me'].some(domain => url.hostname === domain || url.hostname.endsWith('.'+domain)); } catch {return false;}
}
export function storedMediaExtension(url, contentType = '') {
  const mime = contentType.split(';')[0].trim().toLowerCase();
  const known = {'image/png':'.png','image/jpeg':'.jpg','image/gif':'.gif','image/webp':'.webp','image/jxl':'.jxl','video/mp4':'.mp4','video/webm':'.webm','application/pdf':'.pdf'};
  if (known[mime]) return known[mime];
  const extension = /\.(png|jpe?g|gif|webp|jxl|bmp|mp4|webm|pdf)(?:\?|$)/i.exec(url)?.[1];
  return extension ? '.'+extension.toLowerCase() : '.bin';
}
