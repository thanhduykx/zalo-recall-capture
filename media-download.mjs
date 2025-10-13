// Copyright (c) Thanh Duy-Steve Author (@thanhduykx) - original contributions. https://github.com/thanhduykx
import {mediaCandidates, mediaKind, trustedMediaUrl, storedMediaExtension} from './message-media.mjs';
import fs from 'node:fs/promises';
import path from 'node:path';
import {randomUUID} from 'node:crypto';

// Linked pages are preserved as links; only attachment hosts may be fetched.
export async function fetchAttachment(record, {fetcher = fetch, maxBytes = 128 * 1024 * 1024, timeout = 60000,directory,basename} = {}) {
  if (mediaKind(record) === 'link') throw new Error('Link has no attachment');
  for (const original of mediaCandidates(record,{includePreviews:!['file','video','audio'].includes(mediaKind(record))}).filter(trustedMediaUrl)) {
    const signal = AbortSignal.timeout(timeout);
    let handle,temporary,response;
    try {
      let target = original;
      for (let redirects = 0; redirects < 5; redirects++) {
        if (!trustedMediaUrl(target)) throw new Error('Untrusted redirect');
        response = await fetcher(target, {signal, redirect:'manual'});
        if (![301,302,303,307,308].includes(response.status)) break;
        await response.body?.cancel();
        const location = response.headers.get('location');
        if (!location) throw new Error('Missing redirect location');
        target = new URL(location, target).href;
      }
      if (!response.ok || !response.body) throw new Error('Attachment unavailable');
      const mime = response.headers.get('content-type') || '';
      if (/text\/html/i.test(mime) || Number(response.headers.get('content-length')) > maxBytes) {
        await response.body.cancel();
        throw new Error('Invalid attachment response');
      }
      const extension=storedMediaExtension(target,mime);
      const file=directory ? basename+extension : null;
      if(directory){if(!/^[\w-]+$/.test(basename))throw new Error('Invalid attachment name');temporary=path.join(directory,'.download-'+randomUUID());handle=await fs.open(temporary,'wx');}
      const chunks = []; let size = 0;
      for await (const chunk of response.body) {
        size += chunk.length;
        if (size > maxBytes) { await response.body.cancel().catch(() => {}); throw new Error('Attachment too large'); }
        if(handle)await handle.writeFile(chunk);else chunks.push(chunk);
      }
      if (!size) throw new Error('Empty attachment');
      if(handle){await handle.sync();await handle.close();handle=null;await fs.rename(temporary,path.join(directory,file));temporary=null;return {file,size,extension};}
      return {bytes:Buffer.concat(chunks), extension};
    } catch { /* Try the next original URL when a CDN URL has expired. */ }
    finally{
      if(response?.body && !response.body.locked)await response.body.cancel().catch(()=>{});
      await handle?.close().catch(()=>{});
      if(temporary)await fs.unlink(temporary).catch(()=>{});
    }
  }
  throw new Error('No attachment could be saved');
}
