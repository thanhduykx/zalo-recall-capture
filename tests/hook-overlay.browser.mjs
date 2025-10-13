// Copyright (c) Thanh Duy-Steve Author (@thanhduykx) - original contributions. https://github.com/thanhduykx
// Isolated DOM fixture: never opens a Zalo account or sends real messages.
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import path from 'node:path';
import {pathToFileURL} from 'node:url';
const {chromium}=await import(process.env.ZCAP_PLAYWRIGHT_MODULE?pathToFileURL(path.resolve(process.env.ZCAP_PLAYWRIGHT_MODULE)).href:'playwright');
const hook=await fs.readFile(new URL('../hook.js',import.meta.url),'utf8');
const browser=await chromium.launch({channel:'msedge',headless:true});
try{
  const page=await browser.newPage();
  const pixel=Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+j3ioAAAAASUVORK5CYII=','base64');
  await page.route('http://127.0.0.1:9333/inline-media/**',route=>route.request().url().includes('missing.webp')?route.fulfill({status:404}):route.fulfill({status:200,contentType:'image/png',body:pixel}));
  await page.route('https://sticker.zdn.vn/fixture.webp',route=>route.fulfill({status:200,contentType:'image/png',body:pixel}));
  await page.route('https://zalo-api.zadn.vn/api/emoticon/sticker/webpc**',route=>route.fulfill({status:200,contentType:'image/png',body:pixel}));
  await page.setContent('<main id="root"><div id="bb_msg_id_1700000055"><span id="mtc-55" class="undo-message">Bạn đã thu hồi một tin nhắn</span></div></main>');
  await page.evaluate(()=>{
    window.records=[];window.__zcap=raw=>window.records.push(JSON.parse(raw));
    const message={msgId:'55',cliMsgId:'1700000055',msgType:20,message:'Bạn đã thu hồi một tin nhắn'};
    const store={getState:()=>({conversations:{alls:{'42':{messages:[message]}}}}),subscribe(){},dispatch(){}};
    document.querySelector('#root')['__reactFiber$fixture']={memoizedProps:{store}};
    const msgWrapperFiber={memoizedProps:{data:message},return:null};
    const bubbleDivFiber={memoizedProps:{id:'bb_msg_id_1700000055'},return:msgWrapperFiber};
    document.querySelector('.undo-message')['__reactFiber$fixture']={memoizedProps:{id:'mtc-55',className:'undo-message'},return:bubbleDivFiber};
  });
  await page.addScriptTag({content:hook});
  await page.waitForSelector('.zcap-restored');
  assert.equal(await page.locator('.zcap-restored').textContent(),'Chưa tìm thấy bản gốc trong kho.');
  await page.evaluate(()=>window.__zcapSeed({'55':{content:'',hasMedia:true,mediaKind:'sticker',mediaPort:9333,mediaToken:'a'.repeat(64),mediaUrl:'http://127.0.0.1:9333/inline-media/'+('a'.repeat(64))+'/sticker.webp'}}));
  await page.locator('.zcap-restored-media').waitFor();
  await page.waitForFunction(()=>document.querySelector('.zcap-restored-media')?.naturalWidth===1);
  assert.equal(await page.locator('.zcap-restored-media').getAttribute('src'),'http://127.0.0.1:9333/inline-media/'+('a'.repeat(64))+'/sticker.webp');
  assert.equal(await page.locator('.zcap-restored').count(),1);
  assert(!(await page.locator('.zcap-restored').textContent()).includes('thu hồi trước'));
  await page.evaluate(()=>window.__zcapSeed({'55':{content:'',hasMedia:true,mediaKind:'sticker',mediaPort:9333,mediaToken:'a'.repeat(64),mediaUrl:'http://127.0.0.1:9333/inline-media/'+('a'.repeat(64))+'/missing.webp',mediaFallbackUrl:'https://sticker.zdn.vn/fixture.webp'}}));
  await page.waitForFunction(()=>document.querySelector('.zcap-restored-media')?.src==='https://sticker.zdn.vn/fixture.webp'&&document.querySelector('.zcap-restored-media')?.naturalWidth===1);
  await page.evaluate(()=>window.__zcapSeed({'55':{content:'',hasMedia:true,mediaKind:'sticker',mediaFallbackUrl:'https://zalo-api.zadn.vn/api/emoticon/sticker/webpc?eid=22290&size=130'}}));
  await page.waitForFunction(()=>document.querySelector('.zcap-restored-media')?.src==='https://zalo-api.zadn.vn/api/emoticon/sticker/webpc?eid=22290&size=130'&&document.querySelector('.zcap-restored-media')?.naturalWidth===1);
  await page.evaluate(()=>window.__zcapSeed({'55':{content:'',hasMedia:true,mediaKind:'image',mediaPort:9333,mediaToken:'a'.repeat(64),mediaUrl:'http://127.0.0.1:9333/inline-media/'+('a'.repeat(64))+'/image.webp'}}));
  await page.waitForFunction(()=>document.querySelector('.zcap-restored-media')?.naturalWidth===1&&!document.querySelector('.zcap-restored-media')?.classList.contains('sticker'));
  await page.evaluate(()=>window.__zcapSeed({'55':{content:'Bản gốc fixture được tìm thấy sau',hasMedia:false}}));
  await page.waitForFunction(()=>document.querySelector('.zcap-restored')?.textContent.includes('Bản gốc fixture'));
  assert.equal(await page.locator('.zcap-restored').count(),1);
  console.log('PASS: missing original is not misdiagnosed; saved sticker renders inside recalled bubble; late text replaces media');
}finally{await browser.close();}
