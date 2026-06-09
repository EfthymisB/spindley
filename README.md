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
D:\chat-app\
├── backend/
│   ├── main.py                    # FastAPI app, Socket.IO events, routes
│   ├── models.py                  # SQLAlchemy database models
│   ├── database.py                # Database connection setup
│   ├── .env.development           # Dev config (chat_app_dev database)
│   ├── .env.production            # Prod config (chat_app database)
│   ├── wipe_dev.py                # Wipe dev database only
│   ├── wipe_both_dbs.py           # Wipe both databases
│   ├── setup_dev_db.py            # Create dev database
│   └── check_db.py                # Check active database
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
└── dev.bat / prd.bat               # Startup scripts
```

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
