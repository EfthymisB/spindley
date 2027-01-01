# Spindley for Android

From the frontend directory on Windows, use Node 24, Android Studio's JBR 25
(`JAVA_HOME`) and the Android SDK (`ANDROID_HOME`) with platform 37,
Build Tools 36.0.0 and Platform Tools. The notifications plugin also needs
a Java 21 toolchain (a JDK in `%USERPROFILE%\.jdks` works with Gradle).
Open a fresh terminal after setup. On the first checkout, copy
`capacitor.config.example.json` to `capacitor.config.json` in this directory.
Replace `chat.example.com` with your server's HTTPS hostname, without a
scheme or path. The local configuration is ignored by Git.

```powershell
npm.cmd ci
npm.cmd run android:debug
```

The debug command builds the web app, syncs it into Capacitor, and runs
Gradle. The APK is at `android/app/build/outputs/apk/debug/app-debug.apk`.
Drag it into BlueStacks running Android 8 or newer to install it.

For Android Studio, run `npm.cmd run android:sync` after web changes and
open the `android` directory. Keep the generated web assets out of source
control. The existing web build command remains `npm.cmd run build`.

The WebView uses the HTTPS hostname in capacitor.config.json for its bundled
UI. MainActivity passes /api/, /socket.io/ and /android/ through to the network so
the server sees the same origin as the browser. The Android device must
resolve the private hostname and have access to the server via Tailscale.
Changing the hostname changes the WebView's local storage origin.

## Release build

`npm.cmd run android:release` builds the app for everyone else. The first run
makes a signing key in `%USERPROFILE%\.spindley` (`SPINDLEY_ANDROID_KEY` picks
another folder). **Back up that folder and keep it private.** Android refuses
an update that is signed with another key, so without it everyone has to
install the app again.

The command puts `spindley.apk` and `spindley.json` in `dev/`, which Git
ignores. `update.bat` then puts them on the server as `/android/spindley.apk`,
and older versions of the app show **A new version of Spindley is ready**.
**Update** downloads the APK and hands it to Android (`UpdatePlugin.java`). Android
asks once to allow Spindley to install apps, and may ask to confirm each update.
It then closes the app and does not let it open itself again, so a notification
offers that. If installing fails, the browser can download the APK.
Anyone who can reach the server can download the APK. Don't put it on GitHub:
it contains the name of your server and the Firebase client configuration.

A debug build has another signature and is never offered an update. To change
from debug to release, have the 24-word recovery phrase ready, remove the app
and install the release. Removing it deletes the keys on that phone.

## BlueStacks smoke test

Enable ADB in BlueStacks and connect Tailscale inside Android. Launch
Spindley and use the port shown in BlueStacks settings. From frontend run

```powershell
$adb = "$env:ANDROID_HOME\platform-tools\adb.exe"
$serial = "127.0.0.1:6610"
& $adb connect $serial
$appPid = & $adb -s $serial shell pidof com.spindley.app
if (!$appPid) { throw "Open Spindley first" }
& $adb -s $serial forward tcp:9228 "localabstract:webview_devtools_remote_$appPid"
try { node tests/android.mjs } finally { & $adb -s $serial forward --remove tcp:9228 }
```

Expect session 401 before login and 200 after login. The test uses temporary
keys and a separate IndexedDB database. It sends no chat messages. Repeat
after a cold start to check session persistence. For a manual alert test,
receive a message from another client and confirm the app stays open for
at least 30 seconds. BlueStacks WebView 140 crashed about 15 seconds after
starting HTML audio, so Android uses the AlertAudio plugin for bundled sounds.

## Notification tests

`PushServiceTest` shows real notifications on a device where alerts are on.
Never run Gradle's `connectedAndroidTest` on a device you use: it uninstalls
the app afterwards, and its encryption keys go with it. From frontend run

```powershell
Push-Location android; .\gradlew.bat assembleDebug assembleDebugAndroidTest; Pop-Location
& $adb -s $serial install -r android/app/build/outputs/apk/debug/app-debug.apk
& $adb -s $serial install -r -t android/app/build/outputs/apk/androidTest/debug/app-debug-androidTest.apk
& $adb -s $serial shell am instrument -w com.spindley.app.test/androidx.test.runner.AndroidJUnitRunner
& $adb -s $serial uninstall com.spindley.app.test
```

## Camera and microphone

Android asks the first time a call or voice memo needs them. After a refusal,
allow them in Android under Settings > Apps > Spindley > Permissions.

## Calls

A call to someone whose app is closed is pushed to their phone, which rings
for up to 40 seconds. Android 14 and newer only show the call over the lock
screen if **Full-screen notifications** is allowed for Spindley in the Android
settings. Otherwise it rings as a normal notification. The caller's name shows
on the lock screen. Answering unlocks the phone and needs Tailscale. Do Not
Disturb in Spindley keeps the phone quiet, a muted chat does not.

`CallService` keeps the microphone on while the app is in the background.
Android pauses the camera there, so the others hear you but your picture
stops until you return.

BlueStacks WebView 140 reloads the page when a call ends, because its audio
driver is blocked by the WebView sandbox. The call itself has ended by then.

## Background notifications

Create a project in the [Firebase console](https://console.firebase.google.com/).
Register the Android package `com.spindley.app`. Analytics is optional.
Save the Android config as `frontend/android/app/google-services.json`
before running `npm.cmd run android:debug`. This is the Android client
configuration only. Never include a service-account key in the APK.

On the Proxmox VM, use a dedicated service account for the same project
with permission to send Firebase Cloud Messaging messages. Enable the
Firebase Cloud Messaging API (HTTP v1). Transfer the server credential
directly to the VM over a trusted channel. Store it outside the web root
and the checkout, readable by `chat_runtime` and root only. With the key
copied to your home directory on the VM as `fcm.json`, run

```bash
sudo install -d -o root -g chat_runtime -m 0750 /etc/spindley
sudo install -o root -g chat_runtime -m 0640 ~/fcm.json /etc/spindley/fcm.json && rm ~/fcm.json
sudo grep -q '^SPINDLEY_FCM_CREDENTIALS=' /opt/chatapp/backend/.env.production ||
  echo 'SPINDLEY_FCM_CREDENTIALS=/etc/spindley/fcm.json' | sudo tee -a /opt/chatapp/backend/.env.production
sudo systemctl restart chatapp
```

`update.bat` does not do this. Update the server before the app.
Without this setting the server never sends a push.

Use the existing Proxmox update procedure to apply the new backend, schema
and grants. Restart the chatapp service if setting credentials after updating.
Allow outbound HTTPS to Google OAuth and FCM. The VM needs no new inbound
ports. Keep the server and key private. Never paste credentials in chat.

In **You**, enable **Background message notifications** and allow Android
notifications. The opt-in for the Firebase build is separate from local
alerts. Test with another account while the app is backgrounded, then
swiped away. Tap the alert and confirm that only the intended room opens.
Repeat with the room muted and after logout. A force-stopped app must
be reopened. Tailscale is required to load or send messages.

FCM receives the device token, delivery timing, channel, a per-session opaque
room reference and a sealed preview. The preview has the sender, the room, the
unread count and the end-to-end encrypted text. Its key comes from the login
session and reaches the app in `GET /rooms`, so Google cannot open it and the
server still cannot read the text. For a call FCM can tell that it is a call and
when it stops ringing, but the caller's name is sealed too. `PushService` opens it on the device, with
room keys that the app stores under a key in Android's Keystore. It shows
"New message" for a room key that changed since the app was last open. The
stored keys go at sign-out and when alerts are switched off. An APK from before
previews keeps getting alerts with a generic title and body.

The preview also names the sender's photo, which the app then downloads from
your server. **Reply**, **Mark as read** and **Mute** send to your server with
the session the app is signed in with, so they need Tailscale. A reply is
encrypted on the phone. The notification only offers **Reply** when it could
open the text of the message, because that proves the phone has the current key
of the room. From the lock screen Android 12 and newer ask to unlock first.

The launcher decides how it shows unread messages on the app icon. Some show
the number, others only a dot. The alert expires after five
minutes if undelivered. Session revocation removes registration through
the database foreign key. Without the Android JSON file only best-effort
local alerts are available while the WebView and socket remain active.
