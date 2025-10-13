// Copyright (c) Thanh Duy-Steve Author (@thanhduykx) - original contributions. https://github.com/thanhduykx
// Run with Node and a local Playwright installation (NODE_PATH works too).
import assert from 'node:assert/strict'
import { spawn } from 'node:child_process'
import { randomInt } from 'node:crypto'
import { createRequire } from 'node:module'
import { fileURLToPath } from 'node:url'

const { chromium } = createRequire(import.meta.url)('playwright')
const port = randomInt(20000, 45000)
const origin = 'http://127.0.0.1:' + port
const assets = new Set(['/', '/style.css', '/app.mjs', '/query.mjs', '/sample.mjs', '/parser.mjs'])

// Wait for this process to bind, never navigate to an unrelated listener.
function ready(server) {
  return new Promise((resolve, reject) => {
    const timeout = setTimeout(() => reject(new Error('Viewer startup timed out')), 10000).unref()
    server.once('error', reject)
    server.once('exit', code => reject(new Error('Viewer exited: ' + code)))
    let output = ''
    server.stdout.on('data', chunk => {
      output += chunk
      if (output.includes('Offline viewer: ' + origin)) {
        clearTimeout(timeout)
        resolve()
      }
    })
  })
}

async function checkDesktop(page) {
  // Left, top, right, bottom in CSS pixels, per REFERENCE.md.
  const bounds = {
    '.rail': [0, 0, 70, 900],
    '.titlebar': [70, 0, 1440, 32],
    '.sidebar': [70, 32, 414, 900],
    '.search': [70, 32, 414, 96],
    '.filters': [70, 96, 414, 128],
    '#conversations': [70, 128, 414, 900],
    '.workspace': [414.8, 32, 1440, 900],
    '.workspace-header': [414.8, 32, 1440, 100],
  }
  let maxDelta = 0
  for (const [selector, expected] of Object.entries(bounds)) {
    const edges = await page.locator(selector).evaluate(el => {
      const { left, top, right, bottom } = el.getBoundingClientRect()
      return [left, top, right, bottom]
    })
    const delta = Math.max(...edges.map((edge, i) => Math.abs(edge - expected[i])))
    assert.ok(delta <= 1, selector + ': ' + edges + ' vs ' + expected)
    maxDelta = Math.max(maxDelta, delta)
  }
  console.log('32 desktop edges checked; maximum delta:', maxDelta.toFixed(2), 'CSS px')
}

async function checkLayout(page) {
  const failures = await page.evaluate(() => {
    const failed = []
    for (const element of document.querySelectorAll('html, .shell, .sidebar, .workspace, .messages, .message, .pager')) {
      if (element.scrollWidth > element.clientWidth + 1) failed.push(element.className || element.tagName)
    }
    const filterBox = document.querySelector('.filters').getBoundingClientRect()
    const filterControls = ['#mode', '#sort', '#resetFilters'].map(id => document.querySelector(id).getBoundingClientRect())
    for (let i = 0; i < filterControls.length; i++) {
      const box = filterControls[i]
      if (box.left < filterBox.left || box.right > filterBox.right || (i && box.left < filterControls[i - 1].right)) {
        failed.push('filter containment')
      }
    }
    if (document.documentElement.scrollHeight > innerHeight + 1) failed.push('page height')
    for (const selector of ['#search', '#mode', '#sort', '#resetFilters', '#title', 'label[for=file]', '#example', '.messages', '.pager', '#pageChoice']) {
      const box = document.querySelector(selector).getBoundingClientRect()
      if (!box.width || !box.height || box.left < -1 || box.top < -1 ||
          box.right > innerWidth + 1 || box.bottom > innerHeight + 1) failed.push(selector)
    }
    return failed
  })
  assert.deepEqual(failures, [], 'Overflow or inaccessible controls: ' + failures.join(', '))
}

const custom = {
  format: 'recall-offline-v1',
  messages: Array.from({ length: 31 }, (_, i) => ({
    id: 'test-' + i,
    conversation: i === 0 ? 'Nhóm thử' : 'Kho phụ',
    author: i === 0 ? '<b>Mây</b>' : 'Lá',
    text: i === 0 ? '<b>Điểm hẹn</b> & https://example.invalid/' + 'x'.repeat(400) : 'Thử ' + i,
    timestamp: new Date(Date.UTC(2026, 5, 12, 3, 0, 30 - i)).toISOString(),
    recalled: i === 0,
  })),
}

async function exercise(page) {
  const el = selector => page.locator(selector)
  const rows = el('.messages .message')
  const status = el('#status')
  const upload = data => el('#file').setInputFiles({
    name: 'example.json', mimeType: 'application/json', buffer: Buffer.from(JSON.stringify(data)),
  })
  const focused = () => page.evaluate(() => document.activeElement.id)
  await page.goto(origin + '/')
  await rows.first().waitFor()
  assert.equal(await status.getAttribute('role'), 'status')
  assert.equal(await rows.count(), 12)
  assert.ok(await el('#pageChoice').isDisabled())
  const initial = await el('#title').evaluate(title => {
    const avatar = getComputedStyle(title, '::before')
    return [avatar.content, avatar.width, avatar.height]
  })
  assert.match(initial[0], /R/)
  assert.deepEqual(initial.slice(1), ['48px', '48px'])
  if (page.viewportSize().width === 1440) await checkDesktop(page)
  await checkLayout(page)
  const unlinked = { ...custom.messages[0], conversation: null, text: 'Đã gửi hồ sơ' }
  await upload({ ...custom, messages: [unlinked, custom.messages[1]] })
  const unknown = page.getByRole('button', { name: 'Chưa xác định hội thoại', exact: true })
  await unknown.click()
  assert.equal(await el('#title').textContent(), 'Chưa xác định hội thoại')
  assert.equal(await rows.count(), 1)
  assert.equal(await rows.locator('.body-text').textContent(), 'Đã gửi hồ sơ')
  await el('#search').fill('da gui ho so')
  assert.equal(await rows.locator('.body-text').textContent(), 'Đã gửi hồ sơ')
  await el('#example').click()
  assert.equal(await rows.count(), 12)

  await el('#theme').press('Enter')
  assert.equal(await el('html').getAttribute('data-theme'), 'dark')
  assert.equal(await el('#theme').getAttribute('aria-pressed'), 'true')
  await page.keyboard.press('Tab')
  assert.equal(await focused(), 'search')
  await page.keyboard.type('cong')
  assert.equal(await rows.count(), 2)
  assert.deepEqual(await rows.locator('.body-text mark').allTextContents(), ['cổng', 'cổng', 'cổng'])
  await page.keyboard.press('Tab')
  assert.equal(await focused(), 'clearSearch')
  await page.keyboard.press('Tab')
  assert.equal(await focused(), 'mode')
  await page.keyboard.press('ArrowDown')
  assert.equal(await el('#mode').inputValue(), 'recalled')
  assert.equal(await rows.count(), 1)
  assert.match(await rows.first().textContent(), /cổng phía đông/)
  await page.keyboard.press('Shift+Tab')
  await page.keyboard.press('Enter')
  assert.equal(await focused(), 'search')
  assert.equal(await el('#search').inputValue(), '')
  assert.equal(await rows.count(), 3)
  await page.getByRole('button', { name: 'Nhóm mô phỏng', exact: true }).press('Enter')
  assert.equal(await el('#conversations [aria-current=true]').textContent(), 'Nhóm mô phỏng')
  assert.equal(await rows.count(), 1)
  await el('#search').fill('zzz123')
  assert.equal(await rows.count(), 0)
  assert.ok(await el('.empty').isVisible())

  await upload(custom)
  await status.filter({ hasText: /Đã mở 31 tin.*example\.json/ }).waitFor()
  assert.ok(await el('#closeArchive').isVisible())
  assert.equal(await el('#mode').inputValue(), 'all')
  assert.equal(await el('#search').inputValue(), '')
  assert.equal(await rows.count(), 30)
  assert.equal(await rows.first().locator('.body-text').textContent(), custom.messages[0].text)
  assert.equal(await rows.first().locator('strong').textContent(), custom.messages[0].author)
  assert.equal(await rows.locator('b, a').count(), 0)
  assert.equal(await el('#file').evaluate(input => input.files.length), 0)
  assert.ok(await el('#previous').isDisabled())
  await checkLayout(page)
  await el('#next').press('Enter')
  assert.equal(await el('#pageChoice').inputValue(), '2')
  assert.equal(await focused(), 'previous')
  assert.equal(await rows.count(), 1)
  assert.ok(await el('#next').isDisabled())
  assert.equal(await rows.locator('.body-text').textContent(), 'Thử 30')
  await el('#previous').press('Enter')
  assert.equal(await focused(), 'next')
  await el('#next').press('Enter')
  await el('#sort').selectOption('oldest')
  assert.equal(await el('#page').textContent(), '1 / 2')
  assert.equal(await rows.first().locator('.body-text').textContent(), 'Thử 30')
  await el('#search').fill('thu 29')
  assert.equal(await rows.count(), 1)
  await page.getByRole('button', { name: 'Kho phụ', exact: true }).press('Enter')
  await el('#resetFilters').press('Enter')
  assert.equal(await focused(), 'search')
  assert.equal(await el('#sort').inputValue(), 'newest')
  assert.equal(await el('#conversations [aria-current=true]').textContent(), 'Tất cả hội thoại')
  assert.equal(await rows.count(), 30)

  await el('#search').fill('diem hen may nhom')
  assert.equal(await rows.count(), 1)
  assert.deepEqual(await rows.locator('strong mark').allTextContents(), ['Mây'])
  assert.deepEqual(await rows.locator('span mark').allTextContents(), ['Nhóm'])
  assert.deepEqual(await rows.locator('.body-text mark').allTextContents(), ['Điểm', 'hẹn'])
  assert.equal(await rows.locator('.body-text').textContent(), custom.messages[0].text)
  assert.equal(await rows.locator('b, a').count(), 0)
  await el('#search').fill('diem hen')
  await upload({ ...custom, messages: [{ ...custom.messages[0], recalled: 'true' }] })
  await status.filter({ hasText: /Không mở được tệp/ }).waitFor()
  assert.equal(await el('#search').inputValue(), 'diem hen')
  assert.equal(await rows.locator('.body-text').textContent(), custom.messages[0].text)
  assert.match(await status.textContent(), /Kho đang xem không bị thay đổi: example\.json/)
  await el('#file').setInputFiles({
    name: 'invalid-utf8.json', mimeType: 'application/json', buffer: Buffer.from([0xc3, 0x28]),
  })
  await status.filter({ hasText: /UTF-8/ }).waitFor()
  assert.equal(await rows.count(), 1)
  await upload({ ...custom, messages: [] })
  await status.filter({ hasText: /Đã mở 0 tin/ }).waitFor()
  assert.equal(await el('.empty').textContent(), 'Kho này chưa có tin nhắn.')
  await el('#closeArchive').press('Enter')
  assert.equal(await focused(), 'file')
  assert.ok(await el('#closeArchive').isHidden())
  assert.match(await el('.empty').textContent(), /Hãy mở tệp JSON/)
  await checkLayout(page)
  assert.deepEqual(await page.evaluate(async () => [
    localStorage.length, sessionStorage.length, (await indexedDB.databases()).length,
  ]), [0, 0, 0])
  await el('#example').press('Enter')
  assert.equal(await rows.count(), 12)
  assert.equal(await el('#search').inputValue(), '')
  await el('#theme').press('Enter')
  assert.equal(await el('html').getAttribute('data-theme'), 'light')
  // Hold one synthetic read, then finish it after closing the current archive.
  await upload(custom)
  await status.filter({ hasText: /Đã mở 31 tin/ }).waitFor()
  const pendingRead = await page.evaluateHandle(() => {
    const read = Blob.prototype.arrayBuffer
    let release, signalReady
    const gate = new Promise(resolve => { release = resolve })
    const ready = new Promise(resolve => { signalReady = resolve })
    File.prototype.arrayBuffer = async function() {
      const bytes = await read.call(this)
      signalReady()
      await gate
      return bytes
    }
    return { release, ready }
  })
  await upload({ ...custom, messages: [custom.messages[0]] })
  await status.filter({ hasText: /Đang kiểm tra/ }).waitFor()
  await pendingRead.evaluate(handle => handle.ready)
  await el('#closeArchive').press('Enter')
  await pendingRead.evaluate(async handle => {
    handle.release()
    await new Promise(resolve => setTimeout(resolve, 0))
    delete File.prototype.arrayBuffer
  })
  await pendingRead.dispose()
  assert.equal(await rows.count(), 0)
  assert.match(await status.textContent(), /Đã đóng kho/)
  await upload(custom)
  await status.filter({ hasText: /Đã mở 31 tin/ }).waitFor()

  await upload({ ...custom, messages: [
    { ...custom.messages[0], timestamp: '2026-06-12T17:00:00Z', text: 'Nửa đêm' },
    { ...custom.messages[1], timestamp: '2026-06-12T16:59:59.999Z', text: 'Trước nửa đêm' },
  ] })
  await status.filter({ hasText: /Đã mở 2 tin/ }).waitFor()
  await el('#dateOptions summary').press('Enter')
  await el('#dateFrom').fill('2026-06-13')
  await el('#dateTo').fill('2026-06-13')
  assert.match(await el('#datesLabel').textContent(), /13\/06\/2026/)
  assert.equal(await rows.count(), 1)
  assert.equal(await rows.locator('.body-text').textContent(), 'Nửa đêm')
  await el('#dateTo').fill('2026-06-12')
  assert.match(await el('#dateError').textContent(), /Vẫn giữ/)
  assert.equal(await rows.count(), 1)
  assert.equal(await el('#dateTo').getAttribute('aria-invalid'), 'true')
  for (const id of ['#dateFrom', '#dateTo']) {
    const box = await el(id).boundingBox()
    assert.ok(box && box.width > 0 && box.x >= 0 && box.x + box.width <= page.viewportSize().width)
  }
  await el('#resetFilters').press('Enter')
  assert.equal(await el('#dateFrom').inputValue(), '')
  assert.equal(await el('#dateError').textContent(), '')
  assert.equal(await rows.count(), 2)
  await el('#dateOptions summary').press('Enter')

  if (page.viewportSize().width === 1440) {
    const large = { format: custom.format, messages: Array.from({ length: 2000 }, (_, i) => ({
      ...custom.messages[i % 2],
      id: 'large-' + i,
      timestamp: new Date(Date.UTC(2026, 5, 12, 0, i)).toISOString(),
      text: i === 1234 ? 'Đúng tin cần tìm: Hải đăng' : 'Tin mẫu ' + i,
    })) }
    await upload(large)
    await status.filter({ hasText: /Đã mở 2000 tin/ }).waitFor()
    assert.equal(await el('#page').textContent(), '1 / 67')
    const pageChoice = page.getByRole('combobox', { name: 'Chọn trang' })
    assert.equal(await pageChoice.locator('option').count(), 67)
    await pageChoice.selectOption('34')
    assert.equal(await el('#page').textContent(), '34 / 67')
    assert.equal(await rows.first().locator('.body-text').textContent(), 'Tin mẫu 1009')
    await pageChoice.press('End')
    assert.equal(await pageChoice.inputValue(), '67')
    assert.equal(await el('#page').textContent(), '67 / 67')
    assert.equal(await rows.count(), 20)
    await pageChoice.press('Home')
    assert.equal(await el('#page').textContent(), '1 / 67')
    await pageChoice.selectOption('67')
    await el('#search').fill('hai dang')
    assert.ok(await pageChoice.isDisabled())
    assert.equal(await pageChoice.inputValue(), '1')
    assert.equal(await el('#page').textContent(), '1 / 1')
    assert.equal(await rows.count(), 1)
    assert.match(await rows.locator('.body-text').textContent(), /Hải đăng/)
    assert.deepEqual(await rows.locator('.body-text mark').allTextContents(), ['Hải', 'đăng'])
    await el('#clearSearch').press('Enter')
    assert.equal(await rows.locator('mark').count(), 0)
    console.log('PASS 2,000 rows: direct jump, Home/End, 20 remaining rows, accentless search')
  }
}

async function verify(browser, viewport) {
  const context = await browser.newContext({ viewport, serviceWorkers: 'block', timezoneId: 'America/Los_Angeles' })
  const failures = []
  let loaded = false
  try {
    await context.route('**/*', route => {
      const req = route.request()
      const url = new URL(req.url())
      if (loaded || url.origin !== origin || !assets.has(url.pathname) || url.search || req.method() !== 'GET') {
        failures.push('Unexpected browser request: ' + req.method() + ' ' + url.origin)
        return route.abort()
      }
      return route.continue()
    })
    await context.routeWebSocket('**/*', socket => {
      failures.push('Unexpected WebSocket')
      return socket.close()
    })
    const page = await context.newPage()
    page.setDefaultTimeout(5000)
    page.on('pageerror', error => failures.push(error.message))
    page.on('load', () => { loaded = true })
    await exercise(page)
    loaded = false
    await page.reload()
    assert.equal(await page.locator('.messages .message').count(), 12)
    assert.equal(await page.getByText(custom.messages[0].text).count(), 0)
    assert.deepEqual(failures, [])
    console.log('PASS', viewport.width + 'x' + viewport.height, 'keyboard, filters, sorting, dates, paging, UTF-8, close, stale import, layout, local-only')
  } finally {
    await context.close()
  }
}

const server = spawn(process.execPath, [fileURLToPath(new URL('../serve.mjs', import.meta.url))], {
  env: { ...process.env, OFFLINE_VIEWER_PORT: String(port) },
  windowsHide: true, stdio: ['ignore', 'pipe', 'inherit'],
})
try {
  await ready(server)
  const browser = await chromium.launch({
    channel: 'msedge', headless: true,
    args: ['--disable-background-networking', '--host-resolver-rules=MAP * ~NOTFOUND, EXCLUDE 127.0.0.1'],
  })
  try {
    await verify(browser, { width: 1440, height: 900 })
    await verify(browser, { width: 620, height: 540 })
    await verify(browser, { width: 360, height: 640 })
  } finally {
    await browser.close()
  }
} finally {
  server.kill()
}
