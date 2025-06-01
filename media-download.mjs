import {mediaCandidates, mediaKind, trustedMediaUrl, storedMediaExtension} from './message-media.mjs';

// Linked pages are preserved as links; only attachment hosts may be fetched.
export async function fetchAttachment(record, {fetcher = fetch, maxBytes = 128 * 1024 * 1024, timeout = 60000} = {}) {
  if (mediaKind(record) === 'link') throw new Error('Link has no attachment');
  for (const original of mediaCandidates(record,{includePreviews:!['file','video','audio'].includes(mediaKind(record))}).filter(trustedMediaUrl)) {
    const signal = AbortSignal.timeout(timeout);
    try {
      let target = original, response;
      for (let redirects = 0; redirects < 5; redirects++) {
        if (!trustedMediaUrl(target)) throw new Error('Untrusted redirect');
        response = await fetcher(target, {signal, redirect:'manual'});
        if (![301,302,303,307,308].includes(response.status)) break;
        await response.body?.cancel();
        target = new URL(response.headers.get('location'), target).href;
      }
      if (!response.ok || !response.body) throw new Error('Attachment unavailable');
      const mime = response.headers.get('content-type') || '';
      if (/text\/html/i.test(mime) || Number(response.headers.get('content-length')) > maxBytes) {
        await response.body.cancel();
        throw new Error('Invalid attachment response');
      }
      const chunks = []; let size = 0;
      for await (const chunk of response.body) {
        size += chunk.length;
        if (size > maxBytes) throw new Error('Attachment too large');
        chunks.push(chunk);
      }
      if (!size) throw new Error('Empty attachment');
      return {bytes:Buffer.concat(chunks), extension:storedMediaExtension(target,mime)};
    } catch { /* Try the next original URL when a CDN URL has expired. */ }
  }
  throw new Error('No attachment could be saved');
}
