// Copyright (c) Thanh Duy-Steve Author (@thanhduykx) - original contributions. https://github.com/thanhduykx
// Synthetic CDP peer. This is not a Zalo binary or evidence of version support.
import fs from 'node:fs';
if (process.argv.some(value => /--remote-debugging-port|--remote-allow-origins|--blocked-pipe/.test(value))) {
  console.error('[zpc] refusing to start, disallowed switch: test switch');
  process.exit(2);
}
const input = fs.createReadStream(null, { fd: 3 });
const output = fs.createWriteStream(null, { fd: 4 });
let buffer = '';
input.on('data', chunk => {
  buffer += chunk.toString();
  let end;
  while ((end = buffer.indexOf('\0')) >= 0) {
    const command = JSON.parse(buffer.slice(0, end));
    buffer = buffer.slice(end + 1);
    if (command.method === 'Fixture.timeout') continue;
    let result = {};
    if (command.method === 'Browser.getVersion') result = { userAgent: process.argv.includes('--bad-identity') ? 'Chrome' : 'Zalo/fixture' };
    if (command.method === 'Target.attachToTarget') result = { sessionId: command.params.targetId };
    if (command.method === 'Fixture.echo') result = command.params;
    output.write(JSON.stringify({ id: command.id, result }) + '\0');
    if (command.method === 'Runtime.enable') output.write(JSON.stringify({ sessionId: command.sessionId, method: 'Runtime.bindingCalled', params: { name: '__zcap', payload: '{}' } }) + '\0');
  }
});
