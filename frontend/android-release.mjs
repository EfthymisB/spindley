// Builds the signed Android app that update.bat puts on the server. Run it with "npm run android:release".
import { execSync } from 'node:child_process'
import { randomBytes } from 'node:crypto'
import { copyFileSync, existsSync, mkdirSync, writeFileSync } from 'node:fs'
import { homedir } from 'node:os'
import { join } from 'node:path'
import { version as appVersion } from './version.mjs'

const windows = process.platform === 'win32'
const run = (command, options) => execSync(command, { stdio: 'inherit', ...options })
const folder = process.env.SPINDLEY_ANDROID_KEY || join(homedir(), '.spindley')
const settings = join(folder, 'android.properties').replaceAll('\\', '/')
const store = join(folder, 'android.p12').replaceAll('\\', '/')

process.chdir(import.meta.dirname)
if (!process.env.JAVA_HOME) throw new Error('Set JAVA_HOME first. See ANDROID.md.')
if (!existsSync(settings)) {
  // Never replace a key: phones refuse updates that are signed with another one
  if (existsSync(store)) throw new Error(`${settings} is missing. Restore it from your backup.`)
  mkdirSync(folder, { recursive: true, mode: 0o700 })
  const password = randomBytes(24).toString('hex')
  run(`"${join(process.env.JAVA_HOME, 'bin', 'keytool')}" -genkeypair -keystore "${store}" -storetype PKCS12 ` +
    '-storepass:env SPINDLEY_KEY_PASSWORD -alias spindley -keyalg RSA -keysize 4096 -validity 10000 -dname CN=Spindley',
  { env: { ...process.env, SPINDLEY_KEY_PASSWORD: password } })
  writeFileSync(settings, `storeFile=${store}\npassword=${password}\nalias=spindley\n`, { mode: 0o600 })
  console.log(`\nMade the signing key of your app in ${folder}\nBack up this folder and keep it private. ` +
    'Without it, nobody can update the app and everyone has to install it again.\n')
}

const version = Math.floor(Date.now() / 60000) // Android only installs higher numbers
try { run('git fetch -q --tags') } catch { console.log('Could not check GitHub for a new version number') }
const name = appVersion()
run('npm run android:sync')
run(`${windows ? '.\\gradlew.bat' : './gradlew'} assembleRelease "-PspindleyKey=${settings}" ` +
  `-PspindleyVersion=${version} -PspindleyVersionName=${name}`, { cwd: 'android' })
mkdirSync('../dev', { recursive: true })
copyFileSync('android/app/build/outputs/apk/release/app-release.apk', '../dev/spindley.apk')
writeFileSync('../dev/spindley.json', JSON.stringify({ version, name }))
console.log(`\nVersion ${name} is ready. Run update.bat to offer it to everyone.`)
