# Spindley

### Built with Claude Code using FastAPI and React over the course of 10 days.

End-to-end encrypted (E2EE) real-time chat application with the following architecture:
- **Backend**: Python FastAPI + PostgreSQL + Socket.IO (port 8000)
- **Frontend**: React (port 3000)
- **Encryption**: Client-side using Web Crypto API + IndexedDB for key storage

## Key Technologies

- **E2EE Implementation**: RSA-2048 for key exchange, AES-GCM for message encryption
- **Real-time Communication**: Socket.IO for WebSocket connections
- **Authentication**: JWT tokens + optional TOTP 2FA
- **Key Storage**: IndexedDB for local key storage, encrypted backup on server
- **Database**: PostgreSQL (AsyncPG + SQLAlchemy)

## Directory Structure

```
spindley/
├── backend/
│   ├── main.py                    # FastAPI app, Socket.IO events, routes
│   ├── models.py                  # SQLAlchemy database models
│   ├── database.py                # Database connection setup
│   ├── .env.example               # Development settings template
│   ├── create_dev_env.py          # Create .env.development and its database SQL
│   ├── invitations.py             # Create invitation codes
│   ├── test_security.py           # API security tests
│   └── test_browser.py            # Browser tests of the production build
├── deploy/                        # Server install and update scripts, see PROXMOX.md
├── frontend/
│   └── src/
│       ├── components/
│       │   ├── Chat.js            # Main chat component (Socket.IO, rooms, messages)
│       │   ├── ChatInput.js       # Message input with media, replies, threads
│       │   ├── ChatMessages.js    # Message list rendering
│       │   ├── ChatMessageItem.js # Individual message component
│       │   ├── RoomList.js        # Sidebar with room list
│       │   ├── ThreadView.js      # Thread view panel
│       │   ├── Login.js           # Login/register + setup wizards
│       │   ├── RecoveryPhraseSetup.js  # 24-word recovery phrase setup
│       │   ├── RecoveryPhraseInput.js  # Recovery phrase login
│       │   ├── TOTPSetup.js       # 2FA setup
│       │   ├── TOTPVerify.js      # 2FA verification
│       │   ├── Avatar.js          # User avatar display
│       │   ├── AvatarUpload.js    # Avatar upload
│       │   ├── MediaDisplay.js    # Image/video/document display
│       │   ├── MessageActions.js  # Message menu (edit, delete, reply, thread)
│       │   └── RoomSettings.js    # Room settings modal
│       ├── services/
│       │   ├── api.js             # Axios API client
│       │   └── crypto.js          # E2EE crypto service (all encryption logic)
│       └── config.js               # Centralized URL configuration
└── dev.sh / dev.bat / prod.bat     # Startup scripts (Linux / Windows)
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

Tests: `npm test --prefix frontend`, `python backend/test_security.py`, and after `npm run build --prefix frontend` also `python backend/test_browser.py`. The last two need the PostgreSQL tools on `PATH` and cannot run as root. GitHub runs all of them on every pull request, and checks that the Android app builds.

`update.bat` deploys the working folder, including uncommitted changes. GIF search on the server needs `VITE_ENABLE_GIPHY=true` and `REACT_APP_GIPHY_API_KEY` in the untracked `frontend/.env.production.local` of the machine that builds it.

## Versions

Every merge to `master` gets a tag such as `v1.4.2` from GitHub, usually within a minute. The app shows it at the bottom of the You screen.

- **Major** (1) goes up when the pull request has the label `major`.
- **Minor** (4) goes up when `roadmap.yaml` has more entries with `feature:` than in the last version.
- **Patch** (2) goes up for everything else.

After a merge, pull `master`, run `npm run android:release` in `frontend` if the Android app should get the change, and then `update.bat`. A longer version such as `1.4.2-3-g85dbc12` was built with 3 commits that have no version yet.

# Screenshots and features

<br />

![Spindley chat interface](https://github.com/user-attachments/assets/cc3715ff-021e-481c-877e-1c86ebfb4a38)

---

## Features

### 🔒 End-to-End Encryption
All messages, files, and media are end-to-end encrypted. Room keys are rotated automatically. Nobody - not even the server - can read your conversations.

### 📞 Voice & Video Calls
Peer-to-peer voice and video calls powered by **WebRTC**. No third-party infrastructure required.

![Voice and video call in progress](https://github.com/user-attachments/assets/2bf00858-4ae0-4ce1-a824-a175380ac26c)

### 💬 Rich Messaging
- **Replies & Threads** - reply inline or spin off a thread to keep conversations organised
- **Mentions** - tag users with `@` to notify them directly
- **Message receipts** - sent, delivered, and read indicators per message
- **Paginated message history** - efficiently loads previous messages on scroll
- **Markdown** - format your messages as you like

### 🎉 Media & Embeds
- **GIFs & Emojis** - full emoji picker and GIF support
- **Voice memos** - record and send audio messages directly in the app
- **Link previews** - URLs automatically unfurl with title, description, and thumbnail
- **Video previews** - inline playback for video links (e.g. YouTube)
- **PDF previews** - view PDF attachments without leaving the app

### 🗳️ Polls
Create polls in any room. Members vote and see live results.

<img width="295" height="310" alt="image" src="https://github.com/user-attachments/assets/bce13faf-618b-4579-a276-06009f276d57" />


### 🏠 Room Management
Create rooms, manage members, set a room avatar, control slow mode, and more.

![Room settings panel](https://github.com/user-attachments/assets/469b24bc-bab3-476a-a501-aa7dd8d6615e)

## License

MIT
