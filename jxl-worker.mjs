// Copyright (c) Thanh Duy-Steve Author (@thanhduykx) - original contributions. https://github.com/thanhduykx
import {parentPort} from 'node:worker_threads';
import {jxlToPng} from './jxl-codec.mjs';
parentPort.on('message',async({id,absPath,cacheDir,maxW})=>{
  try{parentPort.postMessage({id,path:await jxlToPng(absPath,cacheDir,maxW)});}
  catch{parentPort.postMessage({id,error:'Không giải mã được ảnh. Hãy thử lại.'});}
});
