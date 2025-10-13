// Copyright (c) Thanh Duy-Steve Author (@thanhduykx) - original contributions. https://github.com/thanhduykx
import test from 'node:test';
import assert from 'node:assert/strict';
import {timestampMs,sentTime,recallTimeline,newestFirst} from '../message-time.mjs';
test('seconds, milliseconds and numeric strings share the same time scale',()=>{
  assert.equal(timestampMs('1796399200'),1796399200000);
  assert.equal(timestampMs('1796399200000'),1796399200000);
  for(const value of [null,'',0,-1,Infinity,true,{},'invalid',1796399200000000])assert.equal(timestampMs(value),null);
  const sorted=newestFirst([{ts:1796399200},{ts:'1796399199000'},{ts:'1796399201000'},{ts:null}],r=>r.ts);
  assert.deepEqual(sorted.map(r=>r.ts),['1796399201000',1796399200,'1796399199000',null]);
});
test('history load time is never treated as send or recall time',()=>{
  assert.equal(sentTime({ts:0,full:{serverTime:'1796399200000',localDttm:1796400000000}}),1796399200000);
  assert.equal(sentTime({capturedAt:1796400000000,full:{localDttm:1796400000000}}),null);
  const history={type:'HISTORY_RECALL',at:1796400000000,items:[{ts:1796300000000}]};
  assert.equal(recallTimeline(history).timelineAt,1796300000000);
  assert.equal(recallTimeline({...history,items:[]}).timelineAt,null);
  const live={type:'DIFF_RECALL',at:1796399200000,items:[{ts:1796200000000}]};
  assert.deepEqual(recallTimeline(live),{timelineAt:1796399200000,timeKind:'observed-recall'});
  assert.deepEqual(newestFirst([history,live],r=>recallTimeline(r).timelineAt),[live,history]);
});
test('equal timestamps retain stable order and unknown history goes last',()=>{
  const rows=[{id:'a',at:1796399200000},{id:'unknown'},{id:'b',at:1796399200000}];
  assert.deepEqual(newestFirst(rows,r=>r.at).map(r=>r.id),['a','b','unknown']);
});
