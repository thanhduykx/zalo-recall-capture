import assert from 'node:assert/strict';
import test from 'node:test';
import fs from 'node:fs';
import vm from 'node:vm';

test('records an already recalled message by ID when history is first loaded', () => {
  const records = [];
  const store = {
    getState: () => ({ conversations: { alls: { '42': { messages: [
      { msgId: '1001', msgType: 20, message: 'Tin nhắn đã được thu hồi' },
      { msgId: '1002', msgType: 1, message: 'existing plaintext fixture', fromUid: '7' },
    ] } } } }),
    subscribe() {}, dispatch() {},
  };
  const document = { body: {}, querySelectorAll: () => [{ '__reactFiber$fixture': { memoizedProps: { store } } }] };
  const context = { document, location: { href: 'file:///fixture/index.html' }, window: { __zcap: raw => records.push(JSON.parse(raw)) }, setTimeout() {}, setInterval() {}, MutationObserver: class { observe() {} } };
  vm.runInNewContext(fs.readFileSync(new URL('../hook.js', import.meta.url), 'utf8'), context);
  const history = records.filter(record => record.kind === 'recall');
  assert.equal(history.length, 1);
  assert.equal(history[0].data.type, 'HISTORY_RECALL');
  assert.deepEqual(history[0].data.msgIds, ['1001']);
  assert.equal(records.filter(record => record.kind === 'msg').length, 1);
  assert(!history[0].data.originalText, 'A recall placeholder is not an original');
});
test('captures a resolved sticker component asset for an ID-only sticker message',()=>{
  const records=[],timers=[];
  const store={getState:()=>({conversations:{alls:{'42':{messages:[{msgId:'55',msgType:4,message:{id:7,catId:9},fromUid:'8'}]}}}}),subscribe(){},dispatch(){}};
  const root={'__reactFiber$fixture':{memoizedProps:{store}}};
  const sticker={'__reactFiber$fixture':{memoizedProps:{sticker:{id:7,stickerWebpUrl:'https://sticker.zdn.vn/fixture.webp'}}}};
  const document={body:{},querySelectorAll:selector=>selector==='*'?[root]:selector==='[class*="sticker"]'?[sticker]:[]};
  const context={document,location:{href:'file:///fixture/index.html'},window:{__zcap:raw=>records.push(JSON.parse(raw))},setTimeout(callback){timers.push(callback);return 1;},setInterval(){},MutationObserver:class{observe(){}}};
  vm.runInNewContext(fs.readFileSync(new URL('../hook.js',import.meta.url),'utf8'),context);
  for(const callback of timers.slice())callback();
  const rendered=records.find(record=>record.kind==='msg'&&record.data.media?.url);
  assert.equal(rendered?.data.msgId,'55');
  assert.equal(rendered?.data.media.url,'https://sticker.zdn.vn/fixture.webp');
});
