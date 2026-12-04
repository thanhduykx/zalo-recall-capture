import test from 'node:test';
import assert from 'node:assert/strict';
import {mediaCandidates,mediaView,storedMediaExtension,trustedMediaUrl} from '../message-media.mjs';
test('photo URLs survive trimmed fields and parameter fallback; JXL kept for conversion',()=>{
  const record={msgType:2,content:{oriUrl:'https://photo.zdn.vn/p.jxl',thumbUrl:'[skipped]',params:'{"hd":"https://photo.zdn.vn/hd.jxl"}'}};
  assert.equal(mediaCandidates(record).length,2);
  assert.equal(mediaView(record).mediaKind,'image');
  assert.equal(storedMediaExtension('https://photo.zdn.vn/noext','image/jxl'),'.jxl');
});
test('background downloads only use HTTPS Zalo media hosts',()=>{
  assert(trustedMediaUrl('https://sticker.zdn.vn/sticker.webp'));
  for(const url of ['http://sticker.zdn.vn/s','https://zdn.vn.evil.test/s','http://127.0.0.1/private','https://zdn.vn:8443/a','https://user:password@zdn.vn/a']) assert(!trustedMediaUrl(url));
});
test('stickers support thumbnail-only metadata and prefer local copies',()=>{
  const record={msgType:3,content:{id:123,catId:45,thumb:'https://sticker.zdn.vn/1.webp'}};
  assert.equal(mediaView(record).mediaKind,'sticker');
  assert.equal(mediaView(record).media,'https://sticker.zdn.vn/1.webp');
  assert.equal(mediaView({...record,mediaLocal:'media/123.webp'}).media,'media/123.webp');
  assert.deepEqual(mediaCandidates({content:{url:'javascript:alert(1)',params:'bad'}}),[]);
});
