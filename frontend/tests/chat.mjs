import { chromium } from 'playwright-core'
import { randomUUID } from 'node:crypto'
import assert from 'node:assert/strict'

const origin = process.argv[2]
assert.match(origin, /^http:\/\/127\.0\.0\.1:\d+$/)
const browser = await chromium.launch({ channel: process.env.CHAT_BROWSER || 'msedge', headless: true,
  args: ['--use-fake-ui-for-media-stream', '--use-fake-device-for-media-stream'] })
const password = randomUUID()
const errors = []
async function open () {
  const context = await browser.newContext({ viewport: { width: 1440, height: 960 } })
  await context.route('**/*', route => {
    const url = new URL(route.request().url())
    return url.origin === origin || url.protocol === 'blob:' ? route.continue() : route.abort()
  })
  await context.addInitScript(() => {
    // Exercise WebRTC with synthetic hardware and host candidates only.
    window.RTCPeerConnection = class extends window.RTCPeerConnection {
      constructor (options) {
        if (options.iceServers?.length) throw new Error('Unexpected external ICE service')
        super(options)
      }
    }
    const devices = navigator.mediaDevices
    const getStream = devices.getUserMedia.bind(devices)
    window.tracks = []
    devices.getUserMedia = async options => {
      const stream = await getStream(options)
      window.tracks.push(...stream.getTracks())
      return stream
    }
  })
  const page = await context.newPage()
  page.setDefaultTimeout(10000)
  page.on('pageerror', e => { errors.push(e.message); console.error('Page error', e.message.slice(0, 140)) })
  page.on('response', r => {
    if (r.status() >= 400) console.error(r.status(), new URL(r.url()).pathname)
  })
  await page.goto(origin)
  return page
}

async function register (name) {
  const page = await open()
  await page.locator('.link-button').click()
  await page.getByPlaceholder('Username').fill(name)
  await page.getByPlaceholder('Invitation code').fill(process.env['TEST_INVITE_' + name])
  await page.getByPlaceholder('Email').fill(name + '@test.invalid')
  await page.locator('input[type=password]').fill(password)
  await page.locator('form button').click()
  await page.locator('.word-text').first().waitFor()
  const words = await page.locator('.word-text').allTextContents()
  assert.equal(words.length, 24)
  await page.locator('.continue-button').click()
  await page.locator('.verification-input').fill(words.join(' '))
  await page.locator('.verify-button').click()
  await page.locator('.skip-button').click()
  await page.getByTitle('Create a Room').waitFor()
  const session = (await page.context().cookies()).find(cookie => cookie.name === '__Host-chat')
  assert.ok(session?.httpOnly && session.secure && session.sameSite === 'Strict')
  assert.equal(await page.evaluate(() => localStorage.getItem('token')), null)
  console.log('Registered', name)
  return { page, words }
}

async function enter (page) {
  await page.locator('.room-item').first().click()
  await page.locator('textarea:visible').first().waitFor()
}
try {
  const { page: alice } = await register('alice')
  await alice.getByTitle('View Roadmap').click()
  await alice.locator('.roadmap-date').first().waitFor()
  const dates = await alice.locator('.roadmap-date').allTextContents()
  assert.ok(dates.length > 1)
  assert.deepEqual(dates, [...dates].sort((a, b) => Date.parse(b) - Date.parse(a)))
  await alice.locator('.roadmap-content').getByText('Sign out on all devices', { exact: true }).waitFor()
  await alice.locator('.roadmap-close').click()
  console.log('App Roadmap displayed newest first')
  const { page: bob } = await register('bob')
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
  console.log('Recovery phrase replaced')
  await alice.evaluate(() => localStorage.setItem('chat.peer.1.2', 'OLD TEST FINGERPRINT'))
  let warned = false
  alice.once('dialog', async dialog => {
    warned = dialog.message().includes('OLD TEST FINGERPRINT') && dialog.message().includes('bob')
    await dialog.accept()
  })
  await alice.getByTitle('Create a Room').click()
  await alice.getByPlaceholder('Group name').fill('family')
  await alice.locator('.user-item-selectable').filter({ hasText: 'bob' }).click()
  const keysReady = alice.waitForResponse(r => r.url().endsWith('/keys') && r.request().method() === 'POST' && r.ok())
  await alice.locator('.create-btn').click()
  await keysReady
  assert.ok(warned, 'Expected a warning about a changed key')
  console.log('Room keys created')
  await enter(bob)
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
  console.log('Live encrypted delivery verified')
  const device = await open()
  await device.getByPlaceholder('Username').fill('bob')
  await device.locator('input[type=password]').fill(password)
  await device.locator('form button').click()
  await device.locator('.recovery-phrase-textarea').fill(words.join(' '))
  await device.locator('.submit-recovery-button').click()
  await enter(device)
  await device.locator('.message-content').getByText(text).first().waitFor()
  assert.equal(errors.length, 0)
  console.log('Message recovered on a clean device')
  for (const page of [alice, bob]) {
    await page.locator('.chat-header-expand-actions-btn').click()
    await page.locator('.video-call-btn').click()
    await page.locator('.end-call-btn').waitFor()
  }
  await alice.locator('.video-container.remote:not(.loading)').waitFor()
  console.log('Synthetic video call connected')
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
    await page.locator('.room-item').first().waitFor({ state: 'detached' })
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
  device.once('dialog', dialog => dialog.accept())
  await device.getByTitle('Sign out on all devices').click()
  await bob.getByPlaceholder('Username').waitFor()
  await device.getByPlaceholder('Username').waitFor()
  assert.equal(errors.length, 0)
  console.log('All-device sign-out verified')
} finally {
  await browser.close()
}
