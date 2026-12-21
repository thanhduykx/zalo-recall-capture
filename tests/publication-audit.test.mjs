// Copyright (c) Thanh Duy-Steve Author (@thanhduykx) - original contributions. https://github.com/thanhduykx
import test from 'node:test';
import assert from 'node:assert/strict';
import {publicationFindings} from '../publication-audit.mjs';
test('publication guard catches runtime data and secrets without echoing matched values',()=>{
  const privateHeader=['-----BEGIN ','PRIVATE KEY-----'].join('');
  const findings=publicationFindings('data/messages.jsonl',privateHeader);
  assert(findings.some(item=>item.rule==='runtime-data-file'));
  assert(findings.some(item=>item.rule==='private-key'));
  assert(!JSON.stringify(findings).includes(privateHeader));
  assert(publicationFindings('local.env','C:'+String.fromCharCode(92)+'Users'+String.fromCharCode(92)+'ExampleUser'+String.fromCharCode(92)+'project').length);
  assert(publicationFindings('backup.pfx','').some(item=>item.rule==='private-or-runtime-file'));
  assert.deepEqual(publicationFindings('data/messages.example.jsonl','{"content":"Synthetic fixture"}'),[]);
  assert.deepEqual(publicationFindings('requirements-mitm.txt','mitmproxy==12.3.1'),[]);
});
