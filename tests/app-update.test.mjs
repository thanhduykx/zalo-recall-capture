// Copyright (c) Thanh Duy-Steve Author (@thanhduykx) - original contributions. https://github.com/thanhduykx
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import {execFileSync,spawnSync} from 'node:child_process';
import {
  UpdateError,
  inspectUpdate,
  applyFastForward,
  readDesktopSettings,
  sameRepositoryPath,
  writeUpdateState,
  readUpdateState,
  appendUpdateLog,
} from '../app-update.mjs';
const repoRoot = path.resolve(path.dirname(new URL(import.meta.url).pathname.replace(/^\/([A-Za-z]:)/, '$1')), '..');
test('checked update fast-forwards a clean main, preserves data and refuses local modifications',async()=>{
  const root=await fs.mkdtemp(path.join(os.tmpdir(),'zcap-update-fixture-'));
  const source=path.join(root,'source'),client=path.join(root,'client');
  const git=(cwd,...args)=>execFileSync('git',['-C',cwd,...args],{encoding:'utf8',stdio:['ignore','pipe','pipe']}).trim();
  const identity=cwd=>{git(cwd,'config','user.name','Synthetic Fixture');git(cwd,'config','user.email','fixture@example.test');};
  try{
    await fs.mkdir(source);git(source,'init','-b','main');identity(source);
    await fs.writeFile(path.join(source,'.gitignore'),'data/\n');await fs.writeFile(path.join(source,'app.txt'),'version one');git(source,'add','.');git(source,'commit','-m','synthetic initial');
    execFileSync('git',['clone',source,client],{stdio:'ignore'});identity(client);
    await fs.mkdir(path.join(client,'data'));await fs.writeFile(path.join(client,'data','fixture.txt'),'private local fixture');
    await fs.writeFile(path.join(source,'app.txt'),'version two');git(source,'commit','-am','synthetic update');
    const check=await inspectUpdate(client,{fetch:true,source});assert.equal(check.available,true);assert.equal(check.behind,1);
    await assert.rejects(applyFastForward(client,'0'.repeat(40),{source}),/thay đổi/);
    const applied=await applyFastForward(client,check.target,{source});
    assert.deepEqual(applied,{updated:true,before:applied.before,after:check.target,depsChanged:false});
    assert.equal(await fs.readFile(path.join(client,'app.txt'),'utf8'),'version two');
    assert.equal(await fs.readFile(path.join(client,'data','fixture.txt'),'utf8'),'private local fixture');
    assert.equal((await inspectUpdate(client,{fetch:true,source})).available,false);
    // Dependency change in package.json reports depsChanged: true.
    await fs.writeFile(path.join(source,'package.json'),'{"name":"fixture","dependencies":{"pkg":"1.0.0"}}\n');
    git(source,'add','package.json');git(source,'commit','-m','synthetic deps update');
    const depCheck=await inspectUpdate(client,{fetch:true,source});
    const depApplied=await applyFastForward(client,depCheck.target,{source});
    assert.equal(depApplied.updated,true);
    assert.equal(depApplied.depsChanged,true);
    // Unrelated local edits and extra files do not block an update and survive it.
    await fs.writeFile(path.join(client,'.gitignore'),'data/\nlocal/\n');await fs.writeFile(path.join(client,'notes.md'),'my notes');
    await fs.writeFile(path.join(source,'app.txt'),'version three');git(source,'commit','-am','synthetic second update');
    const unrelated=await inspectUpdate(client,{fetch:true,source});await applyFastForward(client,unrelated.target,{source});
    assert.equal(await fs.readFile(path.join(client,'app.txt'),'utf8'),'version three');
    assert.equal(await fs.readFile(path.join(client,'.gitignore'),'utf8'),'data/\nlocal/\n');
    assert.equal(await fs.readFile(path.join(client,'notes.md'),'utf8'),'my notes');
    // Edited or untracked files that the new version also ships must never be overwritten.
    await fs.writeFile(path.join(source,'app.txt'),'version four');await fs.writeFile(path.join(source,'notes.md'),'shipped notes');
    git(source,'add','.');git(source,'commit','-m','synthetic overlapping update');
    await assert.rejects(inspectUpdate(client,{fetch:true,source}),/ghi đè.*notes\.md/);
    await fs.writeFile(path.join(client,'app.txt'),'local change');
    await assert.rejects(inspectUpdate(client,{fetch:true,source}),/ghi đè.*app\.txt/);
    git(client,'add','app.txt');git(client,'commit','-m','synthetic local commit');await assert.rejects(inspectUpdate(client,{fetch:true,source}),/commit riêng/);
  }finally{
    const resolved=await fs.realpath(root);
    assert.equal(path.dirname(resolved).toLowerCase(),(await fs.realpath(os.tmpdir())).toLowerCase());
    assert(path.basename(resolved).startsWith('zcap-update-fixture-'));
    await fs.rm(resolved,{recursive:true,force:true});
  }
});

test('UpdateError name, UTF-8 BOM desktop-settings parsing, repo path comparison, state and logging',async()=>{
  const err=new UpdateError('test msg');
  assert.equal(err.name,'UpdateError');
  assert.ok(err instanceof UpdateError);
  if(process.platform==='win32'){
    assert.equal(sameRepositoryPath('C:\\Work\\ZaloRecall','c:\\work\\zaloRecall'),true);
  }
  const root=await fs.mkdtemp(path.join(os.tmpdir(),'zcap-update-bom-'));
  try{
    await assert.rejects(readDesktopSettings(root),e=>e instanceof UpdateError&&/desktop-settings\.json/.test(e.message));
    await fs.mkdir(path.join(root,'data'),{recursive:true});
    await fs.writeFile(path.join(root,'data','desktop-settings.json'),'\uFEFF{"zaloExe":"C:\\\\Fake\\\\Zalo.exe","viewerPort":9333,"transport":"pipe"}','utf8');
    const cfg=await readDesktopSettings(root);
    assert.equal(cfg.viewerPort,9333);
    assert.equal(cfg.zaloExe,'C:\\Fake\\Zalo.exe');
    await fs.writeFile(path.join(root,'data','desktop-settings.json'),'{bad','utf8');
    await assert.rejects(readDesktopSettings(root),e=>e instanceof UpdateError&&/không hợp lệ/.test(e.message));
    await writeUpdateState(root,{phase:'installing',message:'Đang thử…'});
    assert.equal((await readUpdateState(root)).phase,'installing');
    await appendUpdateLog(root,'diagnostic entry one');
    const logText=await fs.readFile(path.join(root,'data','app-update.log'),'utf8');
    assert.match(logText,/diagnostic entry one/);
  }finally{
    await fs.rm(root,{recursive:true,force:true});
  }
});

test('update-worker parses BOM settings and propagates UpdateError and log entries',async()=>{
  const root=await fs.mkdtemp(path.join(os.tmpdir(),'zcap-worker-e2e-'));
  try{
    await fs.mkdir(path.join(root,'data'),{recursive:true});
    await fs.copyFile(path.join(repoRoot,'app-update.mjs'),path.join(root,'app-update.mjs'));
    await fs.copyFile(path.join(repoRoot,'update-worker.mjs'),path.join(root,'update-worker.mjs'));
    await fs.writeFile(
      path.join(root,'data','desktop-settings.json'),
      '\uFEFF'+JSON.stringify({zaloExe:path.join(root,'missing-Zalo.exe'),viewerPort:9333,transport:'pipe'}),
      'utf8',
    );
    const run=spawnSync(process.execPath,[path.join(root,'update-worker.mjs'),'0'.repeat(40),'9333'],{cwd:root,encoding:'utf8'});
    assert.equal(run.status,1);
    const state=await readUpdateState(root);
    assert.equal(state.phase,'error');
    assert.match(state.message,/Không tìm thấy tệp Zalo\.exe/);
    assert.doesNotMatch(state.message,/Chưa hoàn tất cập nhật\. Dữ liệu trong data/);
    const logText=await fs.readFile(path.join(root,'data','app-update.log'),'utf8');
    assert.match(logText,/\[step=config\] UpdateError:/);
  }finally{
    await fs.rm(root,{recursive:true,force:true});
  }
});
