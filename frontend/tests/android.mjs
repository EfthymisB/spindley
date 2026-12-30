// Run from frontend with the debug WebView forwarded to localhost:9228.
import { chromium } from 'playwright-core'
import { build } from 'vite'
import { readFile } from 'node:fs/promises'
import assert from 'node:assert/strict'

const config = JSON.parse(await readFile('capacitor.config.json', 'utf8'))
const origin = 'https://' + config.server.hostname
const [bundle] = await build({
  configFile: false,
  logLevel: 'error',
  build: {
    write: false,
    minify: false,
    lib: { entry: 'src/services/crypto.js', name: 'testCrypto', formats: ['iife'] }
  }
})
const code = bundle.output[0].code
const databaseLiteral = /['"]ChatAppE2EE['"]/g
assert.equal(code.match(databaseLiteral)?.length, 1)
const browser = await chromium.connectOverCDP('http://127.0.0.1:9228')
try {
  const page = browser.contexts()[0].pages().find(p => p.url() === origin + '/')
  assert.ok(page, 'Open the Spindley debug app')
  const status = await page.evaluate(async () => {
    const get = path => fetch(path, { headers: { 'X-Chat-Request': '1' }, signal: AbortSignal.timeout(10000) })
    const config = await get('/api/media-config')
    await config.json()
    const session = await get('/api/users/me')
    return { config: config.status, session: session.status, chat: !!document.querySelector('.chat-container') }
  })
  console.log(status)
  assert.equal(status.config, 200)
  assert.ok([200, 401].includes(status.session))

  // Bundle a separate service instance with a disposable database. Never use account keys.
  const name = 'SpindleyTest-' + crypto.randomUUID()
  const passed = await page.evaluate(`(async () => {
    ${code.replace(databaseLiteral, JSON.stringify(name))}
    const service = testCrypto.default
    try {
      await service.generateKeyPair()
      const pub = await service.exportPublicKey()
      const master = await service.deriveMasterKeyFromPhrase(service.generateRecoveryPhrase())
      const backup = await service.encryptPrivateKeyWithMasterKey(service.keyPair.privateKey, master)
      const group = await service.generateGroupKey()
      const wrapped = await service.encryptGroupKeyForMembers(group, {1: pub})
      service.groupKeys.demo = group
      const content = await service.encryptForGroup('Android ✓', 'demo')
      service.keyPair = {privateKey: await service.decryptPrivateKeyWithMasterKey(backup, master)}
      await service.savePrivateKey(1)
      service.db.close()
      service.db = null
      service.keyPair = null
      await service.loadPrivateKey(1)
      const restored = await service.decryptGroupKey(wrapped[1])
      return await service.isOwnKey(pub) &&
        await service.decryptConentFromMessage({content, room:{name:'demo'}}, restored, true) === 'Android ✓'
    } finally {
      service.db?.close()
      indexedDB.deleteDatabase('${name}')
    }
  })()`)
  assert.equal(passed, true)
  console.log('Recovery, vault reopen and encrypted message round trip passed')
} finally {
  await browser.close()
}
