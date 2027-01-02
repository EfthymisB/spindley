import { chromium } from 'playwright-core'
import { createHmac, randomUUID } from 'node:crypto'
import assert from 'node:assert/strict'

const origin = process.argv[2]
assert.match(origin, /^http:\/\/127\.0\.0\.1:\d+$/)
const browser = await chromium.launch({ channel: process.env.CHAT_BROWSER || 'msedge', headless: true,
  args: ['--use-fake-ui-for-media-stream', '--use-fake-device-for-media-stream=device-count=3'] })
const password = randomUUID()
const errors = []
async function open (vendor) {
  const context = await browser.newContext({ viewport: { width: 1440, height: 960 } })
  await context.route('**/*', route => {
    const url = new URL(route.request().url())
    return url.origin === origin || url.protocol === 'blob:' ? route.continue() : route.abort()
  })
  if (vendor) await context.addInitScript(vendor => Object.defineProperty(navigator, 'vendor', { value: vendor }), vendor)
  await context.addInitScript(relay => {
    // Exercise WebRTC with synthetic hardware and host candidates only, or with TURN_URL set, the relay only.
    window.connections = []
    window.RTCPeerConnection = class extends window.RTCPeerConnection {
      constructor (options) {
        if (Boolean(options.iceServers?.length) !== relay) throw new Error('Unexpected ICE services')
        // Like a phone on a network where finding every route takes long
        if (window.slowNetwork) options.iceServers = [...options.iceServers, { urls: 'stun:192.0.2.1:3478' }]
        super(relay ? { ...options, iceTransportPolicy: 'relay' } : options)
        window.connections.push(this)
      }
    }
    const devices = navigator.mediaDevices
    const getStream = devices.getUserMedia.bind(devices)
    window.tracks = []
    devices.getUserMedia = async options => {
      // Phones held upright give a tall picture.
      if (options.video && innerWidth <= 768) options.video = { width: 360, height: 640 }
      const stream = await getStream(options)
      window.tracks.push(...stream.getTracks())
      return stream
    }
  }, Boolean(process.env.TURN_URL))
  const page = await context.newPage()
  page.setDefaultTimeout(10000)
  page.on('pageerror', e => { errors.push(e.message); console.error('Page error', e.message.slice(0, 140)) })
  page.on('response', r => {
    if (r.status() >= 400) console.error(r.status(), new URL(r.url()).pathname)
  })
  await page.goto(origin)
  // The intro covers the page and leaves by itself
  const intro = page.locator('.spindley-intro')
  await intro.waitFor()
  assert.ok(await intro.locator('img').first().evaluate(image => image.decode().then(() => image.naturalWidth > 0)))
  await intro.waitFor({ state: 'detached' })
  return page
}

// The whole window is on the smallest phone, or can be scrolled to, and nothing sticks out of it
async function fitsPhone (page, selector) {
  const size = page.viewportSize()
  await page.setViewportSize({ width: 320, height: 568 })
  assert.deepEqual(await page.locator(selector).evaluate(node => {
    const { left, right, top, bottom } = node.getBoundingClientRect()
    return [left > 0, right < innerWidth, top >= 0, bottom <= innerHeight, node.scrollWidth <= node.clientWidth]
  }), Array(5).fill(true), selector + ' does not fit a phone')
  await page.setViewportSize(size)
}

async function register (name) {
  const page = await open()
  await page.setViewportSize({ width: 390, height: 844 })
  await page.getByRole('button', { name: 'Show password' }).click()
  await page.getByRole('button', { name: 'Hide password' }).click()
  assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth))
  await page.setViewportSize({ width: 1440, height: 960 })
  await page.locator('.link-button').click()
  await page.getByPlaceholder('Username').fill(name)
  await page.getByPlaceholder('Invitation code').fill(process.env['TEST_INVITE_' + name])
  await page.getByPlaceholder('Email').fill(name + '@test.invalid')
  await page.locator('input[type=password]').fill(password)
  await page.locator('form button[type=submit]').click()
  await page.locator('.word-text').first().waitFor()
  const words = await page.locator('.word-text').allTextContents()
  assert.equal(words.length, 24)
  await fitsPhone(page, '.recovery-phrase-modal')
  await page.locator('.continue-button').click()
  await page.locator('.verification-input').fill(words.join(' '))
  await page.locator('.verify-button').click()
  await page.locator('.skip-button').click()
  await page.getByTitle('New chat').waitFor()
  const session = (await page.context().cookies()).find(cookie => cookie.name === '__Host-chat')
  assert.ok(session?.httpOnly && session.secure && session.sameSite === 'Strict')
  assert.equal(await page.evaluate(() => localStorage.getItem('token')), null)
  console.log('Registered', name)
  return { page, words }
}

// The list of chats, or one of the two screens that open from it. On a phone an open chat hides it.
async function openTab (page, name) {
  const back = page.getByRole('button', { name: 'Back to chats' })
  if (await back.count()) await back.click()
  if (name !== 'Rooms') await page.getByTitle({ People: 'New chat', You: 'Your profile and settings' }[name]).click()
}
const createRoom = async page => {
  await openTab(page, 'People')
  await page.getByTitle('Create a Room').click()
}

// The code an authenticator app shows
async function totp (secret) {
  const bits = [...secret].map(c => 'ABCDEFGHIJKLMNOPQRSTUVWXYZ234567'.indexOf(c).toString(2).padStart(5, '0')).join('')
  const key = Buffer.from(bits.match(/.{8}/g).map(byte => parseInt(byte, 2)))
  const counter = Buffer.alloc(8)
  counter.writeBigUInt64BE(BigInt(Math.floor(Date.now() / 30000)))
  const hash = createHmac('sha1', key).update(counter).digest()
  const start = hash.at(-1) & 15
  return String((hash.readUInt32BE(start) & 0x7fffffff) % 1000000).padStart(6, '0')
}

async function enter (page) {
  await page.locator('.room-item').filter({ hasText: 'family' }).click()
  const box = page.locator('textarea:visible').first()
  await box.waitFor()
  assert.ok((await box.boundingBox()).height > 30, 'Message box collapsed')
}
try {
  const { page: alice } = await register('alice')
  await alice.setViewportSize({ width: 390, height: 844 })
  // A phone starts with the list of chats
  assert.ok(await alice.locator('.welcome-page').isHidden())
  await alice.getByText('No chats yet').waitFor()
  await alice.getByTitle('Spindley home').waitFor()
  assert.match(await alice.locator('.app-version').innerText(), /^Version \S+$/)
  await openTab(alice, 'People')
  await alice.getByLabel('Search people').fill('unlisted')
  await alice.getByText('No matching people').waitFor()
  await openTab(alice, 'Rooms')
  await alice.setViewportSize({ width: 1440, height: 960 })
  await alice.getByRole('button', { name: 'Find people' }).click()
  await alice.getByLabel('Search people').fill('')
  await openTab(alice, 'You')
  await alice.locator('.app-version').waitFor()
  await alice.getByTitle('View Roadmap').click()
  await alice.locator('.roadmap-date').first().waitFor()
  const dates = await alice.locator('.roadmap-date').allTextContents()
  assert.ok(dates.length > 1)
  assert.deepEqual(dates, [...dates].sort((a, b) => Date.parse(b) - Date.parse(a)))
  await alice.locator('.roadmap-content').getByText('Sign out on all devices', { exact: true }).waitFor()
  await alice.getByLabel('Search the roadmap').fill('star #50')
  await alice.locator('.roadmap-content').getByRole('link', { name: 'Issue #50' }).waitFor()
  assert.equal(await alice.locator('.roadmap-date').count(), 1)
  await alice.locator('.roadmap-close').click()
  await alice.setViewportSize({ width: 320, height: 640 })
  const fits = selector => alice.locator(selector).evaluate(node => node.scrollWidth <= node.clientWidth)
  await alice.getByTitle('Privacy & Security FAQ').click()
  assert.ok(await fits('.faq-content'), 'Horizontal overflow in the privacy questions')
  await alice.locator('.faq-close').click()
  await alice.getByTitle('View Roadmap').click()
  await alice.locator('.roadmap-date').first().waitFor()
  assert.ok(await fits('.roadmap-content'), 'Horizontal overflow in the roadmap')
  await alice.getByRole('radio', { name: 'Bugs' }).click()
  await alice.getByText('Nothing found.').waitFor()
  assert.ok(await fits('.roadmap-modal'), 'Horizontal overflow in the roadmap')
  await alice.locator('.roadmap-close').click()
  await alice.setViewportSize({ width: 1440, height: 960 })
  assert.match(await alice.getByTitle('Spindley on GitHub').getAttribute('href'), /^https:\/\/github\.com\//)
  console.log('App Roadmap displayed newest first')
  const { page: bob } = await register('bob')
  await openTab(bob, 'You')
  await bob.getByTitle('Backup encryption keys').click()
  await bob.getByRole('button', { name: 'Recovery phrase' }).click()
  await bob.getByText('Generate new phrase').click()
  await bob.locator('.word-text').first().waitFor()
  const words = await bob.locator('.word-text').allTextContents()
  await bob.locator('.continue-button').click()
  await bob.locator('.verification-input').fill(words.join(' '))
  await bob.locator('.verify-button').click()
  await bob.getByLabel('Account password').fill(password)
  await bob.getByText('Replace recovery phrase').click()
  await bob.getByText(/Recovery phrase updated/).waitFor()
  await bob.locator('.key-backup-modal .modal-close').click()
  await openTab(bob, 'Rooms')
  console.log('Recovery phrase replaced')
  await alice.evaluate(() => localStorage.setItem('chat.peer.1.2', 'OLD TEST FINGERPRINT'))
  let warned = false
  alice.once('dialog', async dialog => {
    warned = dialog.message().includes('OLD TEST FINGERPRINT') && dialog.message().includes('bob')
    await dialog.accept()
  })
  await createRoom(alice)
  assert.ok(await alice.locator('.create-btn').isDisabled())
  await alice.keyboard.press('Escape')
  await alice.getByTitle('Create a Room').click()
  await alice.getByPlaceholder('Group name').fill('family')
  await alice.locator('.user-item-selectable').filter({ hasText: 'bob' }).click()
  for (const width of [1440, 320, 390]) {
    await alice.setViewportSize({ width, height: 800 })
    await alice.locator('.room-dialog').waitFor()
    assert.ok(await alice.locator('.room-dialog').evaluate(dialog =>
      [dialog, dialog.querySelector('form'), dialog.querySelector('.user-list')]
        .every(node => node.scrollWidth <= node.clientWidth)
    ), 'Horizontal overflow in room dialog at ' + width)
  }
  await alice.setViewportSize({ width: 1440, height: 960 })
  const keysReady = alice.waitForResponse(r => r.url().endsWith('/keys') && r.request().method() === 'POST' && r.ok())
  await alice.locator('.create-btn').click()
  await keysReady
  assert.ok(warned, 'Expected a warning about a changed key')
  console.log('Room keys created')
  // Exercise pagination even with a tiny disposable room.
  let releaseHistory
  const pendingHistory = new Promise(resolve => { releaseHistory = resolve })
  await bob.route('**/api/messages?*', async route => {
    const url = new URL(route.request().url())
    if (url.searchParams.has('before')) {
      await pendingHistory
      return route.fulfill({ json: { messages: [], has_more: false } })
    }
    const response = await route.fetch()
    await route.fulfill({ response, json: { ...await response.json(), has_more: true } })
  })
  await enter(bob)
  await bob.getByTitle('Open room sidebar').click()
  await bob.locator('.parse-more-btn:enabled').click()
  await bob.locator('.loading-more').waitFor()
  releaseHistory()
  await bob.locator('.loading-more').waitFor({ state: 'detached' })
  await bob.locator('.parse-more-btn').waitFor({ state: 'detached' })
  await bob.locator('.room-sidebar-close-btn').click()
  await bob.getByTitle('Room settings').click()
  await bob.locator('.leave-room-btn').waitFor()
  assert.equal(await bob.locator('.delete-room-btn, .remove-user-btn, .add-user-toggle-btn').count(), 0)
  await bob.getByLabel('Close settings').click()
  await bob.unroute('**/api/messages?*')
  console.log('History indicator cleared at end of results')
  const text = 'private ' + randomUUID()
  const input = alice.locator('textarea:visible').first()
  await input.fill(text)
  await input.press('Enter')
  await bob.locator('.message-content').getByText(text).first().waitFor()
  const stored = await bob.evaluate(async () => {
    const res = await fetch('/api/messages?room=family', {
      headers: { 'X-Chat-Request': '1' }
    })
    return (await res.json()).messages.filter(m => m.message_type === 'text').map(m => m.content)
  })
  assert.equal(stored.length, 1)
  assert.ok(!stored[0].includes(text))
  await alice.getByTitle('Room settings').click()
  const settings = alice.locator('.room-preferences')
  await settings.getByText('Members (2)').waitFor()
  await settings.getByTitle('Edit name').click()
  await settings.locator('.name-edit-input').press('Escape')
  await settings.locator('.delete-room-btn').click()
  await settings.getByText('Continue').click()
  await settings.getByText('Permanently delete', { exact: true }).waitFor()
  await alice.keyboard.press('Escape')
  await settings.locator('dialog').waitFor({ state: 'hidden' })
  await settings.getByLabel('Close settings').click()
  await alice.getByTitle('Open room sidebar').click()
  for (const side of ['left', 'right']) {
    const divider = alice.locator('.panel-' + side + ' .panel-divider')
    const box = await divider.boundingBox()
    const offset = side === 'left' ? 40 : -40
    await alice.mouse.move(box.x + 5, box.y + 150)
    await alice.mouse.down()
    await alice.mouse.move(box.x + 5 + offset, box.y + 150, { steps: 4 })
    await alice.mouse.up()
    assert.ok(Math.abs((await divider.boundingBox()).x - box.x - offset) < 2)
    await divider.press(side === 'left' ? 'ArrowLeft' : 'ArrowRight')
    assert.ok(Math.abs((await divider.boundingBox()).x - box.x - offset * 0.6) < 2)
  }
  await alice.locator('.room-sidebar-close-btn').click()
  console.log('Panel resizing verified')
  await alice.setViewportSize({ width: 390, height: 844 })
  const roomToggle = alice.getByTitle('Room actions')
  await roomToggle.click()
  const actions = alice.locator('.chat-header-actions')
  await actions.waitFor()
  await alice.getByTitle('Room settings').click()
  await settings.locator('.delete-room-btn').waitFor()
  await settings.locator('summary').first().click()
  assert.ok(await settings.evaluate(panel => panel.scrollWidth <= panel.clientWidth))
  await settings.getByLabel('Close settings').click()
  await roomToggle.click()
  const controls = await actions.boundingBox()
  assert.ok(controls.x >= 0 && controls.x + controls.width <= 390)
  await alice.keyboard.press('Escape')
  await actions.waitFor({ state: 'hidden' })
  await alice.getByLabel('Message options').click()
  const tray = alice.locator('.input-extra-actions-container')
  await tray.waitFor()
  const trayBox = await tray.boundingBox()
  assert.ok(trayBox.y + trayBox.height < (await alice.locator('.input-area').boundingBox()).y)
  assert.ok(trayBox.x >= 0 && trayBox.x + trayBox.width <= 390)
  assert.ok(await alice.evaluate(async () => {
    const sample = document.createElement('div')
    sample.className = 'media-message'
    const image = new Image()
    const canvas = document.createElement('canvas')
    canvas.width = 240
    canvas.height = 1600
    image.src = canvas.toDataURL()
    sample.append(image)
    document.body.append(sample)
    await image.decode()
    const height = image.getBoundingClientRect().height
    sample.remove()
    return height > 0 && height <= Math.min(280, innerHeight * 0.32) + 1
  }))
  await alice.keyboard.press('Escape')
  await tray.waitFor({ state: 'hidden' })
  await alice.locator('.chat-header .room-name').getByText('family').waitFor()
  assert.ok(await alice.evaluate(() => document.documentElement.scrollWidth <= innerWidth))
  await alice.setViewportSize({ width: 1440, height: 960 })
  // Bob's other device says it is an iPhone or Mac
  const device = await open('Apple Computer, Inc.')
  await device.getByPlaceholder('Username').fill('bob')
  await device.locator('input[type=password]').fill(password)
  await device.locator('form button[type=submit]').click()
  await device.locator('.recovery-phrase-textarea').fill(words.join(' '))
  await device.locator('.submit-recovery-button').click()
  await enter(device)
  await device.locator('.message-content').getByText(text).first().waitFor()
  assert.equal(errors.length, 0)
  console.log('Message recovered on a clean device')
  const sameAccount = 'from my other device ' + randomUUID()
  await bob.locator('textarea:visible').first().fill(sameAccount)
  await bob.locator('textarea:visible').first().press('Enter')
  for (const page of [device, bob, alice]) {
    await page.locator('.message-content').getByText(sameAccount).first().waitFor()
  }
  console.log('Message readable at once on all devices of the sender')
  // Alice has the chat open, so nothing in it counts as unread.
  const unread = page => page.evaluate(async () =>
    (await (await fetch('/api/rooms', { headers: { 'X-Chat-Request': '1' } })).json()).rooms[0].unread_count)
  for (let i = 0; i < 20 && await unread(alice); i++) await alice.waitForTimeout(250)
  assert.equal(await unread(alice), 0)
  await alice.locator('.room-item .unread-badge').waitFor({ state: 'detached' })
  console.log('Messages read in an open chat are not counted as unread')
  // Arrow up edits our previous messages, and first moves through the lines of a longer one.
  const field = alice.locator('textarea:visible').first()
  const rows = page => page.locator('.messages .message-container:not([data-message-id^=temp])')
  for (const content of ['edit one', 'edit two\nsecond line', 'edit three']) {
    await field.fill(content)
    await field.press('Enter')
    await rows(alice).filter({ hasText: content.split('\n')[0] }).waitFor()
  }
  const holds = async value => {
    await alice.waitForTimeout(100)
    assert.equal(await field.inputValue(), value)
  }
  await field.fill('a draft')
  await field.press('ArrowUp')
  await holds('a draft')
  await field.fill('')
  await field.press('ArrowUp')
  await holds('edit three')
  await alice.locator('.reply-preview').getByText('Editing message').waitFor()
  await field.press('ArrowUp')
  await holds('edit two\nsecond line')
  await field.press('ArrowUp')
  await holds('edit two\nsecond line')
  await field.press('ArrowUp')
  await holds('edit one')
  // Changes are never dropped without asking.
  const ask = alice.getByRole('dialog', { name: 'Save your changes?' })
  await field.press('End')
  await field.pressSequentially('!')
  await field.press('ArrowUp')
  await ask.waitFor()
  await alice.keyboard.press('Escape')
  await ask.waitFor({ state: 'detached' })
  await holds('edit one!')
  await field.press('ArrowUp')
  await ask.getByRole('button', { name: 'Discard' }).click()
  await holds(text)
  await alice.locator('.reply-preview-close').click()
  await holds('')
  await field.press('ArrowUp')
  await holds('edit three')
  await field.pressSequentially(' changed')
  await field.press('ArrowUp')
  await ask.waitFor()
  await alice.keyboard.press('Enter')
  await bob.locator('.message-content').getByText('edit three changed').waitFor()
  await holds('edit two\nsecond line')
  await alice.locator('.reply-preview-close').click()
  assert.equal(await bob.locator('.message-content').getByText('edit one!').count(), 0)
  console.log('Arrow up edits previous messages and asks about changes')
  // On a phone, slide a message towards the middle to reply to it.
  await bob.setViewportSize({ width: 390, height: 844 })
  const touch = await bob.context().newCDPSession(bob)
  await touch.send('Emulation.setTouchEmulationEnabled', { enabled: true })
  const drag = async (x, y, dx, dy, beforeRelease) => {
    await touch.send('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: [{ x, y }] })
    for (let i = 1; i <= 10; i++) {
      await touch.send('Input.dispatchTouchEvent', { type: 'touchMove', touchPoints: [{ x: x + dx * i / 10, y: y + dy * i / 10 }] })
    }
    await beforeRelease?.()
    await touch.send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] })
    await bob.waitForTimeout(250)
  }
  const slide = async (content, dx, dy = 0, from, beforeRelease) => {
    const row = rows(bob).filter({ hasText: content })
    await row.scrollIntoViewIfNeeded()
    const box = await row.locator('.message').boundingBox()
    const x = from ?? box.x + box.width / 2
    await drag(x, box.y + box.height / 2, dx, dy, beforeRelease)
  }
  const replying = bob.locator('.reply-preview')
  await slide('edit one', 30)
  await slide('edit one', -100)
  await slide('edit one', 20, 120)
  await slide(sameAccount, 100)
  assert.equal(await replying.count(), 0)
  await slide('edit one', 160, 0, undefined, async () => {
    assert.equal(await bob.locator('.swipe-ready').count(), 1)
    assert.ok(await bob.evaluate(() => document.documentElement.scrollWidth <= innerWidth))
  })
  await replying.getByText('Replying to alice').waitFor()
  assert.equal(await bob.locator('.swiping').count(), 0)
  assert.equal(await bob.locator('.sidebar.sidebar-open').count(), 0)
  await replying.getByRole('button').click()
  await slide(sameAccount, -100)
  await replying.getByText('Replying to yourself').waitFor()
  await bob.locator('textarea:visible').first().fill('swiped reply')
  await bob.locator('textarea:visible').first().press('Enter')
  await rows(alice).filter({ hasText: 'swiped reply' }).locator('.message-reply-to').getByText(sameAccount).waitFor()
  assert.equal(await rows(alice).filter({ hasText: 'swiped reply' }).locator('.message-reply-to-header').innerText(), 'bob')
  assert.equal(await rows(bob).filter({ hasText: 'swiped reply' }).locator('.message-reply-to-header').innerText(), 'You')
  // The menu button only shows for the message that is held, until another place is touched
  const menus = bob.locator('.messages .message-container.selected')
  await bob.mouse.move(5, 5)
  await slide('edit one', 0, 0, undefined, async () => {
    await bob.waitForTimeout(500)
    assert.equal(await menus.count(), 1)
  })
  const buttonsShown = () => bob.locator('.messages .message-actions').evaluateAll(all => all.filter(menu => getComputedStyle(menu).opacity === '1').length)
  await bob.waitForTimeout(300)
  assert.equal(await buttonsShown(), 1)
  await slide('edit one', 0, 120)
  await drag(195, 30, 0, 0)
  await bob.waitForTimeout(300)
  assert.equal(await menus.count() + await buttonsShown(), 0)
  // From the edge of the screen it goes back to the list. What was written stays.
  await bob.locator('textarea:visible').first().fill('Half written')
  await slide('edit one', 200, 0, 10)
  await bob.locator('.sidebar.sidebar-open').waitFor()
  await enter(bob)
  assert.equal(await bob.locator('textarea:visible').first().inputValue(), 'Half written')
  await bob.locator('textarea:visible').first().fill('')
  await bob.setViewportSize({ width: 1440, height: 960 })
  console.log('Messages answered by swiping')
  // The box grows with the text, and the message keeps its line breaks.
  const boxHeight = () => field.evaluate(box => box.offsetHeight)
  const oneLine = await boxHeight()
  await field.pressSequentially('first')
  assert.equal(await boxHeight(), oneLine)
  for (const line of ['second', '', 'fourth']) {
    await field.press('Shift+Enter')
    await field.pressSequentially(line)
  }
  assert.ok(await boxHeight() > oneLine * 2)
  assert.ok(await field.evaluate(box => box.scrollHeight <= box.clientHeight), 'The text does not fit')
  const tall = await boxHeight()
  await field.press('Enter')
  const lines = rows(bob).filter({ hasText: 'fourth' }).locator('.message-content')
  await lines.waitFor()
  assert.match(await lines.innerText(), /first\nsecond\n\n+fourth/)
  assert.equal(await boxHeight(), oneLine)
  await field.fill('line\n'.repeat(30))
  assert.ok(await boxHeight() <= 152 && await boxHeight() > tall)
  await field.fill('')
  console.log('Line breaks kept and message box grown')
  // The text is copied as it was written
  await bob.context().grantPermissions(['clipboard-read', 'clipboard-write'])
  await rows(bob).filter({ hasText: 'fourth' }).hover()
  await rows(bob).filter({ hasText: 'fourth' }).getByTitle('Message actions').click()
  await bob.getByRole('button', { name: 'Copy', exact: true }).click()
  await bob.getByText('Message copied').waitFor()
  assert.equal((await bob.evaluate(() => navigator.clipboard.readText())).replaceAll('\r', ''), 'first\nsecond\n\nfourth')
  console.log('Message copied')
  // A long message is collapsed. Opening it keeps the place, closing it keeps it on the screen
  await field.fill('Long story\n' + 'and then\n'.repeat(60) + 'the end')
  await field.press('Enter')
  const story = rows(bob).filter({ hasText: 'Long story' })
  const chat = bob.locator('.messages').first()
  const storyHeight = async () => (await story.boundingBox()).height
  await story.getByRole('button', { name: 'Read more' }).waitFor()
  assert.ok(await storyHeight() < 450)
  const top = () => story.locator('.message').evaluate(message => message.getBoundingClientRect().top)
  await bob.waitForTimeout(300)
  const start = await top()
  await story.getByRole('button', { name: 'Read more' }).click()
  await bob.waitForTimeout(100)
  assert.ok(await storyHeight() > 1000)
  assert.ok(Math.abs(await top() - start) < 2, 'The chat moved when a message was opened')
  await story.getByRole('button', { name: 'Read less' }).click()
  assert.ok(await storyHeight() < 450)
  await story.getByRole('button', { name: 'Read more' }).waitFor()
  const [shown, list] = [await story.boundingBox(), await chat.boundingBox()]
  assert.ok(shown.y >= list.y - 2 && shown.y + shown.height <= list.y + list.height + 2, 'Closed message off the screen')
  console.log('Long message opened and closed')
  // A link gets a preview with the page's title and picture.
  await field.fill(`Look at ${process.env.PREVIEW_PAGE}/.`)
  await field.press('Enter')
  const preview = rows(bob).filter({ hasText: 'Look at' }).locator('.link-preview')
  await preview.getByText('A page').waitFor()
  assert.match(await preview.locator('img').getAttribute('src'), /^data:image\/png;base64,/)
  assert.equal(await preview.getAttribute('href'), process.env.PREVIEW_PAGE + '/')
  console.log('Link preview shown')
  // A wide code snippet scrolls inside its message, also by touch, or wraps.
  const longLine = `print("${'wide '.repeat(60)}:)")`
  await field.fill('```python\ndef hello():\n    ' + longLine + '\n```')
  await field.press('Enter')
  for (const page of [alice, bob]) {
    const code = page.locator('.code-block pre')
    await code.locator('.hljs-keyword').getByText('def').waitFor()
    assert.ok((await code.innerText()).includes(longLine))
    // The row is replaced once the server has the message
    await page.waitForFunction(() => {
      const pre = document.querySelector('.code-block pre')
      const outside = pre?.closest('.message').getBoundingClientRect()
      const inside = pre?.getBoundingClientRect()
      return pre && pre.scrollWidth > pre.clientWidth && inside.left >= outside.left && inside.right <= outside.right
    })
  }
  const snippet = bob.locator('.code-block pre')
  await bob.setViewportSize({ width: 390, height: 844 })
  assert.ok(await bob.evaluate(() => document.documentElement.scrollWidth <= innerWidth))
  await snippet.scrollIntoViewIfNeeded()
  const codeBox = await snippet.boundingBox()
  await drag(codeBox.x + codeBox.width - 20, codeBox.y + codeBox.height / 2, -150, 0)
  assert.ok(await snippet.evaluate(pre => pre.scrollLeft > 50), 'Snippet not scrolled by touch')
  // Back again, the direction that replies and opens the side menu elsewhere
  await drag(codeBox.x + 20, codeBox.y + codeBox.height / 2, 200, 0)
  assert.ok(await snippet.evaluate(pre => pre.scrollLeft < 50), 'Snippet not scrolled back by touch')
  assert.equal(await replying.count(), 0)
  assert.equal(await bob.locator('.sidebar.sidebar-open').count(), 0)
  await bob.getByTitle('Wrap lines').click()
  assert.ok(await snippet.evaluate(pre => pre.scrollWidth <= pre.clientWidth), 'Snippet not wrapped')
  await bob.setViewportSize({ width: 1440, height: 960 })
  console.log('Code snippet scrolled and wrapped')
  // Tag the room and pick an emoji from the suggestions.
  const suggestion = alice.locator('.mention-suggestion')
  await field.pressSequentially('hi @')
  await suggestion.filter({ hasText: '@here' }).waitFor()
  assert.deepEqual(await suggestion.locator('.mention-username').allTextContents(),
    ['@allEveryone in the room', '@hereEveryone online now', '@bob'])
  await field.press('Enter')
  await holds('hi @all ')
  await field.pressSequentially('look :ey')
  await suggestion.filter({ hasText: ':eyes:' }).click()
  await holds('hi @all look 👀 ')
  await field.press('Enter')
  await bob.locator('.mention.mention-me').getByText('@all').waitFor()
  await alice.locator('.mention:not(.mention-me)').getByText('@all').waitFor()
  for (const typed of ['bob@h', 'at 10:30']) {
    await field.fill(typed)
    await alice.waitForTimeout(300)
    assert.equal(await suggestion.count(), 0)
  }
  await field.fill('')
  console.log('Room tagged and emoji suggested')
  // Move between the images of a chat, also to ones that are not loaded yet.
  const drawing = async (name, width, height, colour) => {
    const data = await alice.evaluate(([width, height, colour]) => {
      const canvas = Object.assign(document.createElement('canvas'), { width, height })
      const context = canvas.getContext('2d')
      context.fillStyle = colour
      context.fillRect(0, 0, width, height)
      return canvas.toDataURL('image/png').split(',')[1]
    }, [width, height, colour])
    return { name, mimeType: 'image/png', buffer: Buffer.from(data, 'base64') }
  }
  const picture = async (...image) => {
    const count = await bob.locator('.media-message').count()
    await alice.locator('.media-upload-container input').first().setInputFiles(await drawing(...image))
    await alice.locator('.send-media-btn').click()
    await bob.locator('.media-message').nth(count).waitFor()
    // The list moves once it is loaded, and a click could miss
    await bob.waitForFunction(count => document.querySelectorAll('.media-message')[count].querySelector('img').naturalWidth > 0, count)
  }
  await picture('one.png', 1600, 900, 'teal')
  for (const content of ['between a', 'between b', 'between c']) {
    await field.fill(content)
    await field.press('Enter')
    await bob.locator('.message-content').getByText(content).waitFor()
  }
  await picture('two.png', 600, 1400, 'purple')
  const upload = alice.waitForRequest('**/api/upload-media*')
  await picture('three.png', 300, 300, 'orange')
  // The names below reach the other person, but the server cannot read them
  assert.ok(!(await upload).postDataBuffer().includes('three.png'))
  const history = await bob.evaluate(async () => (await fetch('/api/messages?room=family', {
    headers: { 'X-Chat-Request': '1' }
  })).json())
  const last = history.messages.at(-1)
  assert.equal(last.message_type, 'image')
  assert.ok(last.encrypted_filename && !JSON.stringify(last).includes('three.png'), 'The server knows the name of a file')
  const viewer = bob.getByRole('dialog', { name: 'Image preview' })
  const shows = async name => {
    await viewer.locator('.image-viewer-info').getByText(name).waitFor()
    await bob.waitForFunction(name => {
      const image = document.querySelector('.image-viewer-slide[aria-hidden=false] img')
      const box = image?.getBoundingClientRect()
      return image?.alt === name && image.naturalWidth > 0 && box.left >= 0 && box.right <= innerWidth &&
        box.top >= 0 && box.bottom <= document.querySelector('.image-viewer-info').getBoundingClientRect().top && Math.abs(box.left + box.right - innerWidth) < 3
    }, name)
  }
  // Photos fill their message, and the icon of the sender does not touch it
  assert.ok(await bob.locator('.media-message').last().evaluate(photo => {
    const message = photo.closest('.message')
    return photo.offsetWidth === message.offsetWidth && getComputedStyle(message).backgroundColor === 'rgba(0, 0, 0, 0)'
  }))
  for (const width of [390, 700, 1440]) {
    await bob.setViewportSize({ width, height: 960 })
    assert.ok(await bob.locator('.messages .message-avatar > *').evaluateAll(icons => icons.length && icons.every(icon =>
      icon.getBoundingClientRect().right <= icon.closest('.message-container').querySelector('.message').getBoundingClientRect().left)), 'Icon over the message at ' + width)
  }
  await bob.locator('.media-message').last().click()
  await shows('three.png')
  assert.ok(await viewer.getByLabel('Next image').isDisabled())
  await bob.keyboard.press('ArrowLeft')
  await shows('two.png')
  await viewer.getByLabel('Previous image').click()
  await shows('one.png')
  assert.ok(await viewer.getByLabel('Previous image').isDisabled())
  await bob.keyboard.press('ArrowRight')
  await bob.keyboard.press('ArrowRight')
  await shows('three.png')
  await bob.keyboard.press('Escape')
  await viewer.waitFor({ state: 'detached' })
  // The wheel zooms in on the spot under the pointer, and dragging moves the photo. The next one starts whole
  const zoomOf = name => viewer.getByAltText(name).evaluate(image => image.getBoundingClientRect().width / image.offsetWidth)
  await bob.locator('.media-message').last().click()
  await shows('three.png')
  const whole = await viewer.getByAltText('three.png').boundingBox()
  const spot = [whole.x + whole.width * 0.75, whole.y + whole.height / 2]
  await bob.mouse.move(...spot)
  for (let i = 0; i < 4; i++) await bob.mouse.wheel(0, -100)
  await bob.waitForFunction(() => document.querySelector('.image-viewer-zoom.zoomed'))
  await bob.waitForTimeout(100)
  const closer = await viewer.getByAltText('three.png').boundingBox()
  assert.ok(Math.abs(closer.width / whole.width - 1.2 ** 4) < 0.02, 'Zoomed to ' + closer.width / whole.width)
  assert.ok(Math.abs(closer.x + closer.width * 0.75 - spot[0]) < 2, 'The spot under the pointer moved')
  await bob.mouse.down()
  await bob.mouse.move(spot[0] - 60, spot[1], { steps: 4 })
  await bob.mouse.up()
  assert.ok(Math.abs((await viewer.getByAltText('three.png').boundingBox()).x - closer.x + 60) < 2, 'Dragging did not move the photo')
  await bob.keyboard.press('ArrowLeft')
  await shows('two.png')
  await bob.keyboard.press('ArrowRight')
  await shows('three.png')
  assert.equal(await zoomOf('three.png'), 1)
  await bob.mouse.click(...spot)
  await shows('three.png') // Only a click beside the photo closes it
  await bob.mouse.click(whole.x - 60, whole.y + 20)
  await viewer.waitFor({ state: 'detached' })
  // A key pressed while the last move settles still counts.
  for (const delay of [0, 60, 80, 90, 95, 100]) {
    await bob.locator('.media-message').last().click()
    await viewer.waitFor()
    await bob.waitForTimeout(delay)
    await bob.keyboard.press('ArrowLeft')
    await bob.waitForTimeout(150)
    await shows('two.png')
    await bob.keyboard.press('Escape')
    await viewer.waitFor({ state: 'detached' })
  }
  // On a phone by swiping. The side menu stays closed.
  await bob.setViewportSize({ width: 390, height: 844 })
  const swipe = dx => drag(195 - dx / 2, 420, dx, 0)
  await bob.locator('.media-message').last().click()
  await shows('three.png')
  await swipe(250)
  await shows('two.png')
  await swipe(250)
  await shows('one.png')
  await swipe(-250)
  await shows('two.png')
  // Two fingers zoom, also when only one of them moves. Then one finger moves the photo, not to the next one
  const touches = (type, ...points) => touch.send('Input.dispatchTouchEvent', { type, touchPoints: points.map(([x, y], id) => ({ x, y, id })) })
  const pinch = async (from, to) => {
    await touches('touchStart', [150, 420])
    await touches('touchStart', [150, 420], [150 + from, 420])
    for (let i = 1; i <= 10; i++) await touches('touchMove', [150, 420], [150 + from + (to - from) * i / 10, 420])
    await touches('touchEnd')
    await bob.waitForTimeout(250)
  }
  await pinch(60, 180)
  assert.ok(Math.abs(await zoomOf('two.png') - 3) < 0.1, 'Pinched to ' + await zoomOf('two.png'))
  await swipe(150)
  assert.ok(await zoomOf('two.png') > 2.9)
  assert.equal(await viewer.locator('.image-viewer-slide[aria-hidden=false] img').getAttribute('alt'), 'two.png')
  await pinch(200, 40)
  await shows('two.png')
  await swipe(-250)
  await shows('three.png')
  await swipe(250)
  await shows('two.png')
  // The details stay below the image on any screen
  for (const [width, height] of [[320, 568], [844, 390], [390, 844]]) {
    await bob.setViewportSize({ width, height })
    await shows('two.png')
  }
  assert.equal(await bob.locator('.sidebar.sidebar-open').count(), 0)
  await viewer.getByLabel('Close preview').click()
  await viewer.waitFor({ state: 'detached' })
  await touch.send('Emulation.setTouchEmulationEnabled', { enabled: false })
  await touch.detach()
  await bob.setViewportSize({ width: 1440, height: 960 })
  // With only two messages loaded at a time, going back loads more until there is another image.
  await bob.route('**/api/messages?*', route => route.continue({ url: route.request().url().replace('limit=50', 'limit=2') }))
  await bob.reload()
  await enter(bob)
  await bob.locator('.media-message').last().click()
  await shows('three.png')
  await bob.keyboard.press('ArrowLeft')
  await shows('two.png')
  await bob.keyboard.press('ArrowLeft')
  await shows('one.png')
  // There is no image before this one, so it comes back once everything is loaded.
  await bob.keyboard.press('ArrowLeft')
  await bob.locator('.no-more-messages').waitFor({ state: 'attached' })
  await shows('one.png')
  await bob.keyboard.press('Escape')
  await bob.unroute('**/api/messages?*')
  console.log('Moved between images with keys, buttons and swipes')
  // Images that arrive late do not push the latest message out of view.
  const distance = (list = '.messages') => bob.locator(list).evaluate(list => list.scrollHeight - list.scrollTop - list.clientHeight)
  const loaded = () => bob.waitForFunction(() => {
    const images = [...document.querySelectorAll('.messages .media-message img')]
    return images.length === 3 && images.every(image => image.naturalWidth > 0)
  })
  await bob.route('**/api/media/**', async route => {
    await new Promise(resolve => setTimeout(resolve, 1200))
    await route.continue()
  })
  await bob.reload()
  await enter(bob)
  await loaded()
  await bob.waitForTimeout(300)
  assert.ok(await distance() < 20, 'Pushed up by late images: ' + await distance())
  // Someone who scrolled up in the meantime is left alone.
  await bob.reload()
  await enter(bob)
  await rows(bob).last().waitFor()
  await bob.waitForTimeout(400)
  await bob.locator('.messages').hover()
  await bob.mouse.wheel(0, -5000)
  await loaded()
  await bob.waitForTimeout(300)
  assert.ok(await distance() > 200, 'Pulled down while reading: ' + await distance())
  // The same in a thread.
  const thread = bob.locator('.thread-view')
  const replies = thread.locator('.thread-messages .media-message')
  await rows(bob).filter({ hasText: 'edit one' }).first().hover()
  await rows(bob).filter({ hasText: 'edit one' }).first().getByTitle('Message actions').click()
  await bob.getByText('Start Thread').click()
  for (let i = 0; i < 4; i++) {
    await thread.locator('.media-upload-container input').setInputFiles(await drawing('reply.png', 500, 700, 'navy'))
    await bob.locator('.send-media-btn').click()
    await replies.nth(i).waitFor()
  }
  await thread.getByLabel('Close thread').click()
  await bob.getByTitle('View thread').click()
  await replies.nth(3).waitFor()
  await bob.waitForFunction(() => [...document.querySelectorAll('.thread-messages .media-message img')].every(image => image.naturalWidth > 0))
  await bob.waitForTimeout(700)
  assert.ok(await replies.first().evaluate(image => image.closest('.thread-messages').scrollTop > 200))
  assert.ok(await distance('.thread-messages') < 20, 'Thread pushed up: ' + await distance('.thread-messages'))
  await thread.getByLabel('Close thread').click()
  await bob.unroute('**/api/media/**')
  // Also from the list of chats, where nothing is open yet
  await openTab(bob, 'You')
  await openTab(bob, 'Rooms')
  await bob.getByTitle('Spindley home').click()
  await bob.locator('.threads-header').first().click()
  await bob.locator('.thread-item').first().click()
  await thread.waitFor()
  await bob.locator('.chat-header .room-name').getByText('family').waitFor()
  await thread.getByLabel('Close thread').click()
  await enter(bob)
  console.log('Chat stays at the bottom while images load')
  // A button leads back to the latest message.
  await field.fill(Array.from({ length: 40 }, (_, i) => 'line ' + i).join('\n\n'))
  await field.press('Enter')
  await bob.locator('.message-content').getByText('line 39').waitFor()
  const jump = bob.getByTitle('Jump to the latest message')
  await bob.locator('.messages').evaluate(list => { list.scrollTop = 100 })
  await jump.waitFor()
  await jump.click()
  await jump.waitFor({ state: 'detached' })
  await bob.waitForTimeout(800)
  assert.ok(await distance() < 20, 'Not at the bottom: ' + await distance())
  console.log('Jumped to the latest message')
  // Starred messages are private and found in the room details, even when the chat has not loaded them.
  const size = bob.viewportSize()
  await bob.setViewportSize({ width: 1440, height: 960 })
  const saved = rows(bob).filter({ hasText: 'edit one' }).first()
  const savedId = await saved.getAttribute('data-message-id')
  // However wide the message is, its menu button stays on the screen and its content inside it
  const actionsFit = async page => {
    for (const width of [320, 768, 390]) {
      await page.setViewportSize({ width, height: 844 })
      await page.waitForTimeout(300) // The button changes its size slowly
      const wrong = await page.locator('.messages .message-container:not(.system)').evaluateAll(rows => rows.filter(row => {
        const button = row.querySelector('.message-actions-toggle').getBoundingClientRect()
        const message = row.querySelector('.message')
        // Nor does the button spread short messages
        return button.left < 0 || button.right > innerWidth || message.scrollWidth > message.clientWidth + 1 ||
          row.querySelector('.message-info-container').offsetHeight > message.offsetHeight
      }).map(row => row.innerText.slice(0, 60)))
      assert.deepEqual(wrong, [], `Message actions do not fit at ${width}`)
      // Every message shows one time, inside it and not over its text
      const times = await page.locator('.messages .message-container:not(.system) .message').evaluateAll(all => all.filter(message => {
        const [time, ...more] = message.querySelectorAll('.message-timestamp')
        if (!time || more.length) return true
        const box = message.getBoundingClientRect()
        const { left, right, top, bottom } = time.getBoundingClientRect()
        if (left < box.left || right > box.right + 1 || top < box.top || bottom > box.bottom + 1) return true
        const texts = document.createTreeWalker(message, NodeFilter.SHOW_TEXT)
        const range = document.createRange()
        while (texts.nextNode()) {
          if (time.contains(texts.currentNode) || !texts.currentNode.data.trim() || texts.currentNode.parentNode.closest('.collapsed')) continue
          range.selectNodeContents(texts.currentNode)
          if ([...range.getClientRects()].some(text => text.width && text.left < right && text.right > left && text.top + 3 < bottom && text.bottom - 3 > top)) return true
        }
        return false
      }).map(message => message.innerText.slice(0, 60)))
      assert.deepEqual(times, [], `Time misplaced at ${width}`)
    }
    assert.ok(await page.locator('.app-version').isHidden())
  }
  // On phones a tap shows the button first
  const openMenu = async () => {
    await saved.locator('.message').click({ position: { x: 3, y: 10 } })
    await saved.getByTitle('Message actions').click()
  }
  const toggleStar = async name => {
    await saved.hover()
    await saved.getByTitle(name, { exact: true }).click()
  }
  const starredItems = page => page.locator('.starred-item')
  const openStarred = async page => {
    await page.getByTitle('Open room sidebar').click()
    await page.locator('.room-sidebar-tab').filter({ hasText: 'Starred' }).click()
  }
  await toggleStar('Star message')
  await saved.locator('.message.starred').waitFor()
  await openStarred(bob)
  await starredItems(bob).filter({ hasText: 'edit one' }).waitFor()
  await alice.setViewportSize({ width: 1440, height: 960 })
  await openStarred(alice)
  await alice.getByText('No starred messages yet').waitFor()
  assert.equal(await alice.locator('.message.starred').count(), 0)
  await alice.locator('.room-sidebar-close-btn').click()
  // Load a few messages at a time, so the starred one is far up
  await bob.route('**/api/messages?*', route => {
    const url = new URL(route.request().url())
    if (!url.searchParams.has('starred')) url.searchParams.set('limit', '8')
    return route.continue({ url: url.href })
  })
  await bob.reload()
  await enter(bob)
  await rows(bob).first().waitFor()
  const wanted = bob.locator(`[data-message-id="${savedId}"]`)
  assert.equal(await wanted.count(), 0)
  await openStarred(bob)
  // The chat grows right as the jump starts, which must not stop it
  await bob.evaluate(() => new MutationObserver((changes, observer) => {
    if (!document.querySelector('.highlight-message')) return
    observer.disconnect()
    const space = document.createElement('div')
    space.style.height = '4px'
    ;[...document.querySelectorAll('.messages [data-message-id]')].at(-1).after(space)
  }).observe(document.querySelector('.messages'), { attributeFilter: ['class'], subtree: true }))
  await starredItems(bob).click()
  await bob.locator(`[data-message-id="${savedId}"].highlight-message`).waitFor()
  const inView = id => {
    const box = document.querySelector(`[data-message-id="${id}"]`).getBoundingClientRect()
    return box.top > 0 && box.bottom < innerHeight
  }
  await bob.waitForFunction(inView, savedId)
  await bob.unroute('**/api/messages?*')
  await toggleStar('Unstar message')
  await starredItems(bob).waitFor({ state: 'detached' })
  assert.equal(await bob.locator('.message.starred').count(), 0)
  // A change in the chat does not pull the reader back to the newest message
  await bob.waitForTimeout(400)
  assert.ok(await bob.evaluate(inView, savedId), 'Jumped away from the message')
  await bob.locator('.room-sidebar-close-btn').click()
  await bob.reload()
  // The landing page shows the latest chats like the list does, and opens them
  const recent = bob.locator('.recent-chat').filter({ hasText: 'family' })
  await recent.locator('.group-avatar').waitFor()
  await alice.locator('textarea:visible').first().fill('While you were away')
  await alice.locator('textarea:visible').first().press('Enter')
  await recent.getByText('alice: While you were away').waitFor()
  await recent.locator('.unread-badge').getByText('1', { exact: true }).waitFor()
  await bob.locator('.welcome-page').getByText('1 unread message in 1 chat', { exact: true }).waitFor()
  await recent.click()
  await rows(bob).filter({ hasText: 'While you were away' }).waitFor()
  assert.equal(await bob.locator('.welcome-page').count(), 0)
  // On a phone one button opens a panel with everything, and the message gets the space back
  await bob.setViewportSize({ width: 390, height: 844 })
  const panel = bob.locator('dialog[aria-label="Message actions"]')
  assert.equal(await bob.locator('.message-star-toggle:visible, .message-reaction-toggle:visible').count(), 0)
  await actionsFit(bob)
  await openMenu()
  await panel.getByRole('button', { name: 'thumbs up' }).waitFor()
  const panelBox = await panel.boundingBox()
  assert.ok(panelBox.x >= 0 && panelBox.x + panelBox.width <= 390 && panelBox.y >= 0 && panelBox.y + panelBox.height <= 844)
  await panel.getByRole('button', { name: 'Star', exact: true }).click()
  await panel.waitFor({ state: 'detached' })
  await saved.locator('.message.starred').waitFor()
  await openMenu()
  await panel.getByRole('button', { name: 'Unstar' }).click()
  await saved.locator('.message.starred').waitFor({ state: 'detached' })
  await openMenu()
  await panel.getByRole('button', { name: 'Reply' }).click()
  await panel.waitFor({ state: 'detached' })
  await bob.locator('.reply-preview').waitFor()
  assert.ok(await bob.evaluate(() => document.activeElement.matches('.input-area textarea')), 'Reply did not focus the text field')
  await bob.locator('.reply-preview-close').click()
  // The bubble grows with its reactions, so they never cover the button beside it
  for (const name of ['thumbs up', 'love', 'laugh', 'wow', 'cry', 'curious']) {
    await openMenu()
    await panel.getByRole('button', { name }).click()
    await saved.getByRole('button', { name: name + ': You', exact: true }).waitFor()
  }
  // Selecting an emoji adds or removes your own reaction. Everyone sees who reacted
  const hers = rows(alice).filter({ hasText: 'edit one' }).first()
  await hers.getByRole('button', { name: 'love: bob', exact: true }).click()
  await saved.locator('.reaction').and(bob.getByTitle('You, alice')).getByText('2').waitFor()
  await openMenu()
  await panel.getByText('❤️ You, alice').waitFor()
  await panel.getByLabel('Close').click()
  await hers.getByRole('button', { name: 'love: You, bob', exact: true }).click()
  await saved.getByRole('button', { name: 'love: You', exact: true }).waitFor()
  await hers.getByRole('button', { name: 'love: bob', exact: true }).waitFor()
  for (const width of [320, 390, size.width]) {
    await bob.setViewportSize({ width, height: 844 })
    assert.ok(await saved.evaluate(message => {
      const button = message.querySelector('.message-info-container').getBoundingClientRect()
      return [...message.querySelectorAll('.reaction')].every(reaction => {
        const { left, right } = reaction.getBoundingClientRect()
        return left >= 0 && (right <= button.left || left >= button.right)
      })
    }), `Reactions cover the message button at ${width}`)
    // The emojis to choose from fit too, in the panel of phones and the menu of computers
    await saved.hover()
    await saved.getByTitle(width > 768 ? /^React to message/ : 'Message actions').click()
    const choices = bob.locator('.message-reactions-container')
    await choices.waitFor()
    assert.ok(await choices.evaluate(row => {
      const area = (row.closest('dialog') ?? row.closest('.messages')).getBoundingClientRect()
      return [...row.children].every(({ scrollWidth, clientWidth }) => scrollWidth <= clientWidth) &&
        row.firstChild.getBoundingClientRect().left >= area.left && row.lastChild.getBoundingClientRect().right <= area.right
    }), `Reactions to choose from do not fit at ${width}`)
    await bob.keyboard.press('Escape')
    await choices.waitFor({ state: 'detached' })
  }
  // Beside a message as wide as the chat, both menus stay inside it
  await bob.setViewportSize({ width: 800, height: 844 })
  await field.fill('A wide message. '.repeat(12))
  await field.press('Enter')
  const wide = rows(bob).filter({ hasText: 'A wide message.' }).last()
  for (const [button, menu] of [[/^React to message/, '.message-reaction-menu'], ['Message actions', '.message-actions-menu']]) {
    await wide.hover()
    await wide.getByTitle(button).click()
    assert.ok(await wide.locator(menu).evaluate(menu => {
      const [box, area] = [menu, menu.closest('.messages')].map(element => element.getBoundingClientRect())
      return box.left >= area.left && box.right <= area.right && box.top >= area.top && box.bottom <= area.bottom
    }), menu + ' is cut off')
    await bob.keyboard.press('Escape')
  }
  await bob.setViewportSize(size)
  console.log('Message starred, found again and unstarred')
  // Photos and videos are compressed on this device, unless the sender turns it off.
  const sample = async kind => {
    const [data, mimeType] = await alice.evaluate(async kind => {
      const canvas = Object.assign(document.createElement('canvas'), kind === 'photo' ? { width: 3000, height: 2000 } : { width: 1920, height: 1080 })
      const context = canvas.getContext('2d')
      const draw = () => {
        for (let i = 0; i < 4000; i++) {
          context.fillStyle = `hsl(${Math.random() * 360} 80% 50%)`
          context.fillRect(Math.random() * canvas.width, Math.random() * canvas.height, 60, 60)
        }
      }
      draw()
      let blob
      if (kind === 'photo') blob = await new Promise(resolve => canvas.toBlob(resolve, 'image/jpeg', 1))
      else {
        const audio = new AudioContext()
        const tone = audio.createOscillator()
        const sound = audio.createMediaStreamDestination()
        tone.connect(sound)
        tone.start()
        const recorder = new MediaRecorder(new MediaStream([...canvas.captureStream(25).getTracks(), ...sound.stream.getTracks()]),
          { mimeType: 'video/webm;codecs=vp8,opus', videoBitsPerSecond: 40e6 })
        const chunks = []
        recorder.ondataavailable = event => chunks.push(event.data)
        const stopped = new Promise(resolve => { recorder.onstop = resolve })
        const timer = setInterval(draw, 40)
        recorder.start()
        setTimeout(() => recorder.stop(), 2500)
        await stopped
        clearInterval(timer)
        await audio.close()
        blob = new Blob(chunks, { type: 'video/webm' })
      }
      const url = await new Promise(resolve => {
        const reader = new FileReader()
        reader.onload = () => resolve(reader.result)
        reader.readAsDataURL(blob)
      })
      return [url.slice(url.indexOf(',') + 1), blob.type]
    }, kind)
    return { name: kind === 'photo' ? 'holiday.jpg' : 'clip.webm', mimeType, buffer: Buffer.from(data, 'base64') }
  }
  const chooseFile = file => alice.locator('.media-upload-container input').first().setInputFiles(file)
  const compress = alice.getByLabel('Compress')
  const received = bob.locator('.messages .media-message')
  const badge = received.last().getByText('Compressed', { exact: true })
  const sendFile = async file => {
    const count = await received.count()
    await alice.locator('.send-media-btn').click()
    await received.nth(count).waitFor()
    await alice.locator('.media-preview-container').waitFor({ state: 'detached' })
  }
  const photo = await sample('photo')
  // On a phone the panel with the options makes room for the file
  await alice.setViewportSize({ width: 390, height: 844 })
  await alice.getByLabel('Message options').click()
  const options = alice.locator('.input-extra-actions-container')
  await options.waitFor()
  await chooseFile(photo)
  await alice.locator('.media-preview-container').waitFor()
  await options.waitFor({ state: 'hidden' })
  await alice.locator('.media-preview-container').getByLabel('Cancel').click()
  await alice.setViewportSize({ width: 1440, height: 960 })
  await options.waitFor()
  for (const compressed of [true, false]) {
    await chooseFile(photo)
    assert.ok(await compress.isChecked())
    if (!compressed) await compress.uncheck()
    await sendFile()
    await received.last().click()
    const info = bob.locator('.image-viewer-info')
    await info.getByText(compressed ? '1920 × 1280' : '3000 × 2000').waitFor()
    assert.equal(/Compressed/.test(await info.innerText()), compressed)
    await bob.getByLabel('Close preview').click()
    assert.equal(await badge.count(), compressed ? 1 : 0)
  }
  // Photos sent together become one stack. Files in between do not, and one that fails stays to try again
  {
    const stack = bob.locator('.photo-stack')
    const album = await Promise.all(['a', 'b', 'c'].map((name, i) => drawing(name + '.png', 300 + i * 100, 400, ['teal', 'purple', 'orange'][i])))
    const notes = { name: 'notes.pdf', mimeType: 'application/pdf', buffer: Buffer.from('%PDF-1.4') }
    await chooseFile([album[0], notes, album[1]])
    await chooseFile(album[2])
    const chosen = alice.locator('.media-preview-list > div')
    await chosen.nth(3).waitFor()
    await alice.getByLabel('Remove notes.pdf').click()
    await chosen.nth(3).waitFor({ state: 'detached' })
    // Someone looking at another window hears one sound for all of them
    await bob.evaluate(() => {
      window.played = 0
      window.realPlay = HTMLAudioElement.prototype.play
      HTMLAudioElement.prototype.play = async () => { window.played++ }
      document.hasFocus = () => false
    })
    let uploads = 0
    await alice.route('**/api/upload-media*', route => ++uploads === 2 ? route.fulfill({ status: 500, json: {} }) : route.continue())
    await alice.locator('.send-media-btn').click()
    await alice.getByText('Failed to send media').waitFor()
    await chosen.nth(1).waitFor()
    assert.equal(await chosen.count(), 2)
    await alice.unroute('**/api/upload-media*')
    await alice.locator('.send-media-btn').click()
    await alice.locator('.media-preview-container').waitFor({ state: 'detached' })
    await stack.locator('img').nth(2).waitFor()
    await bob.waitForFunction(() => [...document.querySelectorAll('.photo-stack img')].every(image => image.naturalWidth > 0))
    assert.equal(await stack.count(), 1)
    assert.equal(await bob.evaluate(() => {
      HTMLAudioElement.prototype.play = window.realPlay
      delete document.hasFocus
      return window.played
    }), 1)
    await stack.click()
    const slides = bob.locator('.image-viewer-slide[aria-hidden=false] img')
    for (const name of ['a.png', 'b.png', 'c.png']) {
      await slides.and(bob.getByAltText(name)).waitFor()
      if (name !== 'c.png') await bob.keyboard.press('ArrowRight')
    }
    await bob.keyboard.press('Escape')
    const beforeStack = await received.count()
    await bob.getByRole('button', { name: '3 photos', exact: true }).click()
    await received.nth(beforeStack + 2).waitFor()
    await stack.waitFor({ state: 'detached' })
    // One photo can be deleted. The stack keeps the others, and deleting it deletes them all
    const pile = alice.locator('.messages .message-container').filter({ has: alice.getByRole('button', { name: /^\d photos$/ }) })
    await alice.getByRole('button', { name: '3 photos', exact: true }).click()
    const remove = async (row, title) => {
      // Photos that still load move the message from under the pointer, which closes its menu
      await alice.waitForFunction(() => [...document.querySelectorAll('.messages .message.bare img')].slice(-3).every(image => image.naturalWidth > 0))
      await alice.waitForTimeout(300)
      await row.hover()
      await row.getByTitle('Message actions').click()
      await alice.getByRole('button', { name: 'Delete', exact: true }).click()
      await alice.getByText(title).waitFor()
      await alice.getByRole('button', { name: 'Yes, permanently Delete' }).click()
    }
    await remove(alice.locator('.messages .message-container').filter({ has: alice.locator('.media-message') }).last(), 'Delete Message?')
    await alice.getByRole('button', { name: '2 photos', exact: true }).click()
    await bob.getByRole('button', { name: '2 photos', exact: true }).click()
    await stack.waitFor()
    await pile.hover()
    await pile.getByTitle(/^React to message/).click()
    await pile.locator('.message-reaction-menu').getByRole('button', { name: 'love' }).click()
    await bob.getByRole('button', { name: 'love: alice' }).last().waitFor()
    await remove(pile, 'Delete 2 Photos?')
    await stack.waitFor({ state: 'detached' })
    await bob.waitForFunction(count => document.querySelectorAll('.messages .media-message').length === count, beforeStack)
    assert.equal(await bob.getByRole('button', { name: /^\d photos$/ }).count(), 0)
    console.log('Several photos sent, stacked and deleted')
  }
  {
    // A photo from one of the cameras of the computer, which is off afterwards
    await alice.evaluate(() => { window.tracks.length = 0 })
    await alice.getByTitle('Upload photos, videos or files').click()
    await alice.getByRole('button', { name: 'Take a photo' }).click()
    const camera = alice.locator('.camera-dialog')
    await camera.getByLabel('Camera').selectOption({ index: 1 })
    await alice.waitForFunction(() => window.tracks.length === 2 && window.tracks[0].readyState === 'ended')
    await camera.getByRole('button', { name: 'Take photo', disabled: false }).click()
    await camera.waitFor({ state: 'detached' })
    assert.ok(await alice.locator('.media-preview img').evaluate(image => image.decode().then(() => image.naturalWidth > 0)))
    assert.deepEqual(await alice.evaluate(() => window.tracks.map(track => track.readyState)), ['ended', 'ended'])
    await alice.locator('.media-preview-container').getByLabel('Cancel').click()
    console.log('Photo taken with the camera of a computer')
  }
  {
    // Transparent parts of a picture stay transparent in the chat
    const data = await alice.evaluate(() => {
      const canvas = Object.assign(document.createElement('canvas'), { width: 600, height: 400 })
      const context = canvas.getContext('2d')
      context.fillStyle = 'red'
      context.fillRect(300, 0, 300, 400)
      return canvas.toDataURL().split(',')[1]
    })
    await chooseFile({ name: 'half.png', mimeType: 'image/png', buffer: Buffer.from(data, 'base64') })
    await sendFile()
    assert.deepEqual(await received.last().locator('img[src^="blob:"]').evaluate(async image => {
      await image.decode()
      const canvas = Object.assign(document.createElement('canvas'), { width: image.naturalWidth, height: image.naturalHeight })
      const context = canvas.getContext('2d')
      context.drawImage(image, 0, 0)
      return [0.25, 0.75].map(x => context.getImageData(canvas.width * x, canvas.height / 2, 1, 1).data[3])
    }), [0, 255])
    console.log('Transparent picture stays transparent')
    // A reply that arrives shows the photo it is about, and a single emoji is large
    await rows(alice).last().hover()
    await rows(alice).last().getByTitle('Message actions').click()
    await rows(alice).last().getByRole('button', { name: 'Reply', exact: true }).click()
    await field.fill('👍')
    await field.press('Enter')
    const reply = rows(bob).filter({ has: bob.locator('.one-emoji') }).last()
    await reply.locator('.message-reply-to img[src^="blob:"]').waitFor()
    assert.ok(await reply.locator('.one-emoji').evaluate(text => parseFloat(getComputedStyle(text).fontSize)) > 30)
    console.log('Reply shows its photo, single emoji large')
  }
  const clip = await sample('video')
  await chooseFile(clip)
  await alice.locator('.send-media-btn').click()
  await alice.getByText(/Compressing \d+%/).waitFor()
  await alice.locator('.media-preview-container').getByLabel('Cancel').click()
  const beforeClip = await received.count()
  await chooseFile(clip)
  await sendFile()
  assert.equal(await received.count(), beforeClip + 1, 'A cancelled video was sent')
  await badge.waitFor()
  await bob.waitForFunction(() => [...document.querySelectorAll('.messages .media-message video')].at(-1)?.videoWidth === 1280)
  await received.last().locator('video').evaluate(video => video.play())
  await bob.waitForFunction(() => {
    const video = [...document.querySelectorAll('.messages .media-message video')].at(-1)
    return video.videoHeight === 720 && video.webkitAudioDecodedByteCount > 0 && video.webkitVideoDecodedByteCount > 0
  })
  console.log('Photo and video compressed on the device')
  // With room beside the text field the options need no button
  assert.equal(await alice.getByLabel('Message options').count(), 0)
  await alice.locator('.voice-memo-button').click()
  await alice.waitForTimeout(3200)
  assert.ok(await alice.locator('.voice-memo-live span').count() > 20, 'No live waveform')
  await alice.getByLabel('Stop recording').click()
  // A failed upload keeps the recording, and impatient clicks send it once.
  const sendMemo = alice.locator('.voice-memo-bar .send-button')
  const memoUpload = '**/api/upload-voice-memo*'
  await alice.route(memoUpload, route => route.abort(), { times: 1 })
  await sendMemo.click()
  await alice.getByText('Failed to send voice memo').waitFor()
  let uploads = 0
  await alice.route(memoUpload, async route => {
    uploads++
    await new Promise(resolve => setTimeout(resolve, 500))
    await route.continue()
  })
  await sendMemo.click()
  for (let i = 0; i < 3; i++) await sendMemo.click({ force: true, noWaitAfter: true, timeout: 1000 }).catch(() => {})
  await bob.locator('.voice-memo-message .voice-memo-play-button:enabled').waitFor()
  await sendMemo.waitFor({ state: 'detached' })
  assert.equal(uploads, 1)
  assert.equal(await bob.locator('.voice-memo-message').count(), 1)
  await alice.unroute(memoUpload)
  console.log('Voice memo delivered once')
  // The test microphone beeps once a second, so the waveform has loud and silent parts.
  const memo = bob.locator('.voice-memo-message').last()
  await bob.waitForFunction(() => {
    const heights = [...document.querySelectorAll('.voice-memo-message .voice-memo-wave span')].map(bar => parseFloat(bar.style.height))
    return heights.some(height => height > 90) && heights.some(height => height < 5)
  })
  // Bob speeds the memo up and jumps to the middle.
  const timeline = memo.getByLabel('Voice memo position')
  const speed = memo.getByLabel('Playback speed')
  const audio = () => memo.locator('audio').evaluate(a => ({ time: a.currentTime, rate: a.playbackRate, paused: a.paused }))
  const length = Number(await timeline.getAttribute('max'))
  assert.ok(length >= 2, 'Memo too short: ' + length)
  await speed.click()
  assert.equal(await speed.textContent(), '1.5×')
  await timeline.fill(String(length / 2))
  assert.ok(Math.abs((await audio()).time - length / 2) < 0.2)
  await memo.getByLabel('Play voice memo').click()
  await bob.waitForFunction(([middle]) => {
    const a = [...document.querySelectorAll('.voice-memo-message audio')].at(-1)
    return !a.paused && a.playbackRate === 1.5 && a.currentTime > middle + 0.3
  }, [length / 2])
  // It plays to the end and goes back to the start.
  await bob.waitForFunction(() => {
    const memo = [...document.querySelectorAll('.voice-memo-message')].at(-1)
    return memo.querySelector('audio').ended && memo.querySelector('input').value === '0'
  }, null, { timeout: 5000 })
  await memo.getByLabel('Play voice memo').waitFor()
  for (const label of ['2×', '1×']) {
    await speed.click()
    assert.equal(await speed.textContent(), label)
  }
  // On a phone, dragging along the timeline moves it and does not start a reply.
  await bob.setViewportSize({ width: 390, height: 844 })
  const fingers = await bob.context().newCDPSession(bob)
  await fingers.send('Emulation.setTouchEmulationEnabled', { enabled: true })
  await timeline.scrollIntoViewIfNeeded()
  const track = await timeline.boundingBox()
  const y = track.y + track.height / 2
  await fingers.send('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: [{ x: track.x + 2, y }] })
  for (let i = 1; i <= 10; i++) {
    await fingers.send('Input.dispatchTouchEvent', { type: 'touchMove', touchPoints: [{ x: track.x + 2 + (track.width - 4) * i / 10, y }] })
  }
  await fingers.send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] })
  await bob.waitForTimeout(250)
  assert.ok((await audio()).time > length * 0.8, 'Timeline did not follow the finger')
  assert.equal(await bob.locator('.reply-preview').count(), 0, 'Dragging the timeline started a reply')
  await fingers.send('Emulation.setTouchEmulationEnabled', { enabled: false })
  await fingers.detach()
  await actionsFit(bob)
  await bob.setViewportSize({ width: 1440, height: 960 })
  console.log('Voice memo sped up and moved through')
  // Recording does not change the height of the message bar, on the web and in the Android app.
  const barHeight = () => alice.locator('.input-area').evaluate(bar => bar.offsetHeight)
  const android = on => alice.evaluate(on => document.documentElement.classList.toggle('android', on), on)
  const heights = [await barHeight()]
  await android(true)
  heights.push(await barHeight())
  await android(false)
  await alice.locator('.voice-memo-button').click()
  await alice.locator('.voice-memo-live span').nth(5).waitFor({ state: 'attached' })
  for (const height of heights) {
    assert.equal(await barHeight(), height)
    assert.deepEqual(await alice.locator('.voice-memo-track').evaluate(track => {
      const field = track.getBoundingClientRect()
      return [...track.querySelectorAll('button')].map(button => {
        const box = button.getBoundingClientRect()
        return box.top > field.top && box.bottom < field.bottom
      })
    }), [true, true])
    await android(true)
  }
  await android(false)
  // A pause does not count, and the recording goes on after it.
  const recorded = () => alice.locator('.voice-memo-bar').evaluate(bar =>
    [bar.querySelectorAll('.voice-memo-live span').length, bar.querySelector('.voice-memo-duration').textContent])
  await alice.getByLabel('Pause recording').click()
  await alice.waitForTimeout(100)
  const before = await recorded()
  await alice.waitForTimeout(1500)
  assert.deepEqual(await recorded(), before)
  await alice.getByLabel('Resume recording').click()
  await alice.locator('.voice-memo-live span').nth(before[0] + 5).waitFor({ state: 'attached' })
  // Sent straight from the recording, without a stop in between.
  await sendMemo.click()
  await alice.locator('.voice-memo-bar').waitFor({ state: 'detached' })
  await bob.locator('.voice-memo-message').nth(1).waitFor()
  // Alice joins by voice and Bob by video, both on phones.
  for (const [page, button] of [[alice, '.audio-call-btn'], [bob, '.video-call-btn']]) {
    await page.setViewportSize({ width: 390, height: 844 })
    await page.getByTitle('Room actions').click()
    await page.locator(button).click()
    await page.locator('.end-call-btn').waitFor()
  }
  for (const page of [alice, bob]) {
    await page.locator('.video-container.remote:not(.loading)').waitFor()
    await page.waitForFunction(() => {
      const media = document.querySelector('.video-container.remote video')
      const sound = document.querySelector('.call-sound')
      return media && !media.paused && media.currentTime > 0 &&
        sound && !sound.paused && !sound.muted && sound.srcObject.getAudioTracks().length
    })
    const boxes = await page.locator('.video-container').evaluateAll(items => items.map(item => item.offsetHeight))
    assert.ok(Math.abs(boxes[0] - boxes[1]) < 2 && boxes[0] > 250, `Uneven pictures: ${boxes}`)
  }
  await alice.waitForFunction(() => document.querySelector('.video-container.remote video').videoWidth > 0)
  assert.ok(await bob.locator('.video-container.remote .avatar-circle').isVisible())
  for (const content of ['alice started a voice call', 'bob joined the call']) {
    await device.locator('.system-message-content').getByText(content).waitFor()
  }
  // The synthetic microphones beep. Only a person who makes sound is highlighted.
  const speaks = (page, side, on = true) => page.waitForFunction(([side, on]) =>
    document.querySelector('.video-container.' + side)?.classList.contains('speaking') === on, [side, on])
  for (const page of [alice, bob]) {
    await speaks(page, 'local')
    await speaks(page, 'remote')
  }
  await alice.getByTitle('Mute', { exact: true }).click()
  await speaks(alice, 'local', false)
  await speaks(bob, 'remote', false)
  await alice.waitForTimeout(2000)
  assert.equal(await alice.locator('.video-container.local.speaking').count(), 0)
  assert.equal(await bob.locator('.video-container.remote.speaking').count(), 0)
  // Leaving muted and coming back starts with a working microphone.
  await alice.locator('.end-call-btn').click()
  await bob.locator('.video-container.remote').waitFor({ state: 'detached' })
  await alice.getByTitle('Room actions').click()
  await alice.locator('.audio-call-btn').click()
  await alice.getByTitle('Mute', { exact: true }).waitFor()
  await speaks(alice, 'remote')
  await speaks(bob, 'remote')
  const flipped = side => bob.locator('.video-container.' + side + ' video').evaluate(video => getComputedStyle(video).transform)
  assert.equal(await flipped('local'), 'matrix(-1, 0, 0, 1, 0, 0)')
  assert.equal(await flipped('remote'), 'none')
  await alice.waitForFunction(() => document.querySelector('.video-container.remote video').videoWidth > 0)
  console.log('Speakers highlighted and sound kept after rejoining')
  for (let i = 0; i < 2; i++) {
    await alice.locator('.pip-toggle-btn').click()
    const bar = alice.locator('.call-interface.pip-mode')
    await alice.waitForFunction(() => document.querySelector('.call-interface').getBoundingClientRect().height < 60)
    const { x, y, width, height } = await bar.boundingBox()
    assert.deepEqual([x, y, width], [0, 0, 390])
    assert.ok((await alice.locator('.chat-header').boundingBox()).y >= height)
    const played = () => alice.evaluate(() => document.querySelector('.video-container.remote video').currentTime)
    const before = await played()
    await alice.waitForTimeout(500)
    assert.ok(await played() > before)
    await alice.locator('.mobile-menu-btn').click()
    await alice.waitForTimeout(400)
    assert.ok((await alice.getByRole('heading', { name: 'Chats' }).boundingBox()).y >= height)
    const newChat = await alice.getByTitle('New chat').boundingBox()
    assert.ok(newChat.y + newChat.height <= 844, 'New chat below the screen during a call')
    // Dialogs stay below the bar, which keeps its buttons
    await openTab(alice, 'You')
    for (const [button, dialog] of [['View Roadmap', 'roadmap'], ['Privacy & Security FAQ', 'faq']]) {
      await alice.getByTitle(button).click()
      const box = await alice.locator(`.${dialog}-modal`).boundingBox()
      assert.ok(box.y >= height && box.y + box.height <= 844, dialog + ' behind the call')
      await alice.locator(`.${dialog}-close`).click()
      await alice.locator(`.${dialog}-modal`).waitFor({ state: 'detached' })
    }
    await openTab(alice, 'Rooms')
    await enter(alice)
    await bar.locator('.call-info').click()
    await alice.waitForFunction(() => document.querySelector('.call-interface').getBoundingClientRect().height === innerHeight)
  }
  // On a computer the minimized call gets its own window, which stays on top. Bob shares his camera.
  await bob.setViewportSize({ width: 1280, height: 800 })
  await bob.locator('.pip-toggle-btn').click()
  await bob.waitForFunction(() =>
    documentPictureInPicture.window?.document.querySelector('.call-interface.own-window .video-container.remote video'))
  assert.equal(await bob.locator('.call-interface').count(), 0)
  // His own picture, the other picture and the sound keep playing.
  const playing = async where => {
    const check = () => bob.evaluate(async where => {
      const doc = where === 'window' ? documentPictureInPicture.window.document : document
      const media = [...doc.querySelectorAll('.video-container video'), document.querySelector('.call-sound')]
      const times = media.map(item => item.currentTime)
      await new Promise(resolve => setTimeout(resolve, 300))
      return media.map((item, i) => Boolean(item.srcObject && !item.paused && item.currentTime > times[i])).join()
    }, where)
    for (let i = 0; i < 10 && await check() !== 'true,true,true'; i++) await bob.waitForTimeout(200)
    assert.equal(await check(), 'true,true,true', 'Not playing in the ' + where + ': own picture, other picture, sound')
  }
  await playing('window')
  // The computer layout with its border, not the phone bar the narrow window would get
  assert.deepEqual(await bob.evaluate(() => {
    const win = documentPictureInPicture.window
    const call = win.document.querySelector('.call-interface')
    return [win.getComputedStyle(call).borderTopWidth, call.querySelector('.video-grid').offsetHeight > 100]
  }), ['2px', true])
  {
    // People follow the shape of the window, and can be dragged to another place
    const own = bob.context().pages().find(page => page !== bob)
    const order = async () => {
      const [me, other] = await Promise.all(['.local', '.remote'].map(side => own.locator('.video-container' + side).boundingBox()))
      return [Math.sign(Math.round(other.x - me.x)), Math.sign(Math.round(other.y - me.y))].join()
    }
    const ordered = async expected => {
      for (let i = 0; i < 20 && await order() !== expected; i++) await own.waitForTimeout(100)
      assert.equal(await order(), expected)
    }
    await own.setViewportSize({ width: 900, height: 400 })
    await ordered('1,0')
    await own.setViewportSize({ width: 300, height: 760 })
    await ordered('0,1')
    const drag = async (x, y) => {
      const me = await own.locator('.video-container.local').boundingBox()
      const other = await own.locator('.video-container.remote').boundingBox()
      await own.mouse.move(me.x + me.width / 2, me.y + me.height / 2)
      await own.mouse.down()
      await own.mouse.move(other.x + other.width * x, other.y + other.height * y, { steps: 3 })
      await own.mouse.up()
    }
    await drag(0.5, 0.5)
    await ordered('0,1') // Not while it is automatic
    await own.getByTitle('Call settings').click()
    await own.getByRole('button', { name: 'Manual' }).click()
    await drag(0.5, 0.5)
    await ordered('0,-1') // Swapped
    await drag(0.95, 0.5)
    await ordered('-1,0') // To the right of the other
    await own.getByTitle('Call settings').click()
    await own.getByRole('button', { name: 'Automatic' }).click()
    await ordered('0,1')
    console.log('Call fits its window, people dragged to another place')
  }
  // Closing the window keeps the call, minimized in the tab.
  await bob.evaluate(() => documentPictureInPicture.window.close())
  await bob.locator('.call-interface.pip-mode .pip-toggle-btn').click()
  await bob.locator('.call-interface:not(.pip-mode)').waitFor()
  await playing('tab')
  // Expanding it from its window brings it back to the tab.
  await bob.locator('.pip-toggle-btn').click()
  await bob.waitForFunction(() => documentPictureInPicture.window)
  await playing('window')
  await bob.evaluate(() => documentPictureInPicture.window.document.querySelector('.pip-toggle-btn').click())
  await bob.waitForFunction(() => !documentPictureInPicture.window)
  await bob.locator('.call-interface:not(.pip-mode)').waitFor()
  await playing('tab')
  await bob.setViewportSize({ width: 390, height: 844 })
  console.log('Minimized call shown in its own window')
  // Bob shares his screen. Everyone sees it large and whole, and his camera comes back after.
  for (const page of [alice, bob]) await page.setViewportSize({ width: 1280, height: 800 })
  const sentVideo = () => bob.evaluate(() =>
    window.connections.at(-1).getSenders().find(sender => sender.track?.kind === 'video').track.label)
  const camera = await sentVideo()
  const shared = alice.locator('.video-grid.presenting .video-container.remote.presenter video')
  for (const stop of ['browser', 'button']) {
    await bob.getByTitle('Share screen').click()
    await shared.waitFor()
    assert.match(await sentVideo(), /^screen/)
    await alice.waitForFunction(() => document.querySelector('.video-container.presenter video').videoWidth >= 1280)
    assert.equal(await shared.evaluate(video => getComputedStyle(video).objectFit), 'contain')
    const big = await alice.locator('.video-container.presenter').boundingBox()
    const small = await alice.locator('.video-container.local').boundingBox()
    assert.ok(big.width * big.height > small.width * small.height * 4, 'The shared screen is not large')
    await bob.locator('.video-container.local.presenter').waitFor()
    assert.ok(await bob.getByTitle('Stop video').isDisabled())
    if (stop === 'browser') {
      await bob.evaluate(() => window.connections.at(-1).getSenders()
        .find(sender => sender.track?.label.startsWith('screen')).track.dispatchEvent(new Event('ended')))
    } else {
      await bob.getByTitle('Stop sharing').click()
    }
    await alice.locator('.video-grid.presenting').waitFor({ state: 'detached' })
    assert.equal(await sentVideo(), camera)
    assert.ok(!(await bob.getByTitle('Stop video').isDisabled()))
  }
  // Any picture can be shown whole or cropped to fill its tile. Bob's camera starts cropped.
  const fit = () => alice.locator('.video-container.remote video').evaluate(video => getComputedStyle(video).objectFit)
  assert.equal(await fit(), 'cover')
  await alice.locator('.video-container.remote').getByTitle('Show whole picture').click()
  assert.equal(await fit(), 'contain')
  await alice.locator('.video-container.remote').getByTitle('Crop to fill').click()
  assert.equal(await fit(), 'cover')
  // While sharing, the settings offer the quality of the shared screen.
  await bob.getByTitle('Share screen').click()
  await shared.waitFor()
  const sentAs = (fps, bitrate) => bob.waitForFunction(([fps, bitrate]) => {
    const sender = window.connections.at(-1).getSenders().find(s => s.track?.kind === 'video')
    return sender.track.getConstraints().frameRate?.max === fps &&
      sender.getParameters().encodings[0].maxBitrate === bitrate
  }, [fps, bitrate], { timeout: 20000 })
  // Auto starts at FHD 30fps and climbs, because this connection is fast.
  await sentAs(30, 3000000)
  await sentAs(30, 5000000)
  await bob.getByTitle('Call settings').click()
  const menu = bob.locator('.call-menu')
  assert.deepEqual(await menu.locator('.call-menu-title').allTextContents(), ['Layout', 'Screen share quality'])
  assert.deepEqual(await menu.locator('.quality-option').allTextContents(), [
    'Automatic', 'Manual (hold and drag to arrange)',
    'Auto (adapts to connection)', 'HD 10fps', 'HD 30fps', 'FHD 10fps', 'FHD 30fps',
    'QHD 10fps', 'QHD 30fps', 'UHD 10fps', 'UHD 30fps'
  ])
  await menu.getByText('UHD 30fps').click()
  await sentAs(30, 10000000)
  await bob.getByTitle('Call settings').click()
  await menu.getByText('HD 10fps', { exact: true }).click()
  await sentAs(10, 800000)
  // Alice zooms in up to 5x, moves around and goes back.
  const tile = alice.locator('.video-container.presenter')
  const level = tile.locator('.zoom-controls span')
  const view = () => tile.locator('video').evaluate(video => video.style.transform)
  const box = await tile.boundingBox()
  await alice.mouse.move(box.x + box.width * 0.75, box.y + box.height / 2)
  await alice.mouse.wheel(0, -300)
  await alice.waitForFunction(() => document.querySelector('.zoom-controls span').textContent !== '100%')
  while (await tile.getByTitle('Zoom in').isEnabled()) await tile.getByTitle('Zoom in').click()
  assert.equal(await level.textContent(), '500%')
  const zoomed = await view()
  await alice.mouse.move(box.x + box.width / 2, box.y + box.height / 2)
  await alice.mouse.down()
  await alice.mouse.move(box.x + box.width / 2 - 120, box.y + box.height / 2 - 60, { steps: 5 })
  await alice.mouse.up()
  assert.notEqual(await view(), zoomed, 'Dragging did not move the picture')
  await tile.getByTitle('Reset zoom').click()
  assert.equal(await level.textContent(), '100%')
  assert.equal(await view(), 'translate(0px, 0px) scale(1)')
  await bob.getByTitle('Stop sharing').click()
  await alice.locator('.video-grid.presenting').waitFor({ state: 'detached' })
  // Sharing also starts from the call's own window.
  await bob.locator('.pip-toggle-btn').click()
  await bob.waitForFunction(() => documentPictureInPicture.window?.document.querySelector('.call-interface'))
  const ownWindow = bob.context().pages().find(page => page !== bob && page.url() === 'about:blank')
  await ownWindow.getByTitle('Share screen').click()
  await shared.waitFor()
  await ownWindow.getByTitle('Stop sharing').click()
  await alice.locator('.video-grid.presenting').waitFor({ state: 'detached' })
  await bob.evaluate(() => documentPictureInPicture.window.close())
  await bob.locator('.call-interface.pip-mode .pip-toggle-btn').click()
  await bob.locator('.call-interface:not(.pip-mode)').waitFor()
  for (const page of [alice, bob]) await page.setViewportSize({ width: 390, height: 844 })
  console.log('Screen shared large and camera back after')
  // The call goes on while Alice visits the home screen and comes back.
  const callState = () => alice.evaluate(() => ({
    connections: window.connections.length,
    live: window.tracks.filter(t => t.readyState === 'live').length,
    played: document.querySelector('.video-container.remote video').currentTime,
    height: document.querySelector('.call-interface').getBoundingClientRect().height
  }))
  const started = await callState()
  await alice.locator('.pip-toggle-btn').click()
  await alice.locator('.mobile-menu-btn').click()
  await alice.locator('.call-info').getByText('in family').waitFor()
  await alice.waitForTimeout(400)
  assert.ok((await alice.getByRole('heading', { name: 'Chats' }).boundingBox()).y >= 52)
  await alice.locator('.call-info').click()
  await alice.waitForTimeout(500)
  assert.equal((await callState()).height, 844)
  await alice.locator('.pip-toggle-btn').click()
  await enter(alice)
  await alice.locator('.chat-header').waitFor()
  await alice.waitForTimeout(500)
  const { connections, live, played } = await callState()
  assert.deepEqual([connections, live], [started.connections, started.live])
  assert.ok(live && played > started.played + 1)
  console.log('Call continued on the home screen')
  for (const page of [bob, alice]) {
    await page.locator('.end-call-btn').click()
    await page.setViewportSize({ width: 1440, height: 960 })
  }
  console.log('Phone call heard and seen on both sides')
  assert.equal(await bob.locator('.toast').count(), 0, 'A message from long ago would cover the Answer button')
  // Alice rings Bob from New chat. Both are on phones, where the sidebar is hidden. Bob's other device rings too.
  for (const page of [alice, bob]) await page.setViewportSize({ width: 390, height: 844 })
  await openTab(alice, 'People')
  await alice.getByLabel('Search people').fill('')
  for (const page of [alice, bob]) await page.evaluate(() => { window.slowNetwork = true })
  let clock = Date.now()
  await alice.getByTitle('Call bob').click()
  for (const page of [bob, device]) await page.getByText('alice is calling').waitFor()
  assert.ok(Date.now() - clock < 2500, 'Slow to ring: ' + (Date.now() - clock))
  const answer = await bob.getByTitle('Answer').boundingBox()
  assert.ok(answer.x >= 0 && answer.x + answer.width <= 390 && answer.y >= 0 && answer.y < 300)
  clock = Date.now()
  await bob.getByTitle('Answer').click()
  await device.getByText('alice is calling').waitFor({ state: 'detached' })
  await alice.locator('.active-call').getByText(/0:0\d · bob/).waitFor()
  await bob.locator('.active-call').getByText(/0:0\d · alice/).waitFor()
  assert.ok(Date.now() - clock < 2500, 'Slow to answer: ' + (Date.now() - clock))
  // Nobody can start another call now.
  assert.ok(await alice.getByTitle('In a call with bob').isDisabled())
  for (const button of ['.audio-call-btn', '.video-call-btn']) assert.ok(await bob.locator(button).isDisabled())
  for (const page of [alice, bob]) await page.evaluate(() => { window.slowNetwork = false })
  assert.equal((await bob.locator('.active-call').boundingBox()).height, 52)
  // Alice silences Bob for herself and picks another microphone and sound output.
  const heard = page => page.evaluate(async () => {
    const media = document.querySelector('.call-sound') || document.querySelectorAll('.voice-call audio')[1]
    const output = (await navigator.mediaDevices.enumerateDevices()).find(d => d.kind === 'audiooutput' && d.deviceId === media.sinkId)
    return [media.muted, media.paused, output?.label || 'default'].join()
  })
  const hears = async (page, expected) => {
    for (let i = 0; i < 20 && await heard(page) !== expected; i++) await page.waitForTimeout(100)
    assert.equal(await heard(page), expected)
  }
  await hears(alice, 'false,false,default')
  await alice.getByTitle('Mute bob for me').click()
  await alice.locator('.active-call').getByTitle('Choose microphone and sound output').click()
  await alice.locator('.call-menu').getByText('Fake Audio Output 2').click()
  await hears(alice, 'true,false,Fake Audio Output 2')
  await alice.locator('.active-call').getByTitle('Choose microphone and sound output').click()
  const menuBox = await alice.locator('.call-menu').boundingBox()
  assert.ok(menuBox.x >= 0 && menuBox.x + menuBox.width <= 390 && menuBox.y >= 52)
  await alice.locator('.call-menu').getByText('Fake Audio Input 1').click()
  await alice.waitForFunction(() => window.connections.at(-1).getSenders()[0].track.label === 'Fake Audio Input 1')
  await hears(bob, 'false,false,default')
  await alice.getByTitle('Unmute bob for me').click()
  await hears(alice, 'false,false,Fake Audio Output 2')
  assert.ok((await bob.locator('.chat-header').boundingBox()).y >= 52)
  await alice.getByTitle('Hang up').click()
  for (const page of [alice, bob]) await page.locator('.active-call').waitFor({ state: 'detached' })
  // The other device can answer as well, and a cancelled call stops ringing everywhere.
  await alice.getByTitle('Call bob').click()
  await device.getByTitle('Answer').click()
  await bob.getByText('alice is calling').waitFor({ state: 'detached' })
  await alice.locator('.active-call').getByText(/0:0\d · bob/).waitFor()
  await device.locator('.active-call').getByText(/0:0\d · alice/).waitFor()
  // Muting ended with the last call, the output is kept. Safari gets no list of outputs.
  await hears(alice, 'false,false,Fake Audio Output 2')
  await device.locator('.active-call').getByTitle('Choose microphone and sound output').click()
  await device.locator('.call-menu').getByText('no separate sound output choice').waitFor()
  assert.equal(await device.locator('.call-menu').getByText('Fake Audio Output').count(), 0)
  await device.getByTitle('Hang up').click()
  await alice.locator('.active-call').waitFor({ state: 'detached' })
  await alice.getByTitle('Call bob').click()
  for (const page of [bob, device]) await page.getByText('alice is calling').waitFor()
  await alice.getByTitle('Hang up').click()
  for (const page of [bob, device]) await page.getByText('alice is calling').waitFor({ state: 'detached' })
  await openTab(alice, 'Rooms')
  await enter(alice)
  await alice.locator('.message-content').first().waitFor()
  for (const page of [alice, bob]) await page.setViewportSize({ width: 1440, height: 960 })
  console.log('Direct call rang on both devices and was answered on each')
  // An edit stays in its room.
  await field.press('ArrowUp')
  await alice.locator('.reply-preview').getByText('Editing message').waitFor()
  await alice.locator('.room-item').filter({ hasText: 'bob' }).click()
  await alice.locator('.reply-preview').waitFor({ state: 'detached' })
  await holds('')
  // Two people have no room to tag.
  await field.fill('@')
  await suggestion.filter({ hasText: '@bob' }).waitFor()
  assert.equal(await suggestion.filter({ hasText: '@all' }).count(), 0)
  await field.fill('')
  // The end of a direct call shows in the chat of the two. A room call shows to everyone in the room.
  await alice.locator('.room-item').filter({ hasText: 'bob' }).click()
  await alice.locator('.system-message-content').getByText(/^Voice call ended · 0:\d\d$/).first().waitFor()
  await alice.locator('.room-item').filter({ hasText: 'family' }).click()
  await alice.locator('.system-message-content').getByText(/^Call ended · 0:\d\d$/).first().waitFor()
  assert.equal(await bob.locator('.call-banner').count(), 0)
  assert.ok(await alice.locator('.chat-header-expand-actions-btn').isHidden())
  await alice.locator('.video-call-btn').click()
  await alice.locator('.call-info').getByText(/1 in call · 0:0\d/).waitFor()
  await bob.locator('.room-item').filter({ hasText: 'family' }).locator('.room-call').waitFor()
  await bob.locator('.call-banner').getByText(/alice in a call · 0:\d\d/).waitFor()
  // From the list of chats on a phone, one tap opens the room and joins
  await bob.setViewportSize({ width: 390, height: 844 })
  await openTab(bob, 'Rooms')
  const card = bob.locator('.call-card').filter({ hasText: 'family' })
  await card.getByText(/alice · 0:\d\d/).waitFor()
  await card.getByRole('button', { name: 'Join' }).click()
  await bob.locator('.call-info').getByText(/2 in call/).waitFor()
  await bob.locator('.end-call-btn').click()
  await bob.locator('.chat-header .room-name').getByText('family').waitFor()
  await bob.setViewportSize({ width: 1440, height: 960 })
  await bob.reload()
  await bob.locator('.room-item').filter({ hasText: 'family' }).click()
  await bob.locator('.call-banner').getByTitle('Join with video').click()
  await bob.locator('.end-call-btn').waitFor()
  await bob.locator('.call-banner').waitFor({ state: 'detached' })
  await openTab(device, 'People')
  assert.ok(await device.locator('.user-call-icon').isDisabled())
  await openTab(device, 'Rooms')
  // Calls that came and went do not count as unread. The one that Alice cancelled is a missed call.
  assert.equal(await bob.locator('.room-item .unread-badge').count(), 1)
  assert.equal(await bob.locator('.room-item').filter({ hasText: 'alice' }).locator('.unread-badge').innerText(), '1')
  console.log('Running call shown in the room and joined from there')
  await alice.locator('.video-container.remote:not(.loading)').waitFor()
  const inspect = () => alice.evaluate(async () => {
    const pc = window.connections.at(-1)
    const stats = [...(await pc.getStats()).values()]
    const pair = stats.find(s => s.type === 'candidate-pair' && s.state === 'succeeded' && s.nominated)
    const limit = pc.getSenders().find(s => s.track?.kind === 'video').getParameters().encodings[0]?.maxBitrate
    if (!pair || !limit || !stats.some(s => s.type === 'inbound-rtp' && s.kind === 'video' && s.framesDecoded > 10)) return false
    const types = [pair.localCandidateId, pair.remoteCandidateId].map(id => stats.find(s => s.id === id).candidateType)
    return { relayed: types.every(t => t === 'relay'), limited: limit <= 1500000 }
  })
  let call
  for (let i = 0; i < 30 && !(call = await inspect()); i++) await alice.waitForTimeout(500)
  assert.deepEqual(call, { relayed: Boolean(process.env.TURN_URL), limited: true })
  console.log('Synthetic video call connected', process.env.TURN_URL ? 'through the relay' : 'directly')
  // Another microphone and camera, keeping the microphone muted.
  const label = kind => alice.evaluate(kind => {
    const { track } = window.connections.at(-1).getSenders().find(s => s.track?.kind === kind)
    return [track.label, track.enabled, track.readyState].join()
  }, kind)
  await alice.getByTitle('Mute', { exact: true }).click()
  await alice.getByTitle('Choose microphone').click()
  await alice.locator('.call-menu').getByText('Fake Audio Input 2').click()
  await alice.locator('.call-menu').waitFor({ state: 'detached' })
  await alice.waitForFunction(() => !document.querySelector('.device-menu-btn').disabled)
  assert.equal(await label('audio'), 'Fake Audio Input 2,false,live')
  await alice.waitForTimeout(1500)
  assert.equal(await bob.locator('.video-container.remote.speaking').count(), 0)
  await alice.getByTitle('Unmute').click()
  await speaks(alice, 'local')
  await speaks(bob, 'remote')
  // Edge's fake_device_1 never sends any video, so use the one after it.
  await alice.getByTitle('Choose camera').click()
  await alice.locator('.call-menu').getByText('fake_device_2').click()
  await alice.waitForFunction(() => !document.querySelector('.device-menu-btn').disabled)
  assert.equal(await label('video'), 'fake_device_2,true,live')
  const frames = () => bob.evaluate(() => document.querySelector('.video-container.remote video').getVideoPlaybackQuality().totalVideoFrames)
  const seen = await frames()
  await bob.waitForTimeout(1500)
  assert.ok(await frames() > seen)
  await alice.getByTitle('Choose microphone').click()
  await alice.locator('.call-menu .active').first().waitFor()
  assert.deepEqual(await alice.locator('.call-menu .active').allTextContents(), ['Fake Audio Input 2', 'Fake Audio Output 2'])
  console.log('Microphone and camera switched during the call')
  await alice.getByTitle('Mute bob for me').click()
  await hears(alice, 'true,false,Fake Audio Output 2')
  await hears(bob, 'false,false,default')
  // An unplugged output falls back to the default one, and comes back.
  const plug = there => alice.evaluate(there => {
    const devices = navigator.mediaDevices
    window.listDevices ??= devices.enumerateDevices.bind(devices)
    devices.enumerateDevices = async () => (await window.listDevices()).filter(d => there || d.label !== 'Fake Audio Output 2')
    devices.dispatchEvent(new Event('devicechange'))
  }, there)
  await plug(false)
  await hears(alice, 'true,false,default')
  await plug(true)
  await hears(alice, 'true,false,Fake Audio Output 2')
  // The system switching to another device moves the sound without a trace, so the picked output is set anew.
  await alice.evaluate(() => {
    const sound = document.querySelector('.call-sound')
    window.sinks = []
    sound.setSinkId = id => { window.sinks.push(id); return HTMLMediaElement.prototype.setSinkId.call(sound, id) }
  })
  await plug(true)
  await alice.waitForFunction(() => window.sinks.length === 2 && window.sinks[0] === '' && window.sinks[1])
  await hears(alice, 'true,false,Fake Audio Output 2')
  await alice.getByTitle('Choose microphone').click()
  console.log('Bob silenced for Alice only, and sound output switched')
  // Hanging up with a menu open leaves nothing behind.
  await alice.locator('.end-call-btn').click()
  await alice.locator('.chat-header .audio-call-btn').waitFor()
  assert.equal(await alice.locator('.call-menu, .quality-option').count(), 0)
  await alice.locator('.call-banner').getByTitle('Join with video').click()
  await alice.locator('.video-container.remote:not(.loading)').waitFor()
  assert.equal(await label('audio'), 'Fake Audio Input 2,true,live')
  // Browsers without windows that stay on top, like Firefox and Safari, keep the pop-up in the tab.
  await alice.evaluate(() => Object.defineProperty(window, 'documentPictureInPicture', { value: undefined }))
  const popup = alice.locator('.call-interface')
  for (let i = 0; i < 2; i++) {
    await alice.locator('.pip-toggle-btn').click()
    await alice.waitForTimeout(400)
    const { x, y, width, height } = await popup.boundingBox()
    assert.ok(width < 450 && height < 350 && x > 900 && y > 600, 'The desktop pop-up is misplaced')
    await popup.locator('.call-info').click()
    assert.ok(await alice.locator('.call-interface.pip-mode').isVisible())
    await alice.locator('.pip-toggle-btn').click()
    await alice.waitForTimeout(400)
    assert.equal((await popup.boundingBox()).width, 1440)
  }
  const rotated = alice.waitForResponse(r => r.url().endsWith('/keys') && r.request().method() === 'POST' && r.ok())
  const removed = await alice.evaluate(async () => {
    const result = await fetch('/api/rooms/members/remove', {
      method: 'POST',
      headers: { 'X-Chat-Request': '1', 'Content-Type': 'application/json' },
      body: JSON.stringify({ room_name: 'family', username: 'bob' })
    })
    return result.status
  })
  assert.equal(removed, 200)
  await rotated
  for (const page of [bob, device]) {
    await page.locator('.room-item').filter({ hasText: 'family' }).waitFor({ state: 'detached' })
    assert.equal(await page.evaluate(async () => (await fetch('/api/messages?room=family', {
      headers: { 'X-Chat-Request': '1' }
    })).status), 403)
  }
  await bob.waitForFunction(() => window.tracks.length && window.tracks.every(t => t.readyState === 'ended'))
  await alice.locator('.video-container.remote').waitFor({ state: 'detached' })
  await alice.locator('.end-call-btn').click()
  console.log('Removal blocked both devices and stopped media tracks')
  assert.ok(await alice.evaluate(async () => {
    const db = await new Promise(resolve => {
      const request = indexedDB.open('ChatAppE2EE')
      request.onsuccess = () => resolve(request.result)
    })
    const records = await new Promise(resolve => {
      const request = db.transaction('keys').objectStore('keys').getAll()
      request.onsuccess = () => resolve(request.result)
    })
    db.close()
    return records.some(x => x instanceof CryptoKey && !x.extractable) &&
      records.filter(x => x.version === 1).length >= 2 &&
      records.every(x => x instanceof CryptoKey || (x.iv.length === 12 && x.ciphertext instanceof ArrayBuffer)) &&
      Object.keys(localStorage).some(k => k.startsWith('chat.peer.'))
  }))
  // Simulate a pre-upgrade IndexedDB record, then check automatic migration.
  await alice.evaluate(async () => {
    const db = await new Promise(resolve => {
      const request = indexedDB.open('ChatAppE2EE')
      request.onsuccess = () => resolve(request.result)
    })
    await new Promise(resolve => {
      const tx = db.transaction('keys', 'readwrite')
      tx.objectStore('keys').put('legacy-test', 'groupKey_old')
      tx.oncomplete = resolve
    })
    db.close()
  })
  await alice.reload()
  await enter(alice)
  await alice.locator('.message-content').getByText(text).first().waitFor()
  assert.ok(await alice.evaluate(async () => {
    const db = await new Promise(resolve => {
      const request = indexedDB.open('ChatAppE2EE')
      request.onsuccess = () => resolve(request.result)
    })
    const result = await new Promise(resolve => {
      const request = db.transaction('keys').objectStore('keys').get('groupKey_old')
      request.onsuccess = () => resolve(request.result)
    })
    db.close()
    return result.version === 1 && result.ciphertext instanceof ArrayBuffer
  }))
  console.log('Retained member can read local history after rotation and reload')
  // Carol signs up but stops before her encryption keys are made.
  let carol = await open()
  await carol.locator('.link-button').click()
  await carol.getByPlaceholder('Username').fill('carol')
  await carol.getByPlaceholder('Invitation code').fill(process.env.TEST_INVITE_carol)
  await carol.getByPlaceholder('Email').fill('carol@test.invalid')
  await carol.locator('input[type=password]').fill(password)
  await carol.locator('form button[type=submit]').click()
  await carol.locator('.word-text').first().waitFor()
  await carol.context().close()
  // A room with her in it still works for the others.
  await alice.reload()
  await alice.getByTitle('New chat').waitFor()
  await createRoom(alice)
  await alice.getByPlaceholder('Group name').fill('trio')
  for (const name of ['bob', 'carol']) await alice.locator('.user-item-selectable').filter({ hasText: name }).click()
  // The page makes the key, then fetches the finished one
  let posted = false
  const keyReady = new Promise(resolve => alice.on('response', function ready (response) {
    if (!response.url().endsWith('/trio/keys')) return
    if (response.request().method() === 'POST') posted = response.ok()
    else if (posted) resolve(alice.off('response', ready))
  }))
  await alice.locator('.create-btn').click()
  await keyReady
  await alice.waitForTimeout(300)
  await field.fill('before carol')
  await field.press('Enter')
  // The list shows the message of a chat that was never opened here
  await bob.locator('.room-item').filter({ hasText: 'trio' }).getByText('alice: before carol').waitFor()
  await bob.locator('.room-item').filter({ hasText: 'trio' }).click()
  await bob.locator('.message-content').getByText('before carol').waitFor()
  // Once she signs in, she gets the key for what comes next.
  const rotations = await alice.locator('.system-message-content').filter({ hasText: 'Room keys rotated' }).count()
  carol = await open()
  await carol.getByPlaceholder('Username').fill('carol')
  await carol.locator('input[type=password]').fill(password)
  await carol.locator('form button[type=submit]').click()
  await carol.locator('.word-text').first().waitFor()
  const carolWords = await carol.locator('.word-text').allTextContents()
  await carol.locator('.continue-button').click()
  await carol.locator('.verification-input').fill(carolWords.join(' '))
  await carol.locator('.verify-button').click()
  await carol.locator('.skip-button').click()
  await carol.locator('.room-item').filter({ hasText: 'trio' }).click()
  await alice.waitForFunction(([count]) => [...document.querySelectorAll('.system-message-content')]
    .filter(m => m.textContent.includes('Room keys rotated')).length > count, [rotations])
  // Reopened so the new key is surely in use
  await alice.reload()
  await alice.locator('.room-item').filter({ hasText: 'trio' }).click()
  await alice.locator('.message-content').getByText('before carol').waitFor()
  await field.fill('after carol')
  await field.press('Enter')
  for (const page of [bob, carol]) await page.locator('.message-content').getByText('after carol').waitFor()
  // Only people in the room are suggested when tagging.
  const suggested = async () => {
    await field.fill('@')
    await alice.locator('.mention-suggestion').first().waitFor()
    const names = await alice.locator('.mention-suggestion').allTextContents()
    await field.fill('')
    await alice.locator('.mention-suggestion').first().waitFor({ state: 'detached' })
    return names.join()
  }
  assert.match(await suggested(), /@bob.*@carol|@carol.*@bob/)
  await alice.locator('.room-item').filter({ hasText: 'family' }).click()
  await alice.locator('.chat-header .room-name').getByText('family').waitFor()
  const inFamily = await suggested()
  // Bob was removed from it earlier, and Carol was never in it
  assert.match(inFamily, /@all/)
  assert.doesNotMatch(inFamily, /@bob|@carol/)
  console.log('Only room members suggested for tagging')

  // The same people again: offer the room they have, and make another only when declined
  const newRoom = async (name, people) => {
    await createRoom(alice)
    await alice.getByPlaceholder('Group name').fill(name)
    for (const person of people) await alice.locator('.user-item-selectable').filter({ hasText: person }).click()
    await alice.locator('.create-btn').click()
  }
  const roomCount = await alice.locator('.room-item').count()
  await newRoom('trio two', ['bob', 'carol'])
  await alice.locator('.room-dialog [role=status]').getByText('trio').waitFor()
  await alice.getByRole('button', { name: 'Use existing' }).click()
  await alice.locator('.chat-header .room-name').getByText('trio', { exact: true }).waitFor()
  assert.equal(await alice.locator('.room-item').count(), roomCount)
  await newRoom('trio two', ['bob', 'carol'])
  await alice.getByRole('button', { name: 'Create new room' }).click()
  await alice.locator('.chat-header .room-name').getByText('trio two').waitFor()
  await alice.locator('.room-item .room-name').getByText('trio two').waitFor()
  console.log('Existing room offered for the same members')
  // Only opening a direct chat has no effect. The key and the chat come with the first message.
  const roomNamed = (page, name) => page.locator('.room-item .room-name').getByText(name, { exact: true })
  const keysMade = []
  alice.on('request', request => request.method() === 'POST' && /dm_\w+\/keys$/.test(request.url()) && keysMade.push(request.url()))
  const messageCarol = async () => {
    await openTab(alice, 'People')
    await alice.getByTitle('Message carol', { exact: true }).click()
    await alice.getByPlaceholder('Message carol...').waitFor()
    await roomNamed(alice, 'carol').waitFor()
  }
  await messageCarol()
  await alice.waitForTimeout(1000)
  await roomNamed(alice, 'trio two').click()
  await roomNamed(alice, 'carol').waitFor({ state: 'detached' })
  assert.deepEqual(keysMade, [])
  assert.equal(await roomNamed(carol, 'alice').count(), 0)
  await messageCarol()
  // What is typed while the key is on its way stays, and a message that failed comes back
  let failing = true
  await alice.route(/dm_\w+\/keys$/, async route => {
    await new Promise(resolve => setTimeout(resolve, 500))
    return failing ? route.abort() : route.continue()
  })
  await field.fill('Hi Carol')
  await field.press('Enter')
  await field.fill('Typed meanwhile')
  await alice.waitForFunction(() => document.querySelector('.input-area textarea').value === 'Hi Carol\nTyped meanwhile')
  failing = false
  await field.fill('Hi Carol')
  await field.press('Enter')
  await field.press('Enter')
  await field.fill('Typed meanwhile')
  await carol.locator('.room-item').filter({ hasText: 'alice' }).getByText('Hi Carol').waitFor()
  assert.equal(await field.inputValue(), 'Typed meanwhile')
  await field.fill('')
  await alice.unroute(/dm_\w+\/keys$/)
  await roomNamed(carol, 'alice').click()
  await carol.locator('.message-content').getByText('Hi Carol').waitFor()
  await alice.waitForTimeout(500)
  assert.equal(await carol.locator('.message-content').getByText('Hi Carol').count(), 1)
  assert.equal(keysMade.length, 1)
  await roomNamed(alice, 'trio two').click()
  await alice.locator('.chat-header .room-name').getByText('trio two').waitFor()
  console.log('Direct chat starts with its first message')
  // Opening another chat stops a recording, which waits in its own chat.
  const memoBar = alice.locator('.voice-memo-bar')
  await field.fill('Unfinished text')
  await alice.locator('.voice-memo-button').click()
  await alice.locator('.voice-memo-live span').nth(5).waitFor({ state: 'attached' })
  assert.equal(await alice.locator('.input-area textarea').isVisible(), false)
  await alice.getByLabel('Pause recording').click()
  await alice.locator('.room-item .room-name').getByText('trio', { exact: true }).click()
  await memoBar.waitFor({ state: 'hidden' })
  await field.waitFor()
  await alice.locator('.room-item .room-name').getByText('trio two').click()
  await memoBar.getByLabel('Play voice memo').waitFor()
  await memoBar.getByLabel('Delete recording').click()
  await memoBar.waitFor({ state: 'detached' })
  assert.equal(await field.inputValue(), 'Unfinished text')
  await field.fill('')
  console.log('Voice memo waits in the chat it was recorded in')

  // On a touch screen the keyboard opens only on request, and stays open after sending
  const phone = await alice.context().newCDPSession(alice)
  await phone.send('Emulation.setTouchEmulationEnabled', { enabled: true })
  await alice.reload()
  assert.ok(await alice.evaluate(() => matchMedia('(pointer: coarse)').matches))
  await alice.locator('.room-item').filter({ has: alice.locator('.room-name').getByText('trio', { exact: true }) }).click()
  await alice.locator('.message-content').getByText('after carol').waitFor()
  await alice.waitForTimeout(500)
  const boxFocused = () => field.evaluate(box => box === document.activeElement)
  assert.equal(await boxFocused(), false, 'Keyboard opened with the room')
  const tapOn = async target => {
    const { x, y, width, height } = await target.boundingBox()
    await phone.send('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: [{ x: x + width / 2, y: y + height / 2 }] })
    await phone.send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] })
  }
  await tapOn(field)
  assert.ok(await boxFocused())
  await alice.keyboard.type('from a phone')
  await tapOn(alice.locator('.send-button'))
  await bob.locator('.room-item').filter({ has: bob.locator('.room-name').getByText('trio', { exact: true }) }).click()
  await bob.waitForFunction(() => { // Each name in the colour of the person
    const names = [...document.querySelectorAll('.messages .message-username')]
    return names.length > 1 && names.every(name => name.style.color)
  })
  await bob.locator('.message-content').getByText('from a phone').waitFor()
  assert.ok(await boxFocused(), 'Keyboard closed after sending')
  await phone.send('Emulation.setTouchEmulationEnabled', { enabled: false })
  await phone.detach()
  console.log('Touch keyboard opens on request and stays open')
  assert.equal(errors.length, 0, errors.join())
  await carol.context().close()
  console.log('Room works before a member sets up encryption, and includes them after')

  // Bob changes his profile on one device. Alice and his other device follow.
  await alice.setViewportSize({ width: 1440, height: 960 })
  await device.setViewportSize({ width: 1440, height: 960 })
  await openTab(device, 'You')
  await openTab(alice, 'People')
  await alice.getByLabel('Search people').fill('')
  const tab = device.locator('.user-tab')
  await tab.getByLabel('Display name').fill('alice')
  await tab.getByRole('button', { name: 'Save' }).click()
  await device.getByText('Someone else uses this name').waitFor()
  await tab.getByLabel('Display name').fill('Bobby Tables')
  await tab.getByRole('button', { name: 'Save' }).click()
  await alice.locator('.person-name').getByText('Bobby Tables').waitFor()
  await tab.getByRole('radio', { name: 'Do not disturb' }).click()
  await alice.locator('.user-item .person-status').getByText('Do not disturb').waitFor()
  await alice.locator('.user-item .status-dot.dnd').waitFor()
  await tab.locator('.user-tab-profile .status-dot.dnd').waitFor()
  // Also in their chat
  await alice.locator('.person-name').getByText('Bobby Tables').click()
  await alice.locator('.chat-header .room-name').getByText('Bobby Tables').waitFor()
  await alice.getByPlaceholder('Message Bobby Tables...').waitFor()
  await alice.locator('.chat-header .person-status').getByText('Do not disturb').waitFor()
  // The date is at the top of the chat, and its messages only show the time. Phones leave out the icons
  await alice.locator('.message-day-label').getByText('Today', { exact: true }).waitFor()
  assert.match(await alice.locator('.messages .message-timestamp').last().textContent(), /^\d{2}:\d{2}( \(edited\))?$/)
  for (const [width, shown] of [[390, false], [1440, true]]) {
    await alice.setViewportSize({ width, height: 960 })
    for (const icon of await alice.locator('.messages .message-avatar').all()) assert.equal(await icon.isVisible(), shown)
  }
  // Their card shows the rooms both are in. He was removed from the first one.
  const about = alice.getByRole('dialog', { name: 'Bobby Tables' })
  await alice.locator('.chat-header').getByTitle('About Bobby Tables').click()
  await about.getByText('Do not disturb').waitFor()
  assert.deepEqual((await about.locator('.person-card-room').allTextContents()).map(text => text.replace(/^[A-Z]+(?=[a-z])/, '')).sort(),
    ['trio', 'trio two'])
  await about.locator('.person-card-room').filter({ hasText: 'trio two' }).click()
  await about.waitFor({ state: 'detached' })
  await alice.locator('.chat-header .room-name').getByText('trio two').waitFor()
  await enter(alice)
  await alice.locator('.chat-header .room-name').getByText('family').waitFor()
  // A chat that just opened does not take over the search field
  await alice.getByLabel('Search chats and people').focus()
  await alice.waitForTimeout(400)
  assert.ok(await alice.getByLabel('Search chats and people').evaluate(field => field === document.activeElement))
  // One list, which can show a part. The open chat stays in it.
  const listed = () => alice.locator('.room-item .room-name').allTextContents()
  const everything = await listed()
  await alice.getByRole('button', { name: 'Direct', exact: true }).click()
  await alice.locator('.room-item .room-name').getByText('trio two').waitFor({ state: 'detached' })
  assert.ok((await listed()).includes('Bobby Tables') && (await listed()).includes('family'))
  await alice.getByRole('button', { name: 'Rooms', exact: true }).click()
  await alice.locator('.room-item .room-name').getByText('Bobby Tables').waitFor({ state: 'detached' })
  await alice.getByRole('button', { name: 'All', exact: true }).click()
  await alice.locator('.room-item .room-name').getByText('Bobby Tables').waitFor()
  assert.deepEqual(await listed(), everything)
  // A search finds chats, and people by their username
  await alice.getByLabel('Search chats and people').fill('trio t')
  await alice.locator('.room-item .room-name').getByText('family').waitFor({ state: 'detached' })
  assert.deepEqual(await listed(), ['trio two'])
  await alice.getByLabel('Search chats and people').fill('bob')
  await alice.locator('.room-item .room-name').getByText('trio two').waitFor({ state: 'detached' })
  assert.equal(await alice.locator('.room-item .room-name, .person-name').getByText('Bobby Tables').count(), 1)
  await alice.getByLabel('Search chats and people').fill('')
  await alice.locator('.chat-header .person-status').getByText(/^\d+ members?$/).waitFor()
  // A background belongs to one person and one room, and is still there after a reload
  const background = page => page.locator('.messages').evaluate(node => getComputedStyle(node).backgroundImage)
  const trio = async page => {
    await page.locator('.room-item .room-name').getByText('trio', { exact: true }).click()
    await page.locator('.chat-header .room-name').getByText('trio', { exact: true }).waitFor()
  }
  await trio(alice)
  // The room list is asked for before the choice and arrives after it
  let listAsked, releaseList
  const asked = new Promise(resolve => { listAsked = resolve })
  const released = new Promise(resolve => { releaseList = resolve })
  await alice.route('**/api/rooms', async route => {
    const response = await route.fetch()
    listAsked()
    await released
    await route.fulfill({ response })
  }, { times: 1 })
  await tab.getByRole('radio', { name: 'Away' }).click()
  await asked
  await alice.getByTitle('Room settings').click()
  const chosen = alice.waitForResponse(r => r.url().endsWith('/trio/background') && r.ok())
  await alice.getByRole('radio', { name: 'Deep sea' }).click()
  await chosen
  const listAgain = alice.waitForRequest(r => r.url().endsWith('/api/rooms'))
  releaseList()
  await (await listAgain).response()
  assert.match(await background(alice), /sea-.*webp/, 'Background replaced by an older room list')
  await tab.getByRole('radio', { name: 'Do not disturb' }).click()
  await alice.reload()
  await trio(alice)
  await alice.locator('.messages.with-background').waitFor()
  assert.match(await background(alice), /sea-.*webp/)
  // Pointing at a message darkens the picture, but does not hide it
  const pointed = rows(alice).and(alice.locator(':not(.system)')).last()
  await pointed.hover()
  assert.match(await pointed.evaluate(node => getComputedStyle(node).backgroundColor), /^rgba\(.*, 0\.4\)$/)
  await openTab(device, 'Rooms')
  await trio(device)
  assert.equal(await background(device), 'none')
  await openTab(device, 'You')
  await alice.locator('.room-item .room-name').getByText('Bobby Tables').click()
  await alice.locator('.chat-header .room-name').getByText('Bobby Tables').waitFor()
  assert.equal(await background(alice), 'none')
  // The status goes below the name, so it takes no width from it on a phone
  await alice.setViewportSize({ width: 320, height: 640 })
  assert.ok(await alice.locator('.room-title').evaluate(({ children: [name, status] }) =>
    name.getBoundingClientRect().bottom <= status.getBoundingClientRect().top), 'Status beside the name')
  await alice.setViewportSize({ width: 1440, height: 960 })
  await openTab(alice, 'People')
  await openTab(device, 'Rooms')
  await device.locator('.room-item .room-name').getByText('alice', { exact: true }).click()
  await device.locator('.chat-header .room-name').getByText('alice', { exact: true }).waitFor()
  await device.locator('[data-message-id]').first().waitFor()
  await device.locator('textarea:visible').first().fill('My new name')
  await device.keyboard.press('Enter')
  await alice.locator('.message', { hasText: 'My new name' }).locator('.message-username').getByText('Bobby Tables').waitFor()
  // An open chat catches up after the connection was lost
  await alice.context().setOffline(true)
  await alice.waitForTimeout(300)
  await device.locator('textarea:visible').first().fill('While you were offline')
  await device.keyboard.press('Enter')
  await device.locator('.message', { hasText: 'While you were offline' }).waitFor()
  assert.equal(await alice.locator('.message', { hasText: 'While you were offline' }).count(), 0)
  await alice.context().setOffline(false)
  await alice.locator('.message', { hasText: 'While you were offline' }).waitFor()
  await alice.locator('.message', { hasText: 'My new name' }).waitFor()
  // His name and photo open his card too
  for (const from of ['.message-username', '.message-avatar button']) {
    await alice.locator('.messages ' + from).last().click()
    await about.getByText('Do not disturb').waitFor()
    await about.getByLabel('Close').click()
    await about.waitFor({ state: 'detached' })
  }
  await openTab(device, 'You')
  // A call shows without ringing
  await device.evaluate(() => {
    window.played = 0
    const play = HTMLAudioElement.prototype.play
    HTMLAudioElement.prototype.play = function () { window.played++; return play.call(this) }
  })
  await alice.getByTitle('Call Bobby Tables').click()
  await device.locator('.incoming-call').waitFor()
  assert.equal(await device.evaluate(() => window.played), 0, 'Do not disturb should not ring')
  await alice.locator('.active-call').getByText('Calling Bobby Tables').waitFor()
  await alice.getByTitle('Hang up').click()
  await device.locator('.incoming-call').waitFor({ state: 'detached' })
  await tab.getByRole('radio', { name: 'Available' }).click()
  await alice.locator('.user-item .status-dot.available').first().waitFor()
  await alice.getByTitle('Call Bobby Tables').click()
  await device.locator('.incoming-call').waitFor()
  assert.ok(await device.evaluate(() => window.played) > 0, 'Available should ring')
  await alice.getByTitle('Hang up').click()
  await device.locator('.incoming-call').waitFor({ state: 'detached' })
  console.log('Display name and status shown to others, do not disturb silences calls')

  // He chooses who sees that he is online. They are in the same rooms.
  const his = alice.locator('.user-item').filter({ hasText: 'Bobby Tables' })
  const choose = name => tab.getByRole('radio', { name, exact: true }).click()
  await choose('Nobody')
  await his.locator('.status-dot.offline').waitFor()
  assert.equal(await his.locator('.user-last-seen, .person-status').count(), 0)
  assert.equal(await tab.locator('.user-tab-profile .status-dot.available').count(), 1)
  // Changing his mind before the answer arrives counts too
  await device.route('**/api/users/me', async route => {
    const response = await route.fetch()
    await new Promise(resolve => setTimeout(resolve, 700))
    await route.fulfill({ response })
  }, { times: 1 })
  await choose('People I share a chat with')
  await his.locator('.status-dot.available').waitFor()
  await choose('Nobody')
  await his.locator('.status-dot.offline').waitFor()
  await device.reload()
  await openTab(device, 'You')
  await device.waitForFunction(() => document.querySelector('input[name=presence]:checked')?.closest('label').textContent === 'Nobody')
  await choose('Everyone')
  await his.locator('.status-dot.available').waitFor()
  console.log('Online status hidden from others by choice')

  for (const width of [1440, 320, 390]) {
    await device.setViewportSize({ width, height: 800 })
    if (await tab.isHidden()) await openTab(device, 'You')
    await tab.waitFor()
    assert.ok(await tab.evaluate(node => node.scrollWidth <= node.clientWidth), 'Horizontal overflow in settings at ' + width)
  }

  const attached = Buffer.from(await device.evaluate(async () => {
    const canvas = Object.assign(document.createElement('canvas'), { width: 640, height: 400 })
    canvas.getContext('2d').fillRect(0, 0, 320, 400)
    return canvas.toDataURL('image/png').split(',')[1]
  }), 'base64')
  await tab.getByRole('button', { name: 'Send feedback' }).click()
  const form = device.locator('.feedback-dialog')
  await form.getByLabel('Suggestion').check()
  await form.getByLabel('Your feedback').fill('Please add a dark theme')
  await form.locator('input[type=file]').setInputFiles(
    [1, 2, 3, 4].map(n => ({ name: n + '.png', mimeType: 'image/png', buffer: attached })))
  await form.getByText('Up to 3 pictures').waitFor()
  assert.equal(await form.locator('.feedback-pictures img').count(), 3)
  await form.getByLabel('Remove picture 3').click()
  assert.ok(await form.evaluate(node => node.scrollWidth <= node.clientWidth), 'Horizontal overflow in feedback')
  await form.getByRole('button', { name: 'Send', exact: true }).click()
  await device.getByText('Your feedback was sent').waitFor()
  await form.waitFor({ state: 'detached' })
  await device.setViewportSize({ width: 1440, height: 960 })
  console.log('Feedback sent with pictures')

  await openTab(alice, 'You')
  await alice.getByRole('button', { name: 'Received feedback' }).click()
  await alice.locator('.feedback-dialog').getByText('Please add a dark theme').waitFor()
  await alice.waitForFunction(() => {
    const images = [...document.querySelectorAll('.feedback-dialog article img')]
    return images.length === 2 && images.every(image => image.naturalWidth === 640)
  })
  const inbox = alice.locator('.feedback-dialog')
  const state = inbox.getByRole('group', { name: 'State' })
  const show = inbox.getByRole('group', { name: 'Show' })
  await state.locator('[aria-pressed=true][aria-label="To do"]').waitFor()
  await state.getByRole('button', { name: 'Done' }).click()
  await inbox.locator('article.done').waitFor()
  await show.getByRole('button', { name: 'To do' }).click()
  await inbox.getByText('Nothing here.').waitFor()
  assert.equal(await inbox.locator('article').count(), 0)
  await show.getByRole('button', { name: 'Done' }).click()
  await inbox.locator('article.done').waitFor()
  await alice.locator('.feedback-dialog').getByLabel('Close').click()
  await alice.getByRole('button', { name: 'Received feedback' }).click()
  await alice.locator('.feedback-dialog article.done').waitFor()
  await state.locator('[aria-pressed=true][aria-label=Done]').waitFor()
  await alice.locator('.feedback-dialog').getByLabel('Close').click()
  assert.equal(await tab.getByRole('button', { name: 'Received feedback' }).count(), 0)
  console.log('Only the administrator reads feedback')
  await alice.getByRole('button', { name: 'App statistics' }).click()
  const stats = alice.getByRole('dialog', { name: 'App statistics' })
  assert.equal(await stats.locator('dd').first().textContent(), '3')
  await stats.getByLabel('Close').click()
  assert.equal(await tab.getByRole('button', { name: 'App statistics' }).count(), 0)

  // Changing the password ends his other session and keeps this one
  const changed = randomUUID()
  await tab.getByText('Change password', { exact: true }).first().click()
  await tab.getByLabel('Current password').fill(password)
  await tab.getByLabel('New password', { exact: true }).fill(changed)
  await tab.getByLabel('Repeat new password').fill(changed)
  await tab.getByRole('button', { name: 'Change password' }).click()
  await bob.getByPlaceholder('Username').waitFor()
  await device.getByText('Password changed').waitFor()
  await bob.getByPlaceholder('Username').fill('bob')
  await bob.locator('input[type=password]').fill(changed)
  await bob.locator('form button[type=submit]').click()
  await bob.getByTitle('New chat').waitFor()
  console.log('Password changed, other device signed out')

  // Turning on 2FA replaces the session of this device, which stays signed in
  await tab.getByText('Two-factor authentication').click()
  await tab.getByRole('button', { name: 'Set up' }).click()
  const secret = await device.locator('.secret-code').textContent()
  await fitsPhone(device, '.totp-modal')
  await device.locator('.next-button').click()
  await device.locator('.code-input').waitFor()
  await fitsPhone(device, '.totp-modal')
  await device.locator('.code-input').fill(await totp(secret))
  await device.locator('.verify-button').click()
  await bob.getByPlaceholder('Username').waitFor()
  await device.waitForLoadState()
  await openTab(device, 'You')
  await tab.locator('summary em').getByText('On', { exact: true }).waitFor()
  console.log('2FA turned on in settings')

  await tab.getByRole('button', { name: 'Sign out', exact: true }).click()
  await device.getByPlaceholder('Username').fill('bob')
  await device.locator('input[type=password]').fill(changed)
  await device.locator('form button[type=submit]').click()
  await device.locator('.totp-verify-modal').waitFor()
  await fitsPhone(device, '.totp-verify-modal')
  await device.locator('.totp-verify-cancel').click()
  assert.equal(errors.length, 0, errors.join())
  // Sign out other devices: Alice on a second device
  const second = await open()
  await second.getByPlaceholder('Username').fill('alice')
  await second.locator('input[type=password]').fill(password)
  await second.locator('form button[type=submit]').click()
  await second.locator('.recovery-input, textarea').first().waitFor()
  await fitsPhone(second, '.recovery-input-modal')
  alice.once('dialog', dialog => dialog.accept())
  await alice.getByRole('button', { name: 'Sign out other devices' }).click()
  await alice.getByText('Your other devices are signed out').waitFor()
  assert.equal(await second.evaluate(() => fetch('/api/users/me').then(r => r.status)), 401)
  assert.equal(await alice.evaluate(() => fetch('/api/users/me').then(r => r.status)), 200)
  console.log('Sign-out of this device and of the others verified')

  // Photos of people and rooms are adjusted the same way, and can be of any size
  const big = Buffer.from(await alice.evaluate(() => {
    const canvas = Object.assign(document.createElement('canvas'), { width: 2000, height: 1500 })
    const context = canvas.getContext('2d')
    const image = context.createImageData(2000, 1500)
    // Red on the left and blue on the right, with noise that PNG cannot make smaller
    for (let i = 0; i < image.data.length; i += 4) {
      const left = i / 4 % 2000 < 1000
      const [low, high] = [Math.random() * 60, 195 + Math.random() * 60]
      image.data.set([left ? high : low, Math.random() * 60, left ? low : high, 255], i)
    }
    context.putImageData(image, 0, 0)
    return canvas.toDataURL('image/png').split(',')[1]
  }), 'base64')
  assert.ok(big.length > 5 * 1024 * 1024)
  const adjust = alice.getByRole('dialog', { name: 'Adjust photo' })
  // Colours in the corners of the saved photo, clockwise from the top left
  const corners = url => alice.evaluate(async url => {
    const photo = await createImageBitmap(await (await fetch(url)).blob())
    const context = Object.assign(document.createElement('canvas'), { width: photo.width, height: photo.height }).getContext('2d')
    context.drawImage(photo, 0, 0)
    const end = photo.width - 5
    return [[4, 4], [end, 4], [end, end], [4, end]].map(([x, y]) => {
      const [red, green, blue] = context.getImageData(x, y, 1, 1).data
      return green > 150 ? 'white' : red > blue ? 'red' : 'blue'
    }).join()
  }, url)
  const adjustPhoto = async (input, path, change) => {
    await input.setInputFiles({ name: 'big.png', mimeType: 'image/png', buffer: big })
    await adjust.getByRole('button', { name: 'Save photo' }).and(alice.locator(':enabled')).waitFor()
    await change()
    assert.ok(await adjust.evaluate(node => node.scrollWidth <= node.clientWidth), 'Horizontal overflow in the photo dialog')
    const saved = alice.waitForResponse(response => new URL(response.url()).pathname.endsWith(path))
    await adjust.getByRole('button', { name: 'Save photo' }).click()
    const { avatar_url } = await (await saved).json()
    await adjust.waitFor({ state: 'detached' })
    return corners(avatar_url)
  }
  await alice.setViewportSize({ width: 390, height: 844 })
  await openTab(alice, 'You')
  assert.equal(await adjustPhoto(alice.locator('.avatar-upload-container input'), '/upload-avatar',
    () => adjust.getByTitle('Rotate').click()), 'red,red,blue,blue')
  await openTab(alice, 'Rooms')
  await alice.setViewportSize({ width: 1440, height: 960 })
  await alice.locator('.room-item').filter({ has: alice.locator('.room-name').getByText('trio', { exact: true }) }).click()
  await alice.getByTitle('Room settings').click()
  assert.equal(await adjustPhoto(alice.locator('.avatar-upload-section input'), '/avatar', async () => {
    const box = await adjust.locator('canvas').boundingBox()
    await alice.mouse.move(box.x + box.width / 2, box.y + box.height / 2)
    await alice.mouse.down()
    await alice.mouse.move(box.x + box.width * 0.9, box.y + box.height / 2, { steps: 4 })
    await alice.mouse.up()
  }), 'white,red,red,white')
  await alice.locator('.avatar-upload-section input').setInputFiles({ name: 'broken.png', mimeType: 'image/png', buffer: Buffer.from('no') })
  await alice.getByText('This photo cannot be opened').waitFor()
  await alice.locator('.avatar-upload-section input').setInputFiles({ name: 'big.png', mimeType: 'image/png', buffer: big })
  await adjust.waitFor()
  await alice.keyboard.press('Escape')
  await adjust.waitFor({ state: 'detached' })
  await alice.locator('.room-preferences').getByLabel('Close settings').click()
  console.log('Large photos of people and rooms adjusted')
  // The administrator invites, restricts, resets and bans people
  await alice.setViewportSize({ width: 1440, height: 960 })
  await openTab(alice, 'You')
  const people = alice.getByRole('dialog', { name: 'Manage users' })
  const manage = async () => {
    await alice.getByRole('button', { name: 'Manage users' }).click()
    await people.getByText('Administrator', { exact: true }).waitFor()
  }
  await manage()
  // A click outside closes it. Inside, on its edge, or when selecting text that ends outside, it stays.
  const edges = await people.boundingBox()
  await alice.mouse.click(edges.x + 6, edges.y + 6)
  await alice.mouse.move(edges.x + 60, edges.y + 60)
  await alice.mouse.down()
  await alice.mouse.move(edges.x - 60, edges.y + 60)
  await alice.mouse.up()
  assert.ok(await people.isVisible())
  await alice.mouse.click(edges.x - 60, edges.y + 60)
  await people.waitFor({ state: 'detached' })
  await manage()

  await people.getByLabel('Invite someone').fill('dave@test.invalid')
  await people.getByRole('button', { name: 'Invite', exact: true }).click()
  process.env.TEST_INVITE_dave = await people.locator('.code-to-share code').textContent()
  await people.locator('.user-admin-invitation').getByText('dave@test.invalid').waitFor()
  await people.getByLabel('Close').click()
  const { page: dave, words: daveWords } = await register('dave')
  const say = async (from, to, text) => {
    // The app asks to send again while the room changes its key
    for (let tries = 0; ; tries++) {
      await from.locator('.input-area textarea').first().fill(text)
      await from.keyboard.press('Enter')
      const arrived = to.locator('.message-content').getByText(text).first().waitFor({ timeout: 3000 })
      if (await arrived.then(() => true, err => { if (tries === 3) throw err })) return
    }
  }
  const openChat = async (page, name) => {
    await openTab(page, 'People')
    await page.getByLabel('Search people').fill('')
    await page.getByTitle('Message ' + name, { exact: true }).click()
    await page.getByPlaceholder(`Message ${name}...`).waitFor()
  }
  await openChat(alice, 'dave')
  await openChat(dave, 'alice')
  // Both look at the empty chat: the first message is readable at once, without sending it again
  await alice.locator('.input-area textarea').first().fill('Hello Dave')
  await alice.keyboard.press('Enter')
  await dave.locator('.message-content').getByText('Hello Dave').waitFor({ timeout: 5000 })

  const act = async (action, confirmed) => {
    await openTab(alice, 'You')
    await manage()
    assert.equal(await people.locator('.user-admin-invitation').getByText('dave@test.invalid').count(), 0)
    const row = people.locator('details').filter({ hasText: '@dave' })
    await row.locator('summary').click()
    await row.getByRole('button', { name: action, exact: true }).click()
    if (confirmed) await row.getByLabel('Your password').fill(password)
    assert.ok(await people.evaluate(node => node.scrollWidth <= node.clientWidth), 'Horizontal overflow in user management')
    await row.getByRole('button', { name: action, exact: true }).click()
    await row.getByLabel('Your password').waitFor({ state: 'detached' })
    await row.getByRole('button', { name: 'Cancel' }).waitFor({ state: 'detached' })
    const code = confirmed ? await row.locator('.code-to-share code').textContent() : null
    await people.getByLabel('Close').click()
    return code
  }

  await act('Soft ban')
  await dave.getByText('An administrator has restricted your account. You can read').waitFor()
  assert.equal(await dave.locator('.input-area textarea').count(), 0)
  await openTab(dave, 'People')
  assert.ok(await dave.locator('.user-item', { hasText: 'alice' }).locator('.user-call-icon').isDisabled())
  await dave.reload()
  await openTab(dave, 'People')
  await dave.getByTitle('Message alice', { exact: true }).click()
  await dave.getByText('An administrator has restricted your account. You can read').waitFor()
  await act('Lift ban')
  await dave.locator('.input-area textarea').first().waitFor()
  // A chat that exists opens at once. A slow answer does not pull her back to it later
  await alice.route('**/api/rooms/dm', async route => {
    await new Promise(resolve => setTimeout(resolve, 1500))
    await route.continue()
  })
  await openChat(alice, 'dave')
  await openTab(alice, 'You')
  await alice.waitForTimeout(2500)
  await alice.getByRole('button', { name: 'Manage users' }).waitFor()
  await alice.unroute('**/api/rooms/dm')
  await say(dave, alice, 'Back again')
  console.log('Soft ban leaves only reading')

  const useCode = async code => {
    await dave.getByRole('button', { name: 'Choose a new password' }).click()
    await dave.getByLabel('Reset code').fill(code)
    await dave.getByRole('button', { name: 'Continue' }).click()
    await dave.getByLabel('New password', { exact: true }).fill('a password for Dave')
    await dave.getByLabel('Repeat new password').fill('a password for Dave')
  }
  await useCode(await act('Reset password', true))
  await dave.getByLabel('Recovery phrase').fill([...daveWords].reverse().join(' '))
  await dave.getByRole('button', { name: 'Save and sign in' }).click()
  await dave.locator('.error').waitFor()
  await dave.getByLabel('Recovery phrase').fill(daveWords.join(' '))
  await dave.getByRole('button', { name: 'Save and sign in' }).click()
  await openChat(dave, 'alice')
  await dave.locator('.message-content').getByText('Hello Dave').waitFor()
  console.log('New password confirmed with the recovery phrase, messages still readable')

  // Everything is reset, on a device that still has the old key. Alice is warned about the new one.
  await useCode(await act('Reset everything', true))
  await openChat(alice, 'dave')
  const keyWarning = new Promise(resolve => alice.once('dialog', dialog => {
    resolve(dialog.message())
    dialog.accept()
  }))
  await dave.getByRole('button', { name: 'Save and sign in' }).click()
  await dave.locator('.word-text').first().waitFor()
  const newWords = await dave.locator('.word-text').allTextContents()
  assert.notDeepEqual(newWords, daveWords)
  await dave.locator('.continue-button').click()
  await dave.locator('.verification-input').fill(newWords.join(' '))
  await dave.locator('.verify-button').click()
  await dave.locator('.skip-button').click()
  await openChat(dave, 'alice')
  assert.match(await keyWarning, /encryption key for dave changed/)
  await say(alice, dave, 'Welcome back')
  await say(dave, alice, 'With a new key')
  console.log('Everything reset, new encryption key works')

  await act('Ban')
  await dave.getByPlaceholder('Username').fill('dave')
  await dave.locator('input[type=password]').fill('a password for Dave')
  await dave.locator('form button[type=submit]').click()
  await dave.locator('.error').getByText('This account is banned').waitFor()
  console.log('Banned from signing in')
  assert.equal(errors.length, 0, errors.join())
} finally {
  await browser.close()
}
