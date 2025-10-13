// Copyright (c) Thanh Duy-Steve Author (@thanhduykx) - original contributions. https://github.com/thanhduykx
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import path from 'node:path';
import os from 'node:os';
import {createHash} from 'node:crypto';
import {jxlToPng} from '../jxl.mjs';

test('image worker coalesces concurrent requests and returns disk-cached thumbnails',async()=>{
  const directory=await fs.mkdtemp(path.join(os.tmpdir(),'zcap-worker-test-'));
  try{
    const source=path.join(directory,'synthetic.jxl');await fs.writeFile(source,'synthetic input, codec bypassed by the cache');
    const stat=await fs.stat(source),key=createHash('sha1').update(source+'|'+stat.mtimeMs+'|480').digest('hex');
    const cached=path.join(directory,key+'.png');await fs.writeFile(cached,'synthetic cached image');
    const first=jxlToPng(source,directory,480),second=jxlToPng(source,directory,480);assert.equal(first,second);assert.equal(await first,cached);
    await assert.rejects(jxlToPng(path.join(directory,'missing.jxl'),directory,480));
    assert.equal(await jxlToPng(source,directory,480),cached,'worker continues after a failed request');
  }finally{assert(path.dirname(directory)===os.tmpdir() && path.basename(directory).startsWith('zcap-worker-test-'));await fs.rm(directory,{recursive:true,force:true});}
});
