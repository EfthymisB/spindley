# Spindley

End-to-end encrypted chat with threads, voice memos and video calls, on a server of your own. It runs in the browser and as an Android app. An iOS app is coming.

Built with [Claude Code](https://claude.com/claude-code), FastAPI and React.

![A room in Spindley with a photo, reactions and an open thread](docs/screenshots/chat.webp)

| Platform | |
|---|---|
| **Web** | Current browsers, on computers and phones |
| **Android** | Beta, for Android 8 and newer |
| **iOS** | Coming. Until then, use Spindley in the browser |

## Features

### Messages

- Replies, threads, reactions, polls, and mentions of one person, `@all` or `@here`
- Photos, videos, PDFs and other files up to 50 MB. Photos and videos can be compressed on your device before they are sent
- Voice memos you can pause while recording, with a waveform and up to 2x speed
- Markdown, highlighted code, emoji, link previews, and GIFs if you set up a GIPHY key
- Sent, delivered and read marks, starred messages, and editing with the arrow up key

### Calls

- Voice and video calls with one person or a whole room, over WebRTC
- A layout that fits the shape of the window, or your own: drag people where you want them
- Screen sharing from a computer, up to 4K, with zoom for the people watching
- Direct calls ring on all devices of the other person for 40 seconds, and leave a missed call in the chat
- Sound and picture go directly between the devices. Where that is not possible they take a relay on your own server

![A video call with four people](docs/screenshots/call.webp)

### Rooms and people

- One list for direct chats and rooms, with search and an unread filter
- A photo, a background and slow mode for each room
- A status such as Focus time or Do not disturb, and a choice of who sees when you are online
- Accounts by invitation. Administrators invite, sign out and ban people in the app

![The settings of a room, next to a poll and a voice memo](docs/screenshots/room-settings.webp)

## On your phone

<p>
  <img src="docs/screenshots/phone-chats.webp" width="32%" alt="The list of chats on a phone">
  <img src="docs/screenshots/phone-light.webp" width="32%" alt="A room with the light theme of the Android app">
  <img src="docs/screenshots/phone-call.webp" width="32%" alt="A video call on a phone">
</p>

**Android (beta).** The app adds what a browser cannot do:

- Notifications with the sender's photo and message, and buttons to reply, mark as read or mute. Google delivers them but cannot read them
- Calls that ring while the app is closed or the phone is locked, and go on in the background
- The light or dark theme of your phone, its back button and its camera
- Updates that the app downloads and installs by itself when you accept them

It is not in the Play Store. You build the app for your own server, which then offers it for download. See [Spindley for Android](frontend/ANDROID.md).

**iOS.** An app is coming. There is nothing to install yet.

## Privacy

Messages, files and their names, voice memos and polls are encrypted on your device. The server stores them, but cannot read them.

- Every room has an AES-256-GCM key. It is encrypted for each member with their RSA-2048 key, and replaced when the members change.
- Your private key stays on your devices. A copy on the server is encrypted with your 24-word recovery phrase, which only you have. **Without the phrase, a backup file of your keys or one of your devices, nobody can recover your messages.**
- Spindley warns you when someone's key changes, and members can compare keys in the room settings.
- Two-factor authentication is optional.

The server does see account details, the names of rooms, the type and size of files, profile and room photos, reactions, who writes to whom and when, and the links it fetches previews for.

## Run your own server

[Fresh private chat VM](PROXMOX.md) explains the setup on a Debian 13 virtual machine that only your Tailscale network can reach. It covers the installation, HTTPS, the first account, the call relay and updates.

## How it is built

| Part | Made with |
|---|---|
| Server | Python, FastAPI, Socket.IO, PostgreSQL |
| Web app | React, Vite, Web Crypto, IndexedDB for the keys |
| Android app | Capacitor around the web app, and Java for calls and notifications |
| Calls | WebRTC, with coturn as the relay |

```
spindley/
├── backend/
│   ├── main.py            # API and live events
│   ├── models.py          # Database tables
│   ├── push.py            # Notifications for the Android app
│   └── test_*.py          # Security and browser tests
├── frontend/
│   ├── src/components/    # Chat.js holds the app together
│   ├── src/services/      # crypto.js does all encryption, api.js talks to the server
│   ├── android/           # Android app
│   └── tests/             # Browser test script
├── deploy/                # Installs and updates the server
└── docs/screenshots/      # Pictures in this file
```

## Development

Development uses its own database and secrets. Never copy `.env.production`, database dumps or uploads from the server.

You need Python 3.13, Node 24 and PostgreSQL 17 (16 also works). Install the dependencies once:

```bash
python3 -m venv backend/venv
backend/venv/bin/python -m pip install --only-binary=:all: -r backend/requirements.txt
npm ci --prefix frontend
```

**Linux and Claude Code cloud sessions:** run `./dev.sh`. The first run creates `backend/.env.development` and the `spindley_dev` database.

**Windows:** use `backend\venv\Scripts\python.exe` in place of `backend/venv/bin/python`. Create the settings and database once, then start with `dev.bat`:

```powershell
backend\venv\Scripts\python.exe backend\create_dev_env.py | psql -U postgres
```

Open http://localhost:3000. Registration needs an invitation code, also in development. In `backend/` run:

```bash
venv/bin/python -m dotenv -f .env.development run -- venv/bin/python invitations.py you@example.com
```

Tests: `npm test --prefix frontend`, `python backend/test_security.py`, and after `npm run build --prefix frontend` also `python backend/test_browser.py`. The last two need the PostgreSQL tools on `PATH` and cannot run as root. GitHub runs all of them on every pull request, and builds and tests the Android app.

`update.bat` deploys the working folder, including uncommitted changes. GIF search on the server needs `VITE_ENABLE_GIPHY=true` and `REACT_APP_GIPHY_API_KEY` in the untracked `frontend/.env.production.local` of the machine that builds it.

## Versions

Every merge to `master` gets a tag such as `v1.4.2` from GitHub, usually within a minute. The app shows it below the list of chats.

- **Major** (1) goes up when the pull request has the label `major`.
- **Minor** (4) goes up when `roadmap.yaml` has more entries with `feature:` than in the last version.
- **Patch** (2) goes up for everything else.

After a merge, pull `master`, run `npm run android:release` in `frontend` if the Android app should get the change, and then `update.bat`. A longer version such as `1.4.2-3-g85dbc12` was built with 3 commits that have no version yet.

## License

MIT
