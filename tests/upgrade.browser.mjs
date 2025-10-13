// Copyright (c) Thanh Duy-Steve Author (@thanhduykx) - original contributions. https://github.com/thanhduykx
// Browser checks against a real isolated agent containing synthetic records only.
import assert from 'node:assert/strict';
import path from 'node:path';
import fs from 'node:fs/promises';
import {pathToFileURL} from 'node:url';
const {chromium}=await import(process.env.ZCAP_PLAYWRIGHT_MODULE?pathToFileURL(path.resolve(process.env.ZCAP_PLAYWRIGHT_MODULE)).href:'playwright');
import {gzipSync} from 'node:zlib';
import {fixtureAgent} from './upgrade-fixture.mjs';

const agent=await fixtureAgent();
const browser=await chromium.launch({channel:'msedge',headless:true});
let passed=0;
const pass=label=>{passed++;console.log('PASS: '+label);};
try{
  const context=await browser.newContext({viewport:{width:1440,height:1000}});
  const secondContext=await browser.newContext();const page=await context.newPage(),other=await secondContext.newPage();const errors=[];page.on('pageerror',error=>errors.push(error.message));
  let dataRequests=0;page.on('request',request=>{if(/\/api\/(recalled|search|media-cache)/.test(request.url()))dataRequests++;});
  await page.goto(agent.origin);await page.waitForFunction(()=>document.querySelectorAll('.card').length===100);await page.locator('#auto').uncheck();
  await page.waitForFunction(()=>document.querySelector('#list').getAttribute('aria-busy')==='false');
  assert.equal(await page.locator('#unread-count').textContent(),'99+');
  await page.locator('#load-more').click();await page.waitForFunction(()=>document.querySelectorAll('.card').length===200);
  await page.locator('#load-more').click();await page.waitForFunction(()=>document.querySelectorAll('.card').length===250);
  assert.equal(await page.locator('#more').isVisible(),false);
  await page.evaluate(()=>{window.scrollTo(0,1600);savePreferences();});await page.reload();await page.waitForFunction(()=>document.querySelectorAll('.card').length===250 && window.scrollY>1400);await page.locator('#auto').uncheck();
  pass('recall pagination loads all 250 records without duplicates');
  const before=dataRequests;await page.evaluate(()=>{window.preservedCard=document.querySelector('.card');return load({automatic:true});});
  assert.equal(dataRequests,before);assert(await page.evaluate(()=>window.preservedCard===document.querySelector('.card')));pass('unchanged automatic refresh only requests stats and retains DOM nodes');
  await other.goto(agent.origin);await other.waitForSelector('.card');await other.locator('#auto').uncheck();
  await page.locator('.new-badge').first().click();await page.waitForFunction(()=>document.querySelector('#unread-count').getAttribute('aria-label')==='249 tin chưa xem');
  await other.evaluate(()=>load({automatic:true}));assert.equal(await other.locator('.card').first().locator('.new-badge').count(),0);
  await other.locator('#mark-all-read').click();await other.waitForFunction(()=>document.querySelector('#unread-count').hidden);
  await page.evaluate(()=>load({automatic:true}));assert.equal(await page.locator('#unread-count').isVisible(),false);
  await page.locator('#unread-only').check();await page.waitForFunction(()=>document.querySelectorAll('.card').length===0);await page.locator('#unread-only').uncheck();await page.waitForSelector('.card');pass('read status synchronizes between separate browser profiles and all-read covers unloaded pages');
  await page.locator('.view-options summary').click();await page.locator('#layout-filter').selectOption('compact');await page.locator('#group-filter').selectOption('day');await page.locator('#query').fill('Tin thử 250');await page.waitForFunction(()=>document.querySelectorAll('.card').length===1 && document.querySelector('.message').textContent==='Tin thử 250');
  await page.reload();await page.waitForSelector('.card');assert.equal(await page.locator('#query').inputValue(),'Tin thử 250');assert.equal(await page.locator('#layout-filter').inputValue(),'compact');assert.equal(await page.locator('#group-filter').inputValue(),'day');pass('search, layout and grouping persist after reload');
  await page.locator('.view-options summary').click();await page.locator('#reset-filters').click();await page.locator('#clear').click();await page.waitForFunction(()=>document.querySelectorAll('.card').length===100);
  await page.locator('[data-tab=media]').click();await page.waitForSelector('.media-cell img');
  await page.locator('.media-cell img').first().click();await page.locator('#image-dialog').waitFor({state:'visible'});await page.waitForFunction(()=>document.querySelector('#image-preview').complete && document.querySelector('#image-preview').naturalWidth>0);
  assert.equal(await page.locator('#image-position').textContent(),'1 / 2');await page.locator('#image-zoom').click();assert(await page.locator('#image-preview').evaluate(node=>node.classList.contains('zoomed')));await page.keyboard.press('ArrowRight');assert.equal(await page.locator('#image-position').textContent(),'2 / 2');await page.keyboard.press('Escape');pass('in-app image preview supports zoom, next image, keyboard and Escape');
  await page.locator('#open-storage').click();await page.waitForFunction(()=>document.querySelector('#storage-summary').textContent.includes('2 tệp'));
  await page.locator('#cache-limit').fill('32');await page.locator('#save-cache-limit').click();await page.waitForFunction(()=>document.querySelector('#storage-message').textContent.includes('hoàn tất'));
  await page.locator('#clear-cache').click();await page.waitForFunction(()=>document.querySelector('#storage-message').textContent.includes('Đã dọn'));assert.equal((await fs.readdir(path.join(agent.data,'media'))).length,2);
  const downloaded=page.waitForEvent('download');await page.locator('#backup-download').click();const download=await downloaded;assert.equal(await download.failure(),null);assert(download.suggestedFilename().endsWith('.zcap.gz'));
  const backupPath=await download.path();await page.locator('#restore-file').setInputFiles(backupPath);await page.locator('#restore-confirm').waitFor({state:'visible'});await page.locator('#restore-apply').click();await page.waitForFunction(()=>document.querySelector('#storage-message').textContent.startsWith('Đã nhập'));assert.equal((await(await fetch(agent.origin+'/api/stats')).json()).messages,251);
  pass('storage settings, safe derived-cache cleanup, backup download and additive restore work through the UI');
  for(const width of [320,375,768,1440]){await page.setViewportSize({width,height:900});assert(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth),'dialog overflow at '+width);}
  await page.locator('#storage-close').click();
  const screenshotDirectory=process.env.ZCAP_UI_SCREENSHOTS;
  if(screenshotDirectory){await fs.mkdir(screenshotDirectory,{recursive:true});await page.setViewportSize({width:1440,height:1000});await page.screenshot({path:path.join(screenshotDirectory,'upgrade-media-desktop.png'),fullPage:true});await page.setViewportSize({width:375,height:900});await page.screenshot({path:path.join(screenshotDirectory,'upgrade-media-mobile.png'),fullPage:true});}
  await page.locator('[data-tab=recall]').click();await page.waitForSelector('.card');await page.evaluate(()=>window.scrollTo(0,800));
  const message={msgId:'new-after-scroll',ts:Date.parse('2030-01-01T00:00:00Z'),content:'Tin mới khi đang đọc',conversationId:'fixture-group'};
  const addition=Buffer.from(gzipSync([{format:'zcap-archive',version:1},{kind:'message',value:message},{kind:'recall',value:{at:message.ts+1000,type:'WIRE_RECALL',conversationId:'fixture-group',msgIds:[message.msgId],originals:[message]}},{kind:'complete'}].map(row=>JSON.stringify(row)).join('\n')+'\n'));
  assert.equal((await agent.post('/api/restore',addition,true)).status,200);await page.evaluate(()=>load({automatic:true}));assert.equal(await page.locator('#new-items').isVisible(),true);assert.equal(await page.locator('[data-msg-id="new-after-scroll"]').count(),0);
  await page.locator('#new-items').click();await page.waitForSelector('[data-msg-id="new-after-scroll"]');assert(await page.evaluate(()=>scrollY<100));pass('arrivals while reading show a sticky notice and load only when requested');
  assert.deepEqual(errors,[]);pass('new controls fit mobile and desktop with no script errors');
  await secondContext.close();await context.close();console.log(passed+' upgrade browser checks passed (real agent, synthetic archive).');
}finally{await browser.close();await agent.close();}
