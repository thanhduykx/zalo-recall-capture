// Copyright (c) Thanh Duy-Steve Author (@thanhduykx) - original contributions. https://github.com/thanhduykx
import {Worker} from 'node:worker_threads';

let worker = null, nextId = 0, busy = false;
const queue = [], jobs = new Map(), inflight = new Map();
export function isJxl(file){return /\.jxl$/i.test(file);}
function startWorker(){
  if(worker)return;
  const active=new Worker(new URL('./jxl-worker.mjs',import.meta.url));worker=active;
  function fail(error){if(worker!==active)return;worker=null;busy=false;for(const job of jobs.values())job.reject(error);jobs.clear();queue.length=0;}
  active.on('error',fail);active.on('exit',code=>fail(new Error('Image worker stopped: '+code)));
  active.on('message',reply=>{const job=jobs.get(reply.id);if(!job)return;jobs.delete(reply.id);busy=false;reply.error?job.reject(new Error(reply.error)):job.resolve(reply.path);if(queue.length)dispatch();else active.unref();});
}
function dispatch(){
  if(busy || !queue.length)return;startWorker();busy=true;worker.ref();worker.postMessage(queue.shift());
}
export function jxlToPng(absPath,cacheDir,maxW){
  const key=JSON.stringify([absPath,cacheDir,maxW]);if(inflight.has(key))return inflight.get(key);
  if(jobs.size>=32)return Promise.reject(new Error('Image queue is full; retry shortly'));
  const promise=new Promise((resolve,reject)=>{const id=++nextId;jobs.set(id,{resolve,reject});queue.push({id,absPath,cacheDir,maxW});dispatch();});
  inflight.set(key,promise);promise.finally(()=>inflight.delete(key)).catch(()=>{});return promise;
}
