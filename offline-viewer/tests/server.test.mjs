// Copyright (c) Thanh Duy-Steve Author (@thanhduykx) - original contributions. https://github.com/thanhduykx
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { spawn } from 'node:child_process'
import { once } from 'node:events'
import { createServer } from 'node:net'
import { request } from 'node:http'
import { fileURLToPath } from 'node:url'

test('offline serving is loopback-only and exposes exactly the listed static resources', { timeout: 15000 }, async t => {
  const reservation = createServer()
  reservation.listen(0, '127.0.0.1')
  await once(reservation, 'listening')
  const { port } = reservation.address()
  await new Promise((resolve, reject) => reservation.close(error => error ? reject(error) : resolve()))
  const child = spawn(process.execPath, [fileURLToPath(new URL('../serve.mjs', import.meta.url))], {
    windowsHide: true,
    env: { ...process.env, OFFLINE_VIEWER_PORT: String(port) },
    stdio: ['ignore', 'pipe', 'pipe'],
  })
  t.after(async () => {
    if (child.exitCode === null && child.signalCode === null) {
      const exit = once(child, 'exit')
      child.kill()
      await exit
    }
  })
  await new Promise((resolve, reject) => {
    let output = ''
    const timer = setTimeout(() => reject(new Error('Offline server startup timed out')), 5000)
    const finish = (error) => { clearTimeout(timer); error ? reject(error) : resolve() }
    child.once('error', finish)
    child.once('exit', code => finish(new Error(`Offline server exited before ready: ${code}`)))
    child.stdout.on('data', chunk => {
      output += chunk
      if (output.includes(`http://127.0.0.1:${port}`)) finish()
    })
  })
  const get = (path, options = {}) => new Promise((resolve, reject) => {
    const req = request({ hostname: '127.0.0.1', port, path, ...options }, res => {
      const data = []
      res.on('data', chunk => data.push(chunk))
      res.on('end', () => resolve({ status: res.statusCode, headers: res.headers, data: Buffer.concat(data) }))
      res.on('error', reject)
    })
    req.on('error', reject)
    req.end()
  })
  const index = await get('/')
  assert.equal(index.status, 200)
  assert.match(index.data.toString(), /id="messages"/)
  assert.match(index.headers['content-security-policy'], /connect-src 'none'/)
  assert.equal(index.headers['cache-control'], 'no-store')
  for (const asset of ['/style.css', '/app.mjs', '/parser.mjs', '/query.mjs', '/sample.mjs']) {
    const response = await get(asset, { method: 'HEAD' })
    assert.equal(response.status, 200, asset)
    assert.equal(response.data.length, 0)
  }
  assert.equal((await get('/data/messages.example.jsonl')).status, 404)
  assert.equal((await get('/capture-agent.mjs')).status, 404)
  assert.equal((await get('/?unexpected=1')).status, 404)
  assert.equal((await get('/', { headers: { Host: 'example.invalid' } })).status, 403)
  assert.equal((await get('/', { method: 'POST' })).status, 405)
})
