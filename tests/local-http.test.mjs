// Copyright (c) Thanh Duy-Steve Author (@thanhduykx) - original contributions. https://github.com/thanhduykx
import test from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import {protectLocalHandler,boundedInteger} from '../local-http.mjs';
test('local archive rejects foreign hosts, origins, writes and malformed paths without crashing',async()=>{
  const server=http.createServer(protectLocalHandler(async(request,response)=>{response.end('fixture');}));
  await new Promise(resolve=>server.listen(0,'127.0.0.1',resolve));
  const port=server.address().port;
  const request=(path='/',headers={},method='GET')=>new Promise((resolve,reject)=>{const req=http.request({host:'127.0.0.1',port,path,headers,method},res=>{res.resume();res.on('end',()=>resolve({status:res.statusCode,cache:res.headers['cache-control']}));});req.on('error',reject);req.end();});
  try {
    assert.equal((await request('/api/search',{Host:`attacker.example:${port}`})).status,403);
    assert.equal((await request('/',{Origin:'https://attacker.example'})).status,403);
    assert.equal((await request('/',{'Sec-Fetch-Site':'cross-site'})).status,403);
    assert.equal((await request('/media/%ZZ')).status,400);
    assert.equal((await request('/',{},'POST')).status,405);
    assert.equal((await request('/',{Origin:`http://localhost:${port}`})).status,200);
    assert.deepEqual(await request(),{status:200,cache:'no-store'});
  } finally {await new Promise(resolve=>server.close(resolve));}
});
test('pagination ignores negatives, fractions and infinity and caps excessive limits',()=>{
  for(const value of ['-5','1.5','Infinity','bad'])assert.equal(boundedInteger(value,120,500),120);
  assert.equal(boundedInteger('999999',120,500),500);
  assert.equal(boundedInteger('0',0,500),0);
});
test('update POST accepts only the explicit route with local Origin and JSON content type',async()=>{
  const server=http.createServer(protectLocalHandler(async(req,res)=>res.end('ok'),{postPaths:['/api/update/check']}));
  await new Promise(resolve=>server.listen(0,'127.0.0.1',resolve));const port=server.address().port;
  const send=headers=>new Promise((resolve,reject)=>{const req=http.request({host:'127.0.0.1',port,path:'/api/update/check',method:'POST',headers},res=>{res.resume();res.on('end',()=>resolve(res.statusCode));});req.on('error',reject);req.end('{}');});
  try{
    assert.equal(await send({'Content-Type':'application/json'}),403);
    assert.equal(await send({Origin:`http://127.0.0.1:${port}`,'Content-Type':'text/plain'}),403);
    assert.equal(await send({Origin:'https://foreign.example','Content-Type':'application/json'}),403);
    assert.equal(await send({Origin:`http://127.0.0.1:${port}`,'Content-Type':'application/json'}),200);
    assert.equal(await send({Origin:`http://127.0.0.1:${port}`,'Content-Type':'application/json; charset=utf-8'}),200);
  }finally{await new Promise(resolve=>server.close(resolve));}
});
test('cross-site image access is limited to one tokenized media route and Zalo origins',async()=>{
  const token='a'.repeat(64),mediaPath=`/inline-media/${token}/image.webp`;
  const server=http.createServer(protectLocalHandler(async(req,res)=>res.end('image'),{allowCrossSiteGet:req=>req.url===mediaPath}));
  await new Promise(resolve=>server.listen(0,'127.0.0.1',resolve));const port=server.address().port;
  const get=(path,headers={})=>new Promise((resolve,reject)=>{const req=http.request({host:'127.0.0.1',port,path,headers},res=>{res.resume();res.on('end',()=>resolve(res.statusCode));});req.on('error',reject);req.end();});
  try{
    assert.equal(await get(mediaPath,{'Sec-Fetch-Site':'cross-site',Origin:'https://chat.zalo.me'}),200);
    assert.equal(await get(mediaPath,{'Sec-Fetch-Site':'cross-site',Origin:'https://evil.example'}),403);
    assert.equal(await get(`/inline-media/${'b'.repeat(64)}/image.webp`,{'Sec-Fetch-Site':'cross-site',Origin:'https://chat.zalo.me'}),403);
    assert.equal(await get('/api/search',{'Sec-Fetch-Site':'cross-site',Origin:'https://chat.zalo.me'}),403);
  }finally{await new Promise(resolve=>server.close(resolve));}
});
