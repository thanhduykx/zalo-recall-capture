import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import {execFileSync} from 'node:child_process';
import {inspectUpdate,applyFastForward} from '../app-update.mjs';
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
    await applyFastForward(client,check.target,{source});
    assert.equal(await fs.readFile(path.join(client,'app.txt'),'utf8'),'version two');
    assert.equal(await fs.readFile(path.join(client,'data','fixture.txt'),'utf8'),'private local fixture');
    assert.equal((await inspectUpdate(client,{fetch:true,source})).available,false);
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
