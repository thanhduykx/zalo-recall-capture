// Copyright (c) Thanh Duy-Steve Author (@thanhduykx) - original contributions. https://github.com/thanhduykx
// Synthetic UI fixtures only. Never connects to Zalo or reads the personal archive.
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import http from 'node:http';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import vm from 'node:vm';

const { chromium } = await import(process.env.ZCAP_PLAYWRIGHT_MODULE ? pathToFileURL(path.resolve(process.env.ZCAP_PLAYWRIGHT_MODULE)).href : 'playwright');
const html = await fs.readFile(new URL('../viewer.html', import.meta.url), 'utf8');
for (const [, script] of html.matchAll(/<script>([\s\S]*?)<\/script>/g)) new vm.Script(script);
const timestamp = 1796342400000;
const attack = '<img src=x onerror="window.fixtureInjected=true">';
const events = [
  {at:timestamp,type:'DIFF_RECALL',items:[{msgId:'11',conversationId:'group-4',convName:'Lớp SE · Dữ liệu thử',isGroup:true,links:['https://example.org/document'],fromName:'Minh An · Dữ liệu thử',ts:timestamp-3600000,text:'Nội dung đã lưu trước khi thu hồi. '+attack,recovered:true}]},
  {at:timestamp+3600000,type:'HISTORY_RECALL',items:[{msgId:'12',fromName:'Gia Linh · Dữ liệu thử',ts:null,recovered:false}]},
  {at:timestamp,type:'SIDEBAR_RECALL',items:[{fromName:'Hội thoại thử nghiệm',ts:timestamp,text:'Một phần nội dung xem trước…',source:'sidebar',recovered:true}]},
];
let fail = false;
const sharedSeen = new Set();
const fixtureKey=(event,item,index)=>JSON.stringify([event.type,event.at,event.conversationId||'',item.msgId||'',item.source||'',item.msgId?'':index]);
let updateAvailable=false,updateStarted=false,packagedUpdate=false;
let historyTest=false,historyReady=false,historyRequests=0;
let connection = {transport:'pipe',state:'connected',capturedThisRun:12,hookInstalled:true,zaloVersion:'26.11.20'};
const server = http.createServer(async (request,response) => {
  const url = new URL(request.url,'http://localhost');
  if (url.pathname === '/') {response.writeHead(200,{'content-type':'text/html; charset=utf-8'});response.end(html);return;}
  if (url.pathname === '/app-icon.png' || url.pathname === '/favicon.ico') {response.writeHead(200,{'content-type':url.pathname === '/app-icon.png'?'image/png':'image/x-icon'});response.end(await fs.readFile(new URL('../assets/'+(url.pathname === '/app-icon.png'?'recall-icon.png':'recall-tray.ico'),import.meta.url)));return;}
  if (url.pathname === '/cache') {response.writeHead(200,{'content-type':'image/svg+xml'});response.end('<svg xmlns="http://www.w3.org/2000/svg" width="240" height="240"><rect width="240" height="240" fill="#e1f3ed"/><circle cx="120" cy="105" r="55" fill="#08796c"/><text x="120" y="200" text-anchor="middle" fill="#172d32" font-size="20">MEDIA TEST</text></svg>');return;}
  if (fail) {response.writeHead(503);response.end();return;}
  let payload;
  if(url.pathname==='/api/read'){
    let body='';for await(const chunk of request)body+=chunk;const input=JSON.parse(body);
    if(input.all)events.forEach(event=>event.items.forEach((item,index)=>sharedSeen.add(fixtureKey(event,item,index))));else input.keys.forEach(key=>sharedSeen.add(key));
    payload={unread:events.reduce((sum,event)=>sum+event.items.filter((item,index)=>!sharedSeen.has(fixtureKey(event,item,index))).length,0)};
  }
  else if(url.pathname==='/api/update/status')payload={token:'synthetic-ui-token',...(updateStarted?{phase:'error',message:'synthetic install stopped'}:{phase:'idle'})};
  else if(url.pathname==='/api/update/check')payload=packagedUpdate?{distribution:'exe',current:'1.5.0'}:{available:updateAvailable,current:'1234567',latest:'7654321',target:'7'.repeat(40),behind:2};
  else if(url.pathname==='/api/update/apply'){updateStarted=true;payload={started:true};}
  else if (url.pathname === '/api/stats') payload = {messages:128,recalls:3,connection,...(historyTest?{revision:'fixture-history',seenRevision:0}:{})};
  else if (url.pathname === '/api/history') {
    historyRequests++;
    payload=historyReady?{available:true,reason:'ok',total:1,items:[{msgId:'501',content:'Lịch sử tự tải '+attack,fromUid:'0',msgKey:'group-4',conversationId:'group-4',convName:'Lớp SE · Dữ liệu thử',isGroup:true,ts:timestamp}]}:{available:false,reason:'no-dkey',total:0,items:[]};
  }
  else if (url.pathname === '/api/files') payload={total:2,items:[{name:'Tài liệu nhóm.pdf',isGroup:true,conversationId:'group-4',convName:'Lớp SE · Dữ liệu thử',size:1000,ts:timestamp},{name:'Tệp chưa ghép.zip',isGroup:false,size:500,ts:timestamp}]};
  else if (url.pathname === '/api/conversations') payload={items:[{conversationId:'group-4',convName:'Lớp SE · Dữ liệu thử',isGroup:true}]};
  else if (url.pathname === '/api/events') payload = {total:1,items:[{act:'rename',conversationId:'group-4',convName:'Lớp SE · Dữ liệu thử',isGroup:true,actorName:'Admin '+attack,ts:timestamp}]};
  else if (url.pathname === '/api/reactions') payload = {total:1,items:[{msgId:'11',convName:'Lớp SE · Dữ liệu thử',text:'Tin có phản ứng '+attack,reactions:[{icon:'/-heart',count:2,users:['Minh An']},{icon:':o',count:1,users:['Gia Linh']},{icon:':-((',count:1,users:['Bạn']}]}]};
  else if (url.pathname === '/api/flows') payload = {total:1,diagnostics:{hookVersion:12,discoveredPath:'conversations.alls',wsCmds:[501,601,612]},flows:[{at:timestamp,stage:'ws_recv',cmd:612,cmdName:'CTRL_PUSH_REACT',size:128}]};
  else if (url.pathname === '/api/recalled') payload = {stats:{messages:128,recalls:3},recalls:events,seen:[...sharedSeen]};
  else if (url.pathname === '/api/search') {
    const query = url.searchParams.get('q') || '';
    if (query === 'slow') await new Promise(resolve => setTimeout(resolve,350));
    payload = {stats:{messages:128,people:3},results:[{msgId:'21',fromUid:'0',fromName:'Bạn · Dữ liệu thử',ts:timestamp,text:query || 'Bản ghi dùng để kiểm thử giao diện',media:'javascript:window.fixtureInjected=true'}]};
  } else if (url.pathname === '/api/media-cache') {
    const fixtures = [{f:'fixture "one".png',ext:'png',kind:'image',size:15000},{f:'fixture-video.mp4',ext:'mp4',kind:'video',size:2000000,conversationId:'group-4',convName:'Lớp SE · Dữ liệu thử',isGroup:true,mediaSaved:true,url:'/cache?f=fixture-video.mp4'},{f:'fixture-two.png',ext:'png',kind:'image',size:12000}];
    const offset = Number(url.searchParams.get('offset') || 0);
    payload = {total:3,items:fixtures.slice(offset,offset+2)};
  } else {response.writeHead(404);response.end();return;}
  response.writeHead(200,{'content-type':'application/json'});response.end(JSON.stringify(payload));
});
await new Promise(resolve => server.listen(0,'127.0.0.1',resolve));
const origin = `http://127.0.0.1:${server.address().port}`;
let browser;
let passed = 0;
function pass(label) {passed++;console.log('PASS: '+label);}
try {
  browser = await chromium.launch({channel:'msedge',headless:true});
  const context = await browser.newContext({viewport:{width:1440,height:1000},permissions:['clipboard-read','clipboard-write'],colorScheme:'light',timezoneId:'UTC'});
  const page = await context.newPage();
  const errors = [];page.on('pageerror',error=>errors.push(error.message));
  await page.goto(origin);
  await page.waitForFunction(() => document.querySelectorAll('.card').length === 3);
  await page.locator('#auto').uncheck();
  assert.equal(await page.locator('#mark-all-read').isVisible(),true);
  assert((await page.locator('#mark-all-read').textContent()).includes('Đã đọc tất cả'));
  await page.locator('#check-update').click();await page.waitForFunction(()=>document.querySelector('#update-message').textContent.includes('mới nhất'));
  assert.equal(updateStarted,false,'Nothing is installed when already up to date');
  await page.locator('#close-update').click();updateAvailable=true;
  await page.locator('#check-update').click();
  await page.waitForFunction(()=>document.querySelector('#update-message').textContent.includes('synthetic install stopped'));
  assert.equal(updateStarted,true,'One click installs an available update');
  await page.locator('#close-update').click();
  pass('clear mark-all-read control and one-click in-app update');
  packagedUpdate=true;updateStarted=false;
  await page.locator('#check-update').click();
  await page.locator('#download-release').waitFor({state:'visible'});
  assert.equal(await page.locator('#download-release').getAttribute('href'),'https://github.com/thanhduykx/zalo-recall-capture/releases/latest');
  assert.equal(updateStarted,false,'EXE must not run the Git updater');
  await page.locator('#close-update').click();packagedUpdate=false;
  pass('packaged update points to official EXE downloads without requiring Git');
  fail=true;
  const unavailablePage=await context.newPage();
  await unavailablePage.goto(origin);
  await unavailablePage.locator('#error').waitFor({state:'visible'});
  assert.equal(await unavailablePage.locator('#list h3').textContent(),'Chưa mở được kho dữ liệu');
  await unavailablePage.close();fail=false;
  pass('initial agent failure has a useful error state instead of an endless loader');
  assert.equal(await page.locator('.stats, .stat-card').count(),0);
  assert((await page.locator('.card').first().boundingBox()).y < 300, 'Content should appear near the top, without statistic panels');
  assert.equal(await page.locator('.new-badge').count(),3);
  assert.equal(await page.locator('#unread-count').textContent(),'3');
  await page.locator('.new-badge').first().click();
  assert.equal(await page.locator('.new-badge').count(),2);
  await page.reload();
  await page.waitForFunction(()=>document.querySelectorAll('.card').length===3);
  await page.locator('#auto').uncheck();
  assert.equal(await page.locator('.new-badge').count(),2);
  pass('statistics removed; unread badges persist after marking an item and reloading');
  const vietnamTime=new Intl.DateTimeFormat('vi-VN',{timeZone:'Asia/Ho_Chi_Minh',hour:'2-digit',minute:'2-digit',second:'2-digit'}).format(new Date(timestamp));
  assert((await page.locator('.card').first().locator('.time').textContent()).includes(vietnamTime));
  assert((await page.locator('.card').first().locator('.time').textContent()).startsWith('Ghi nhận thu hồi'));
  assert.equal(await page.locator('.card').filter({hasText:'Gia Linh'}).locator('.time').textContent(),'Tin cũ · Chưa rõ thời gian');
  pass('recall observation and unknown history times are distinct; Vietnam time stays correct in a UTC browser');
  assert.equal(await page.locator('#list img').count(),0);
  assert.equal(await page.evaluate(()=>window.fixtureInjected),undefined);
  pass('separates originals, missing items and previews; escapes captured HTML');
  events[0].items[0].text = 'Mình đã nhận được tài liệu. Hẹn bạn lúc 9 giờ sáng mai nhé.';
  for(const [filter,expected] of [['recovered','Bản gốc'],['missing','Thiếu bản gốc'],['preview','Xem trước']]) {
    await page.locator('#recall-filter').selectOption(filter);
    assert.equal(await page.locator('.card').count(),1);
    assert((await page.locator('.card').innerText()).includes(expected));
  }
  pass('all recall status filters');
  await page.locator('#recall-filter').selectOption('all');
  await page.locator('.view-options summary').click();
  assert((await page.locator('.conversation-label').allTextContents()).some(label=>label==='Nhóm: Lớp SE · Dữ liệu thử'));
  await page.locator('#conversation-filter').selectOption('group-4');
  assert.equal(await page.locator('.card').count(),1);
  assert.equal(await page.locator('.message-links a').getAttribute('href'),'https://example.org/document');
  await page.locator('#date-from').fill('2026-12-04T06:00');
  await page.locator('#date-to').fill('2026-12-04T06:00');
  assert.equal(await page.locator('.card').count(),1,'Inclusive Vietnam wall-clock range in UTC browser');
  await page.locator('#date-from').fill('2026-12-04T06:01');
  assert.equal(await page.locator('.card').count(),0);
  assert((await page.locator('#filter-note').textContent()).includes('phải trước'));
  await page.locator('#reset-filters').click();
  await page.locator('#content-filter').selectOption('link');
  assert.equal(await page.locator('.card').count(),1);
  await page.locator('#reset-filters').click();
  await page.locator('#layout-filter').selectOption('grid');
  await page.locator('#group-filter').selectOption('conversation');
  assert.equal(await page.locator('.cards.layout-grid').count(),2);
  assert((await page.locator('.group-heading').allTextContents()).includes('Nhóm: Lớp SE · Dữ liệu thử'));
  await page.locator('#layout-filter').selectOption('compact');
  assert.equal(await page.locator('.cards.layout-compact').count(),2);
  await page.locator('#layout-filter').selectOption('list');
  await page.locator('#group-filter').selectOption('');
  await page.locator('.view-options summary').click();
  pass('group identity, safe links, Vietnam date boundaries, invalid interval, layouts and grouping');
  await page.locator('#recall-filter').selectOption('all');
  await page.locator('#query').fill('Minh An');
  assert.equal(await page.locator('.card').count(),1);
  await page.locator('[data-copy]').click();
  assert((await page.evaluate(()=>navigator.clipboard.readText())).includes('Mình đã nhận được tài liệu'));
  await page.locator('#clear').click();
  assert.equal(await page.locator('.card').count(),3);
  pass('search, clear and copy');
  await page.locator('#theme').click();
  assert.equal(await page.locator('html').getAttribute('data-theme'),'dark');
  await page.reload();await page.waitForFunction(()=>document.querySelectorAll('.card').length===3);
  await page.waitForFunction(()=>document.querySelector('#list').getAttribute('aria-busy')==='false');
  assert.equal(await page.locator('html').getAttribute('data-theme'),'dark');
  await page.locator('#auto').uncheck();
  pass('dark theme persists after reload');
  if(process.env.ZCAP_UI_SCREENSHOTS) {
    await fs.mkdir(process.env.ZCAP_UI_SCREENSHOTS,{recursive:true});
    await page.screenshot({path:path.join(process.env.ZCAP_UI_SCREENSHOTS,'zalo-recall-dark-demo.png'),fullPage:true});
    await page.locator('#theme').click();
    await page.screenshot({path:path.join(process.env.ZCAP_UI_SCREENSHOTS,'dashboard-public.png'),fullPage:true});
    await page.locator('#theme').click();
  }
  await page.locator('[data-tab=archive]').click();await page.waitForSelector('.card');
  assert.equal(await page.locator('.card a').count(),0);
  await page.locator('#query').fill('slow');await page.locator('#query').press('Enter');
  await page.locator('#query').fill('latest');await page.locator('#query').press('Enter');
  await page.waitForFunction(()=>document.querySelector('.message')?.textContent==='latest');
  await page.waitForTimeout(450);
  assert.equal(await page.locator('.message').textContent(),'latest');
  pass('unsafe media URL rejected; older search cannot overwrite new search');
  fail=true;await page.locator('#refresh').click();await page.locator('#error').waitFor({state:'visible'});
  assert((await page.locator('#status-text').innerText()).includes('Không nhận được'));
  fail=false;await page.locator('#retry').click();await page.locator('#error').waitFor({state:'hidden'});
  pass('visible request errors and successful retry');
  connection={transport:'mitm',state:'connected',capturedThisRun:0,httpsResponses:24,decodedFrames:0};
  await page.locator('#refresh').click();await page.waitForFunction(()=>document.querySelector('#status-text').textContent.includes('Kết nối sẵn sàng'));
  assert((await page.locator('#status-text').textContent()).includes('Chưa nhận được tin'));
  pass('proxy readiness is distinct from message capture');
  const unreadBeforeNew=Number(await page.locator('#unread-count').textContent());
  events.push({at:timestamp,type:'DIFF_RECALL',items:[{msgId:'31',fromName:'Sticker fixture',ts:timestamp,recovered:true,text:'{"id":46669,"catId":11984,"type":7}',media:'/cache?f=fixture-sticker.webp',mediaKind:'sticker'},{msgId:'32',fromName:'Photo fixture',ts:timestamp,recovered:true,text:'',media:'media/photo.png',mediaKind:'image'}]});
  await page.locator('[data-tab=recall]').click();
  await page.waitForSelector('.message-media.sticker img');
  assert.equal(await page.locator('.message-media img').count(),2);
  assert.equal(await page.locator('.message-media.sticker img').getAttribute('src'),origin+'/cache?f=fixture-sticker.webp');
  assert(!(await page.locator('#list').innerText()).includes('catId'));
  assert.equal(await page.locator('.card').filter({has:page.locator('.sticker')}).locator('[data-copy]').count(),0);
  pass('images and stickers render without technical metadata or a metadata copy button');
  assert.equal(await page.locator('.new-badge').count(),unreadBeforeNew+2);
  await page.locator('#mark-all-read').click();await page.waitForFunction(()=>document.querySelectorAll('.new-badge').length===0);
  assert.equal(await page.locator('.new-badge').count(),0);
  assert.equal(await page.locator('#unread-count').isVisible(),false);
  await page.locator('#refresh').click();
  await page.waitForFunction(()=>document.querySelector('#list').getAttribute('aria-busy')==='false');
  assert.equal(await page.locator('.new-badge').count(),0);
  pass('new arrivals get unread badges; mark all stays read after refresh');
  await page.locator('[data-tab=media]').click();await page.waitForFunction(()=>document.querySelectorAll('.media-cell').length===2);
  await page.locator('#load-more').click();await page.waitForFunction(()=>document.querySelectorAll('.media-cell').length===3);
  assert.equal(await page.locator('#more').isVisible(),false);
  assert((await page.locator('.media-context').allTextContents()).some(text=>text.includes('Nhóm: Lớp SE') && text.includes('Đã lưu trên máy')));
  assert((await page.locator('.media-cell .chat-location.unknown').count())>0);
  pass('media browsing, conversation attribution, saved copy status and load more');
  await page.locator('[data-tab=files]').click();
  await page.waitForFunction(()=>document.querySelectorAll('.file-row').length===2);
  assert((await page.locator('.file-row').first().innerText()).includes('Nhóm: Lớp SE · Dữ liệu thử'));
  assert((await page.locator('.file-row').last().innerText()).includes('Chưa rõ chat'));
  pass('shared files show matched conversation or explicit unknown location');
  historyTest=true;
  await page.locator('[data-tab=history]').click();
  await page.waitForFunction(()=>document.querySelector('#list').textContent.includes('Đang chờ phiên Zalo'));
  assert.equal(await page.locator('#history-key-input').count(),0,'No manual key prompt');
  historyReady=true;
  await page.evaluate(()=>load({automatic:true}));
  assert.equal(await page.locator('#list .file-row').count(),1,'History retries even when archive revision stays unchanged');
  assert((await page.locator('#list .file-row').innerText()).includes('Nhóm: Lớp SE · Dữ liệu thử'));
  assert((await page.locator('#list .file-row').innerText()).includes('ID: group-4'));
  assert.equal(historyRequests,2);
  assert.equal(await page.evaluate(()=>window.fixtureInjected),undefined);
  assert(await page.evaluate(()=>document.documentElement.scrollWidth<=window.innerWidth),'History fits mobile viewport');
  pass('history opens automatically, waits without a key form, and retries with unchanged archive revision');
  historyTest=false;
  await page.locator('[data-tab=recall]').click();await page.waitForSelector('.card');
  await page.waitForFunction(()=>document.querySelector('#list').getAttribute('aria-busy')==='false');
  await page.locator('#theme').click();
  for(const width of [320,375,768,1440]) {
    await page.setViewportSize({width,height:1000});
    assert(await page.evaluate(()=>document.documentElement.scrollWidth<=window.innerWidth),`Horizontal overflow at ${width}px`);
  }
  await page.locator('.view-options summary').click();
  for(const width of [320,375,768,1440]) {
    await page.setViewportSize({width,height:1000});
    assert(await page.evaluate(()=>document.documentElement.scrollWidth<=window.innerWidth),`Filter controls overflow at ${width}px`);
  }
  if(process.env.ZCAP_UI_SCREENSHOTS) await page.screenshot({path:path.join(process.env.ZCAP_UI_SCREENSHOTS,'zalo-recall-filters-demo.png'),fullPage:true});
  await page.locator('.view-options summary').click();
  pass('no horizontal overflow, including expanded filters, at 320, 375, 768 and 1440 pixels');
  await page.setViewportSize({width:1440,height:1000});
  // Verify recallReason badge, real Zalo reaction emojis (:o -> 😮, :-(( -> 😢), editHistory toggle, and Activity modal (with XSS escaping & responsive widths)
  events[0].recallReason = 'delete_everyone';
  events[0].items[0].recallReason = 'delete_everyone';
  events[0].items[0].reactions = [{icon:'/-heart',count:2,users:['Minh An']},{icon:':o',count:1,users:['Gia Linh']},{icon:':-((',count:1,users:['Bạn']}];
  events[0].items[0].editHistory = [{at:timestamp-7200000,content:'Bản gốc trước khi sửa '+attack}];
  await page.locator('#refresh').click();
  await page.waitForSelector('.reaction-chip');
  const firstCard = page.locator('[data-msg-id="11"]');
  const firstCardText = await firstCard.innerText();
  assert(firstCardText.includes('Admin xóa'), 'Recall reason badge should render');
  assert(firstCardText.includes('❤️ 2') && firstCardText.includes('😮 1') && firstCardText.includes('😢 1'), 'Zalo rIcon codes must map to real emojis');
  await firstCard.locator('.edit-history summary').click();
  assert((await firstCard.locator('.edit-history').innerText()).includes('Bản gốc trước khi sửa'));
  await page.locator('#open-activity').click();
  await page.locator('#activity-dialog').waitFor({state:'visible'});
  await page.waitForFunction(()=>document.querySelector('#activity-summary').textContent.includes('Hook v12'));
  const actText = await page.locator('#activity-dialog').innerText();
  assert(actText.includes('😮 1') && actText.includes('Đổi tên nhóm') && actText.includes('CTRL_PUSH_REACT'), 'Activity dialog must render reactions, group controls, and protocol flows');
  assert.equal(await page.evaluate(()=>window.fixtureInjected),undefined,'XSS in reactions/editHistory/activity must remain escaped');
  for(const width of [320,375,768,1440]) {
    await page.setViewportSize({width,height:1000});
    assert(await page.evaluate(()=>document.documentElement.scrollWidth<=window.innerWidth),`Activity dialog overflow at ${width}px`);
  }
  await page.locator('#activity-close').click();
  await page.setViewportSize({width:1440,height:1000});
  pass('recall reason badges, real Zalo reaction emojis, edit history and activity modal work safely across viewports');
  if(process.env.ZCAP_UI_SCREENSHOTS) await page.screenshot({path:path.join(process.env.ZCAP_UI_SCREENSHOTS,'zalo-recall-light-demo.png'),fullPage:true});
  await page.setViewportSize({width:375,height:900});
  if(process.env.ZCAP_UI_SCREENSHOTS) await page.screenshot({path:path.join(process.env.ZCAP_UI_SCREENSHOTS,'zalo-recall-mobile-demo.png'),fullPage:true});
  await page.keyboard.press('Tab');
  assert(await page.evaluate(()=>document.activeElement!==document.body));
  assert.deepEqual(errors,[]);
  pass('keyboard focus and no browser script errors');
  await context.close();
  console.log(`${passed} browser checks passed (synthetic fixtures).`);
} finally {await browser?.close();await new Promise(resolve=>server.close(resolve));}
