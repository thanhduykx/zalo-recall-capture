// Copyright (c) Thanh Duy-Steve Author (@thanhduykx) - original contributions. https://github.com/thanhduykx
import { parseArchiveBytes, MAX_ARCHIVE_BYTES } from './parser.mjs'
import { createMessageQuery, highlightRanges, searchTerms } from './query.mjs'
import { sampleMessages } from './sample.mjs'

const byId = id => document.getElementById(id)
const messages = byId('messages'), conversations = byId('conversations')
const search = byId('search'), mode = byId('mode'), file = byId('file')
const status = byId('status'), sort = byId('sort'), closeArchive = byId('closeArchive')
const date = new Intl.DateTimeFormat('vi-VN', { dateStyle: 'short', timeStyle: 'short', timeZone: 'Asia/Ho_Chi_Minh' })
let data = sampleMessages, conversation = '', page = 1, request = 0
let activeButton, archiveName = ''
let query = createMessageQuery(data), from = '', to = ''
const dateFrom = byId('dateFrom'), dateTo = byId('dateTo'), dateError = byId('dateError')
const shortDay = value => value ? value.split('-').reverse().join('/') : '…'
const initial = name => name === null ? '?' : Array.from(name)[0]?.toLocaleUpperCase('vi') || 'R'
const threadLabel = name => name === null ? 'Chưa xác định hội thoại' : name || 'Tất cả hội thoại'

function element(tag, className, content) {
  const el = document.createElement(tag)
  if (className) el.className = className
  if (content !== undefined) el.textContent = content
  return el
}
function withHighlights(el, value, terms) {
  let offset = 0
  for (const [start, end] of highlightRanges(value, terms)) {
    if (start > offset) el.append(document.createTextNode(value.slice(offset, start)))
    el.append(element('mark', '', value.slice(start, end)))
    offset = end
  }
  if (offset < value.length) el.append(document.createTextNode(value.slice(offset)))
  return el
}

function renderConversations() {
  activeButton = undefined
  const names = [...new Set(data.map(row => row.conversation))].sort((a, b) =>
    a === null ? 1 : b === null ? -1 : a.localeCompare(b, 'vi'))
  conversations.replaceChildren(...['', ...names].map(name => {
    const button = element('button', 'conversation', threadLabel(name))
    button.type = 'button'
    button.title = button.textContent
    button.dataset.initial = initial(name)
    button.conversationName = name
    button.addEventListener('click', () => {
      conversation = name
      filter()
    })
    return button
  }))
}
function render() {
  const result = query({ search: search.value, conversation, mode: mode.value, sort: sort.value, from, to, page })
  if (activeButton?.conversationName !== conversation) {
    activeButton?.removeAttribute('aria-current')
    activeButton = [...conversations.children].find(button => button.conversationName === conversation)
    activeButton?.setAttribute('aria-current', 'true')
  }
  page = result.page
  const title = byId('title')
  title.textContent = threadLabel(conversation)
  title.title = title.textContent
  title.dataset.initial = initial(conversation)
  byId('count').textContent = `${result.total} tin phù hợp`
  reflectPage(result.page, result.pages)
  byId('previous').disabled = result.page <= 1
  byId('next').disabled = result.page >= result.pages
  byId('clearSearch').disabled = !search.value
  reflectFilters()
  messages.scrollTop = 0
  if (!result.rows.length) {
    const empty = data.length ? 'Không có tin nhắn phù hợp.' :
      closeArchive.hidden ? 'Hãy mở tệp JSON hoặc chọn dữ liệu mẫu.' : 'Kho này chưa có tin nhắn.'
    messages.replaceChildren(element('li', 'empty', empty))
    return
  }
  const terms = searchTerms(search.value)
  const rows = result.rows.map(row => {
    const item = element('li', 'message')
    const heading = element('div', 'meta')
    heading.append(
      withHighlights(element('strong'), row.author, terms),
      row.conversation === null ? element('span', 'badge', threadLabel(null)) :
        withHighlights(element('span'), row.conversation, terms),
    )
    const time = element('time', '', date.format(new Date(row.timestamp)))
    time.dateTime = row.timestamp
    heading.append(time)
    if (row.recalled) heading.append(element('span', 'badge', 'Đã thu hồi'))
    item.append(heading, withHighlights(element('p', 'body-text'), row.text, terms))
    return item
  })
  messages.replaceChildren(...rows)
}
function reflectFilters() {
  byId('resetFilters').disabled = !search.value && conversation === '' && mode.value === 'all' &&
    sort.value === 'newest' && !from && !to && !dateError.textContent
  byId('datesLabel').textContent = from || to ? `Lọc ngày: ${shortDay(from)} – ${shortDay(to)}` : 'Lọc ngày'
}
function setDateError(message) {
  dateError.textContent = message
  for (const input of [dateFrom, dateTo]) {
    if (message) input.setAttribute('aria-invalid', 'true')
    else input.removeAttribute('aria-invalid')
  }
}
function applyDates() {
  const start = dateFrom.value, end = dateTo.value
  if (!dateFrom.validity.valid || !dateTo.validity.valid || (start && end && start > end)) {
    setDateError('Khoảng ngày chưa hợp lệ. Vẫn giữ bộ lọc ngày trước đó.')
    reflectFilters()
    return
  }
  from = start
  to = end
  setDateError('')
  filter()
}
function clearFilters() {
  search.value = ''
  mode.value = 'all'
  sort.value = 'newest'
  dateFrom.value = dateTo.value = from = to = ''
  setDateError('')
  conversation = ''
  page = 1
}
function swapData(next, feedback, name = '') {
  data = next
  query = createMessageQuery(next)
  byId('dateOptions').open = false
  archiveName = name
  clearFilters()
  status.textContent = feedback
  closeArchive.hidden = !name
  renderConversations()
  render()
}
function filter() { page = 1; render() }
search.addEventListener('input', filter)
byId('clearSearch').addEventListener('click', () => {
  search.value = ''
  filter()
  search.focus()
})
mode.addEventListener('change', filter)
sort.addEventListener('change', filter)
dateFrom.addEventListener('change', applyDates)
dateTo.addEventListener('change', applyDates)
byId('resetFilters').addEventListener('click', () => {
  clearFilters()
  render()
  search.focus()
})
closeArchive.addEventListener('click', () => {
  request++
  file.value = ''
  swapData([], 'Đã đóng kho. Tệp gốc không bị thay đổi.')
  file.focus()
})
const previous = byId('previous'), next = byId('next'), pageChoice = byId('pageChoice')
function reflectPage(current, total) {
  const indicator = byId('page')
  const text = `${current} / ${total}`
  if (indicator.textContent !== text) indicator.textContent = text
  if (pageChoice.options.length !== total) {
    pageChoice.replaceChildren(...Array.from({ length: total }, (_, i) => {
      const option = element('option', '', `${i + 1} / ${total}`)
      option.value = String(i + 1)
      return option
    }))
  }
  pageChoice.value = String(current)
  pageChoice.disabled = total === 1
}
pageChoice.addEventListener('change', () => {
  page = Number(pageChoice.value)
  render()
})
function turnPage(event, delta, alternate) {
  const button = event.currentTarget
  const wasFocused = document.activeElement === button
  page += delta
  render()
  if (wasFocused && button.disabled) alternate.focus()
}
previous.addEventListener('click', event => turnPage(event, -1, next))
next.addEventListener('click', event => turnPage(event, 1, previous))
byId('theme').addEventListener('click', event => {
  const dark = document.documentElement.dataset.theme !== 'dark'
  document.documentElement.dataset.theme = dark ? 'dark' : 'light'
  event.currentTarget.setAttribute('aria-pressed', dark ? 'true' : 'false')
  event.currentTarget.textContent = dark ? 'Sáng' : 'Tối'
})
byId('example').addEventListener('click', () => {
  request++
  file.value = ''
  swapData(sampleMessages, 'Đang xem dữ liệu mẫu được tạo sẵn.')
})
file.addEventListener('change', async () => {
  const selected = file.files?.[0]
  if (!selected) return
  const attempt = ++request
  file.value = ''
  status.textContent = 'Đang kiểm tra tệp JSON…'
  try {
    if (selected.size > MAX_ARCHIVE_BYTES) throw new Error('Tệp lớn hơn 2 MiB.')
    const bytes = await selected.arrayBuffer().catch(() => { throw new Error('Không đọc được nội dung tệp.') })
    if (attempt !== request) return
    const imported = parseArchiveBytes(bytes)
    swapData(imported, `Đã mở ${imported.length} tin trong bộ nhớ: ${selected.name}`, selected.name)
  } catch (error) {
    if (attempt === request) status.textContent = `Không mở được tệp. ${error.message} ${archiveName ? 'Kho đang xem không bị thay đổi: ' + archiveName : 'Dữ liệu đang xem không bị thay đổi.'}`
  }
})
renderConversations()
render()
