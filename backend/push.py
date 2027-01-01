"""Opt-in Android alerts. Google only sees sealed previews: no message text, sender names or room names."""
import asyncio
import base64
import hmac
import json
import logging
import os

import httpx
from cryptography.hazmat.primitives.ciphers.aead import AESGCM
from sqlalchemy import delete, func, select
from models import COUNTS_AS_UNREAD, LoginSession, Message, PushDevice, Room, RoomMember, User

log = logging.getLogger(__name__)
_tasks = set()
_credentials = None
_refresh = asyncio.Lock()
_limit = asyncio.Semaphore(8)


def enabled():
    return bool(os.getenv("SPINDLEY_FCM_CREDENTIALS"))


def route(session_id, room_id):
    return hmac.digest(session_id.encode(), str(room_id).encode(), "sha256").hex()


def preview_key(session_id, room_id):
    """Shared with the device in GET /rooms, never with Google"""
    return hmac.digest(session_id.encode(), f"preview:{room_id}".encode(), "sha256")


def seal(device, room_id, message, unread):
    def packed(details):
        return json.dumps({**details, "unread": unread}, ensure_ascii=False).encode()
    data = packed(message)
    if len(data) > 2900:  # FCM takes 4096 bytes, in base64. A long message is announced without its text
        data = packed({**message, "content": None})
    nonce = os.urandom(12)
    sealed = AESGCM(preview_key(device.session_id, room_id)).encrypt(
        nonce, data, route(device.session_id, room_id).encode())
    return base64.b64encode(nonce + sealed).decode()


def payload(device, room_id, message, unread, quiet=False):
    key = route(device.session_id, room_id)
    channel = "messages" if device.sound and not quiet else "messages_quiet"
    if device.previews:
        # Without a notification of its own, so that the app opens the preview and shows it
        return {"message": {
            "token": device.token,
            "data": {"route": key, "channel": channel, "preview": seal(device, room_id, message, unread)},
            "android": {"priority": "high", "ttl": "300s", "restricted_package_name": "com.spindley.app"},
        }}
    return {"message": {
        "token": device.token,
        "notification": {"title": "Spindley", "body": "New message"},
        "data": {"route": key},
        "android": {
            "priority": "high", "ttl": "300s",
            "restricted_package_name": "com.spindley.app",
            "notification": {
                "tag": key, "icon": "spindley",
                "channel_id": channel,
            },
        },
    }}


def call_alert(device, call_id, room_id, sender):
    """Makes the phone ring. Google sees that there is a call, not who it is from"""
    return {"message": {
        "token": device.token,
        "data": {"call": call_id, "route": route(device.session_id, room_id),
                 "caller": seal(device, room_id, {"sender": sender}, 0)},
        "android": {"priority": "high", "ttl": "30s", "restricted_package_name": "com.spindley.app"},
    }}


def call_over(device, call_id):
    return {"message": {
        "token": device.token,
        "data": {"call": call_id, "over": "1"},
        "android": {"priority": "high", "ttl": "60s", "restricted_package_name": "com.spindley.app"},
    }}


def _authorize():
    from google.oauth2.service_account import Credentials
    from google.auth.transport.requests import Request
    global _credentials
    if _credentials is None:
        _credentials = Credentials.from_service_account_file(
            os.environ["SPINDLEY_FCM_CREDENTIALS"],
            scopes=["https://www.googleapis.com/auth/firebase.messaging"],
        )
    if not _credentials.valid:
        _credentials.refresh(Request())
    return _credentials.project_id, _credentials.token


def recipients(room_id, sender_id):
    unread = (select(func.count(Message.id))
              .where(Message.room == Room.name, Message.sender_id != RoomMember.user_id,
                     Message.id > func.coalesce(RoomMember.last_read_message_id, 0), COUNTS_AS_UNREAD)
              .correlate(Room, RoomMember).scalar_subquery())
    return (select(PushDevice, unread)
            .join(LoginSession, LoginSession.id == PushDevice.session_id)
            .join(User, User.id == LoginSession.user_id)
            .join(RoomMember, RoomMember.user_id == User.id)
            .join(Room, Room.id == RoomMember.room_id)
            .where(RoomMember.room_id == room_id, User.id != sender_id,
                   LoginSession.expires > func.now(), RoomMember.notifications_muted.is_not(True),
                   User.ban.is_distinct_from("full"), User.status.notin_(["focus", "dnd"])))


async def phones(session, user_id):
    """Devices that can ring for a call. A muted chat still rings, Do Not Disturb does not"""
    if not enabled():
        return []
    return (await session.scalars(
        select(PushDevice)
        .join(LoginSession, LoginSession.id == PushDevice.session_id)
        .join(User, User.id == LoginSession.user_id)
        .where(User.id == user_id, PushDevice.previews, LoginSession.expires > func.now(),
               User.ban.is_(None), User.status != "dnd"))).all()


async def _send(client, url, device, body, sessions):
    async with _limit:
        response = await client.post(url, json=body)
        if response.is_success:
            return
        if response.status_code == 404 and any(
            detail.get("errorCode") == "UNREGISTERED"
            for detail in response.json().get("error", {}).get("details", [])
        ):
            async with sessions() as session:
                await session.execute(delete(PushDevice).where(
                    PushDevice.session_id == device.session_id, PushDevice.token == device.token))
                await session.commit()
        else:
            log.warning("FCM rejected a notification (HTTP %s)", response.status_code)


async def _deliver(sessions, find):
    """find(session) returns the devices, each with what to send it"""
    try:
        async with sessions() as session:
            alerts = await find(session)
        if not alerts:
            return
        async with _refresh:
            project, access = await asyncio.to_thread(_authorize)
        url = f"https://fcm.googleapis.com/v1/projects/{project}/messages:send"
        async with httpx.AsyncClient(headers={"Authorization": f"Bearer {access}"}, timeout=10) as client:
            results = await asyncio.gather(*(
                _send(client, url, device, body, sessions) for device, body in alerts
            ), return_exceptions=True)
            if any(isinstance(result, Exception) for result in results):
                log.warning("One or more notification deliveries failed")
    except Exception as error:
        log.warning("Notification delivery unavailable (%s)", type(error).__name__)


def _start(sessions, find):
    if enabled():
        task = asyncio.create_task(_deliver(sessions, find))
        _tasks.add(task)
        task.add_done_callback(_tasks.discard)


def dispatch(sessions, room, msg, sender, key_version=None, quiet=False):
    message = {
        "sender": sender.shown_name,
        "avatar": sender.avatar_url,
        "room": None if room.room_type == "dm" else room.display_name or room.name,
        "type": msg.message_type,
        "content": msg.content if msg.message_type == "text" else None,  # Still end-to-end encrypted
        # For the buttons of the notification
        "id": msg.id, "thread": msg.thread_id, "key_version": key_version,
    }
    if msg.message_type.startswith("system."):
        message["text"] = msg.content
    room_id, sender_id = room.id, msg.sender_id

    async def find(session):
        return [(device, payload(device, room_id, message, unread, quiet))
                for device, unread in await session.execute(recipients(room_id, sender_id))]
    _start(sessions, find)


def ring(sessions, user_id, call_id, room_id, sender):
    async def find(session):
        return [(device, call_alert(device, call_id, room_id, sender)) for device in await phones(session, user_id)]
    _start(sessions, find)


def stop_ringing(sessions, user_id, call_id):
    async def find(session):
        return [(device, call_over(device, call_id)) for device in await phones(session, user_id)]
    _start(sessions, find)
