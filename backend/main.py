import base64
import hashlib
import hmac
import asyncio
import time
import io
import json
import re
import mimetypes
import os
import secrets
import shutil
import unicodedata
import uuid

from functools import wraps
from collections import defaultdict
from datetime import datetime, timedelta, timezone
from pathlib import Path
from typing import Dict, List, Literal

import pyotp
import invitations
import link_preview

from cryptography.hazmat.primitives.asymmetric import padding
from cryptography.hazmat.primitives.hashes import SHA256
from cryptography.hazmat.primitives.serialization import load_der_public_key
from dotenv import load_dotenv

environment = os.getenv("CHAT_ENV", "")
if environment not in ("", "development", "production"):
    raise RuntimeError("Unknown CHAT_ENV")
config_path = Path(__file__).with_name(f".env.{environment}" if environment else ".env")
if environment and not config_path.is_file():
    raise RuntimeError(f"Missing {config_path.name}")
load_dotenv(config_path, encoding="utf-8-sig")

from totp_storage import seal, unseal
from encryption import is_encryption_enabled
from logger import logger
from http_security import HttpSecurity

import socketio
import aiofiles

from PIL import Image, ImageOps

from fastapi import (
    FastAPI,
    APIRouter,
    Depends,
    HTTPException,
    status,
    File,
    Form,
    UploadFile,
    Request,
    Response,
)
from fastapi.middleware.cors import CORSMiddleware
from fastapi.middleware.trustedhost import TrustedHostMiddleware
from fastapi.responses import FileResponse
from fastapi.security import OAuth2PasswordRequestForm
from fastapi.staticfiles import StaticFiles

from slowapi import Limiter, _rate_limit_exceeded_handler
from slowapi.util import get_remote_address
from slowapi.errors import RateLimitExceeded

from pydantic import BaseModel, Field
from sqlalchemy import select, and_, or_, func, delete, literal, update
from sqlalchemy.dialects.postgresql import insert
from sqlalchemy.ext.asyncio import AsyncSession
from sqlalchemy.orm import aliased, selectinload

from database import init_db, get_session, async_session_maker
import push
from models import COUNTS_AS_UNREAD, PushDevice
from models import Attachment, Feedback, Invitation, LoginSession, LoginChallenge, User, Message, MessageReceipt, Room, RoomMember, MessageReaction, MessageStar
from auth import (
    decode_session, session_cookie, SESSION_COOKIE, SECURE_COOKIE,
    get_password_hash,
    verify_password,
    create_access_token,
    get_current_user,
    SOFT_BANNED,
    ACCESS_TOKEN_EXPIRE_MINUTES,
)

BASE_DIR = Path(__file__).resolve().parent
FRONTEND_BUILD_DIR = BASE_DIR.parent / "frontend" / "build"

VOICE_MEMOS_DIR = BASE_DIR / "voice_memos"
VOICE_MEMOS_DIR.mkdir(exist_ok=True)

AVATARS_DIR = BASE_DIR / "avatars"
AVATARS_DIR.mkdir(exist_ok=True)

MEDIA_DIR = BASE_DIR / "media"
MEDIA_DIR.mkdir(exist_ok=True)

# Get settings from environment
MAX_FILE_SIZE_MB = int(os.getenv("MAX_FILE_SIZE_MB", "50"))
MAX_FILE_SIZE_BYTES = MAX_FILE_SIZE_MB * 1024 * 1024
USER_STORAGE_BYTES = int(os.getenv("USER_STORAGE_MB", "1024")) * 1024 * 1024

ALLOWED_IMAGE_TYPES = set(os.getenv("ALLOWED_IMAGE_TYPES", "").split(","))
ALLOWED_VIDEO_TYPES = set(os.getenv("ALLOWED_VIDEO_TYPES", "").split(","))
ALLOWED_DOCUMENT_TYPES = set(os.getenv("ALLOWED_DOCUMENT_TYPES", "").split(","))

# Environment configuration
ALLOWED_ORIGINS = [origin.strip().rstrip("/") for origin in os.environ["ALLOWED_ORIGINS"].split(",")]
if "*" in ALLOWED_ORIGINS or "null" in ALLOWED_ORIGINS:
    raise RuntimeError("List trusted origins explicitly")
if SECURE_COOKIE and any(not origin.startswith(("https://", "http://127.0.0.1:", "http://localhost:"))
                         for origin in ALLOWED_ORIGINS):
    raise RuntimeError("Production origins must use HTTPS")
ALLOWED_HOSTS = os.getenv("ALLOWED_HOSTS").split(",")

# Setup logging based on environment
LOG_LEVEL = os.getenv("LOG_LEVEL", "INFO")
VERBOSE_LOGGING = os.getenv("VERBOSE_LOGGING", "false").lower() == "true"


# Initialize FastAPI
def verify_browser_request(request: Request):
    if request.method not in {"GET", "HEAD", "OPTIONS"}:
        if (request.headers.get("origin") not in ALLOWED_ORIGINS or
                request.headers.get("x-chat-request") != "1"):
            raise HTTPException(403, "Untrusted request")


api = APIRouter(prefix="/api", dependencies=[Depends(verify_browser_request)])
app = FastAPI(title="Chat App API", docs_url=None, redoc_url=None, openapi_url=None)
mimetypes.add_type("text/javascript", ".mjs")
mimetypes.add_type("application/vnd.android.package-archive", ".apk")

app.add_middleware(
    TrustedHostMiddleware,
    allowed_hosts=ALLOWED_HOSTS,
)

# CORS for local development
app.add_middleware(
    CORSMiddleware,
    allow_origins=ALLOWED_ORIGINS,
    allow_credentials=True,
    allow_methods=["GET", "POST", "PUT", "DELETE"],
    allow_headers=["X-Chat-Request", "Content-Type"],
)

limiter = Limiter(key_func=get_remote_address)
app.state.limiter = limiter


# Custom rate limit exception handler for user-friendly Toast messages
async def custom_rate_limit_handler(request: Request, exc: RateLimitExceeded):
    """
    Custom handler for rate limit exceeded errors.
    Returns user-friendly error messages that work with Toast notifications.
    """
    from fastapi.responses import JSONResponse

    # Extract retry-after information if available
    retry_after = None
    if hasattr(exc, "retry_after"):
        retry_after = exc.retry_after

    # Create user-friendly message
    message = "You're doing that too often. Please slow down and try again in a moment."

    logger.warning(
        f"Rate limit exceeded for {request.client.host} on {request.url.path}"
    )

    response = JSONResponse(
        status_code=status.HTTP_429_TOO_MANY_REQUESTS, content={"detail": message}
    )

    # Add Retry-After header if available
    if retry_after:
        response.headers["Retry-After"] = str(int(retry_after))

    return response


app.add_exception_handler(RateLimitExceeded, custom_rate_limit_handler)

# Rate limit tiers based on endpoint sensitivity
# Following best practices from Discord, Slack, and WhatsApp
RATE_LIMITS = {
    # Authentication & Registration (strictest)
    "auth": "5/minute",  # Login attempts
    "register": "3/minute",  # Account creation
    "totp": "3/minute",  # 2FA attempts
    # Media uploads (prevent spam and abuse)
    "media_upload": "30/minute",  # Images, videos, files. Up to 10 are sent together
    "avatar_upload": "5/minute",  # Profile pictures
    # Message sending (prevent spam)
    "send_message": "60/minute",  # Text messages (1 per second average)
    "send_media_message": "20/minute",  # Media messages (slower)
    # API reads (more lenient)
    "read_messages": "120/minute",  # Fetching messages
    "read_rooms": "60/minute",  # Fetching room lists
    # Room operations (moderate)
    "create_room": "10/minute",  # Creating rooms
    "update_room": "30/minute",  # Updating room settings
    "delete_room": "5/minute",  # Deleting rooms
    "link_preview": "60/minute",
    # Global default for unspecified endpoints
    "default": "100/minute",
}

# Socket.IO setup
sio = socketio.AsyncServer(
    async_mode="asgi",
    cors_allowed_origins=ALLOWED_ORIGINS,
    logger=False,
    engineio_logger=False,
)

# In-memory storage
active_users: Dict[str, dict] = {}  # sid -> {username, user_id}
active_calls = {}  # { roomName: { userId: { username, stream_type } } }
user_last_message_time = {}

# The files someone is sending together: their id, and how many may still follow
user_albums = {}
ALBUM_FILES = 10
call_started = {}  # roomName -> time.monotonic()
direct_answered = {}  # caller sid -> time.monotonic()
direct_calls = {}  # caller sid -> recipient sids: every device while ringing, then the one that answers
ringing = {}  # caller sid -> a direct call that nobody answered yet. Devices that connect meanwhile ring too
RING_SECONDS = 40  # Long enough to wake a phone, unlock it and connect


def authenticated_event(handler):
    @wraps(handler)
    async def checked(sid, data=None):
        identity = active_users.get(sid)
        if not identity or identity["expires"] <= time.time() or not isinstance(data, dict):
            return False
        now = time.monotonic()
        if now - identity.get("window", -60) >= 60:
            identity.update(window=now, events=0, sends=0)
        identity["events"] += 1
        if identity["soft_ban"] and handler.__name__ not in {"user_connected", "leave_call"}:
            return False
        if handler.__name__ == "send_message":
            identity["sends"] += 1
            if identity["sends"] > 60:
                return False
        if identity["events"] > 600:
            return False
        try:
            return await handler(sid, data)
        except HTTPException:
            return False
    return sio.event(checked)



async def bounded_read(file, limit):
    content = await file.read(limit + 1)
    if len(content) > limit:
        raise HTTPException(413, "Upload too large")
    return content


def safe_file(directory, filename):
    if not filename or len(filename) > 200 or not re.fullmatch(r"[\w .-]+", filename) or filename.endswith((".", " ")):
        raise HTTPException(404, "File not found")
    path = (directory / filename).resolve()
    if path.parent != directory or not path.is_file():
        raise HTTPException(404, "File not found")
    return path


def remove_attachment_files(urls):
    # Only unlink server-generated names from the attachment registry.
    for url in urls:
        match = re.fullmatch(r"/api/(voice-memos|media)/((?:thumb_)?[0-9a-f]{32}\.[a-zA-Z0-9]+\.enc)", url)
        if not match:
            continue
        directory = MEDIA_DIR if match[1] == "media" else VOICE_MEMOS_DIR
        try:
            (directory / match[2]).unlink(missing_ok=True)
        except OSError:
            logger.warning("Could not remove attachment %s", match[2])


async def drop_unreferenced(session, condition):
    linked = select(Message.id).where(or_(
        Message.media_url == Attachment.url, Message.media_thumbnail_url == Attachment.url,
        Message.voice_memo_url == Attachment.url
    )).exists()
    return list(await session.scalars(
        delete(Attachment).where(condition, ~linked).returning(Attachment.url)
        .execution_options(synchronize_session=False)
    ))


async def store_upload(session, user_id, room_id, files):
    # Serialize quota decisions per account, including concurrent uploads.
    # Not key_share: this must also wait for sends, or the cleanup below deletes an attachment being sent.
    await session.scalar(select(User.id).where(User.id == user_id).with_for_update())
    expired = await drop_unreferenced(session, and_(
        Attachment.uploader_id == user_id,
        Attachment.created_at < datetime.now(timezone.utc) - timedelta(days=1),
    ))
    used = await session.scalar(select(func.sum(Attachment.byte_size)).where(
        Attachment.uploader_id == user_id
    )) or 0
    if used + sum(len(content) for content in files.values()) > USER_STORAGE_BYTES:
        await session.commit()
        remove_attachment_files(expired)
        raise HTTPException(413, "Attachment storage quota exceeded")
    created = []
    try:
        for url, content in files.items():
            directory = VOICE_MEMOS_DIR if url.startswith("/api/voice-memos/") else MEDIA_DIR
            path = directory / url.rsplit("/", 1)[1]
            async with aiofiles.open(path, "xb") as target:
                created.append(url)
                await target.write(content)
            session.add(Attachment(url=url, room_id=room_id, uploader_id=user_id, byte_size=len(content)))
        await session.commit()
    except BaseException:
        remove_attachment_files(created)
        raise
    remove_attachment_files(expired)


async def download(session, user, directory, prefix, filename):
    url = prefix + filename
    # Existing attachments predate the upload table. Require a live message
    # in a current room for both legacy and new files.
    authorized = await session.scalar(
        select(Message.id).join(Room, Room.name == Message.room)
        .join(RoomMember, RoomMember.room_id == Room.id)
        .where(RoomMember.user_id == user.id,
               or_(Message.media_url == url, Message.media_thumbnail_url == url,
                   Message.voice_memo_url == url)).limit(1)
    )
    if not authorized or not filename.endswith(".enc"):
        raise HTTPException(404, "File not found")
    return FileResponse(safe_file(directory, filename), media_type="application/octet-stream",
                        headers={"Cache-Control": "private, no-store", "X-Content-Type-Options": "nosniff"})


def key_version(room):
    if not room.encrypted_keys:
        return None
    return hashlib.sha256(room.encrypted_keys.encode()).hexdigest()


async def require_member(session, room_name, user_id):
    member = await session.scalar(
        select(RoomMember.room_id).join(Room, Room.id == RoomMember.room_id)
        .where(Room.name == room_name, RoomMember.user_id == user_id)
    )
    if member is None:
        raise HTTPException(403, "Room membership required")
    return member


async def emit_users(ids, event, payload, skip_sid=None):
    for sid, identity in list(active_users.items()):
        if (identity["user_id"] in ids and sid != skip_sid
                and identity["expires"] > time.time()):
            await sio.emit(event, payload, to=sid)


async def presence_rules(session):
    """Returns who may see when someone is online, as sees(viewer_id, user)"""
    person, viewer = aliased(RoomMember), aliased(RoomMember)
    # Anyone can open a direct chat, so it only counts once the person has written in it
    wrote = select(Message.id).where(
        Message.room == Room.name, Message.sender_id == person.user_id, COUNTS_AS_UNREAD).exists()
    shared = set((await session.execute(
        select(person.user_id, viewer.user_id).distinct()
        .join(User, and_(User.id == person.user_id, User.presence == "shared"))
        .join(viewer, viewer.room_id == person.room_id)
        .join(Room, Room.id == person.room_id)
        .where(or_(Room.room_type != "dm", wrote))
    )).tuples())
    return lambda viewer_id, user: (
        viewer_id == user.id or user.presence == "everyone" or (user.id, viewer_id) in shared)


def people_for(viewer_id, users, sees):
    online = {identity["user_id"] for identity in active_users.values()}
    return [{
        "id": user.id,
        "username": user.username,
        "display_name": user.shown_name,
        "status": user.status if visible else "available",
        "is_online": visible and user.id in online,
        "avatar_url": user.avatar_url,
        "last_login": (user.last_login or user.created_at).isoformat() if visible else None,
    } for user in users for visible in [sees(viewer_id, user)]]


async def emit_people(session):
    """Everyone gets their own list, without what others hide from them"""
    users = (await session.scalars(select(User).order_by(User.id))).all()
    sees = await presence_rules(session)
    for viewer_id in {identity["user_id"] for identity in active_users.values()}:
        await emit_users({viewer_id}, "users_updated", {"users": people_for(viewer_id, users, sees)})


async def emit_room(room_name, event, payload, skip_sid=None):
    # Recheck membership at delivery, including for already connected devices.
    async with async_session_maker() as db:
        ids = set(await db.scalars(
            select(RoomMember.user_id).join(Room, Room.id == RoomMember.room_id)
            .where(Room.name == room_name)
        ))
    await emit_users(ids, event, payload, skip_sid)


async def starred_ids(session, user_id, messages):
    return set(await session.scalars(select(MessageStar.message_id).where(
        MessageStar.user_id == user_id, MessageStar.message_id.in_([msg.id for msg in messages])
    )))


# helper functions
def get_message_status(msg, current_user_id):
    """Determine message status for current user"""
    if msg.sender_id == current_user_id:
        # For sender: show aggregate status
        if not msg.receipts:
            return "sent"

        read_count = len([r for r in msg.receipts if r.status == "read"])
        delivered_count = len([r for r in msg.receipts if r.status == "delivered"])

        if read_count > 0:
            return "read"
        elif delivered_count > 0:
            return "delivered"
        else:
            return "sent"
    else:
        # For recipient: check their own receipt
        receipt = next((r for r in msg.receipts if r.user_id == current_user_id), None)
        if receipt:
            return receipt.status
        return "delivered"


def group_message_reactions(message_reactions):
    grouped_reactions = defaultdict(list)
    for reaction in message_reactions:
        grouped_reactions[reaction.reaction_type].append(reaction.user_id)
    return dict(grouped_reactions)


# Error handling decorator for user-friendly error messages
def handle_errors(func):
    """
    Decorator to catch exceptions and return user-friendly error messages.

    Usage:
        @api.post("/endpoint")
        @handle_errors
        async def my_endpoint(...):
            ...

    Returns HTTPException with appropriate status codes and messages that
    can be displayed in Toast notifications on the frontend.
    """

    @wraps(func)
    async def wrapper(*args, **kwargs):
        try:
            return await func(*args, **kwargs)
        except HTTPException:
            # Re-raise HTTPException as-is (already has proper status and detail)
            raise
        except ValueError as e:
            # Validation errors - 400 Bad Request
            logger.warning(f"Validation error in {func.__name__}: {str(e)}")
            raise HTTPException(
                status_code=status.HTTP_400_BAD_REQUEST,
                detail=str(e) or "Invalid input provided",
            )
        except PermissionError as e:
            # Permission errors - 403 Forbidden
            logger.warning(f"Permission error in {func.__name__}: {str(e)}")
            raise HTTPException(
                status_code=status.HTTP_403_FORBIDDEN,
                detail=str(e) or "You don't have permission to perform this action",
            )
        except FileNotFoundError as e:
            # Not found errors - 404
            logger.warning(f"Resource not found in {func.__name__}: {str(e)}")
            raise HTTPException(
                status_code=status.HTTP_404_NOT_FOUND,
                detail=str(e) or "Resource not found",
            )
        except Exception as e:
            # Unexpected errors - 500 Internal Server Error
            logger.error(
                f"Unexpected error in {func.__name__}: {str(e)}", exc_info=True
            )
            raise HTTPException(
                status_code=status.HTTP_500_INTERNAL_SERVER_ERROR,
                detail="An unexpected error occurred. Please try again later.",
            )

    return wrapper


@app.on_event("startup")
async def startup():
    await init_db()

    logger.info("=" * 60)
    logger.info("🚀 Chat App Server Started")
    logger.info("=" * 60)
    logger.info(
        f"Encryption: {'✅ Enabled' if is_encryption_enabled() else '❌ Disabled'}"
    )
    logger.info(f"Log Level: {LOG_LEVEL}")
    logger.info(f"Verbose: {VERBOSE_LOGGING}")
    logger.info(f"Allowed Origins: {', '.join(ALLOWED_ORIGINS)}")
    logger.info("=" * 60)


@app.get("/api/health")
def health():
    return {"status": "ok"}


# Pydantic models for requests
class UserCreate(BaseModel):
    username: str
    email: str
    password: str
    invitation: str = ""


async def login_response(response, session, user, challenge=None):
    claims = {"sub": user.username, "purpose": "access", "mfa": bool(user.totp_enabled)}
    if challenge:
        claims = {"sub": user.username, "purpose": "totp", "nonce": challenge}
    else:
        claims["jti"] = uuid.uuid4().hex
        await session.execute(delete(LoginSession).where(LoginSession.expires <= func.now()))
        session.add(LoginSession(
            id=claims["jti"], user_id=user.id,
            expires=datetime.now(timezone.utc) + timedelta(minutes=ACCESS_TOKEN_EXPIRE_MINUTES),
        ))
        await session.commit()
    minutes = 5 if challenge else ACCESS_TOKEN_EXPIRE_MINUTES
    response.set_cookie(
        SESSION_COOKIE, create_access_token(claims, timedelta(minutes=minutes)),
        max_age=minutes * 60, path="/", secure=SECURE_COOKIE, httponly=True, samesite="strict",
    )
    return {
        "user_id": user.id,
        "username": user.username,
        "requires_totp": bool(challenge),
    }


class Token(BaseModel):
    requires_totp: bool
    user_id: int
    username: str


class RoomCreate(BaseModel):
    name: str
    room_type: str  # 'group' or 'dm'
    member_ids: List[int]


class DMCreate(BaseModel):
    target_user_id: int


class MessageEdit(BaseModel):
    new_content: str
    key_version: str


class AddUserToRoom(BaseModel):
    room_name: str
    username: str


class RemoveUserFromRoom(BaseModel):
    room_name: str
    username: str


class MarkAsRead(BaseModel):
    message_ids: list[int]


class ThreadCreate(BaseModel):
    message_id: int  # The message to start a thread from
    first_reply: str  # The first reply in the thread (optional initial message)


class UpdateRoomSettings(BaseModel):
    slow_mode_enabled: bool | None = None
    slow_mode_interval: int | None = None


class UpdateRoomDisplayName(BaseModel):
    display_name: str


class RoomBackground(BaseModel):
    # The app knows the pictures. None is the plain background
    background: str | None = Field(max_length=30, pattern="^[a-z]+$")


class KeyChange(BaseModel):
    password: str = ""
    otp: str = ""


class PublicKeyUpdate(KeyChange):
    public_key: str


class RoomKeyRequest(BaseModel):
    encrypted_keys: dict[str, str]  # {user_id: encrypted_group_key}


# E2EE Key Recovery Models
class EncryptedPrivateKeyUpload(KeyChange):
    encrypted_private_key: str


class PasswordChange(KeyChange):
    new_password: str


class PasswordResetStart(BaseModel):
    code: str


class PasswordReset(PasswordResetStart):
    new_password: str
    proof: str = ""  # Authenticator code, or the opened challenge


class Invite(BaseModel):
    email: str


class AccountAction(KeyChange):
    action: Literal["sign_out", "soft_ban", "ban", "lift_ban",
                    "reset_password", "reset_account", "make_admin", "remove_admin"]


class ProfileUpdate(BaseModel):
    display_name: str | None = None  # Empty goes back to the username
    status: Literal["available", "away", "dnd", "focus"] | None = None
    presence: Literal["everyone", "shared", "nobody"] | None = None


class TOTPSetupRequest(BaseModel):
    pass  # No body needed


class TOTPVerifyRequest(BaseModel):
    token: str


class TOTPEnableRequest(BaseModel):
    token: str


async def name_taken(session, name, user_id=0):
    """Nobody can look like somebody else"""
    others = await session.execute(select(User.username, User.display_name).where(User.id != user_id))
    return name.casefold() in {other.casefold() for row in others for other in row if other}


# Authentication endpoints (keeping existing ones)
@api.post("/register", response_model=Token)
@limiter.limit(RATE_LIMITS["register"])
@handle_errors
async def register(
    response: Response,
    request: Request,
    user_data: UserCreate,
    session: AsyncSession = Depends(get_session),
):
    if os.getenv("ALLOW_REGISTRATION", "false").lower() != "true":
        raise HTTPException(403, "Registration is closed")
    user_data.email = invitations.normalize(user_data.email)
    if not await invitations.consume(session, user_data.email, user_data.invitation):
        raise HTTPException(403, "An unexpired invitation for this email is required")
    if not re.fullmatch(r"[\w.-]{1,50}", user_data.username) or len(user_data.email) > 100:
        raise ValueError("Invalid username or email")
    result = await session.execute(
        select(User).where(
            (User.username == user_data.username) | (func.lower(User.email) == user_data.email)
        )
    )
    if result.first() or await name_taken(session, user_data.username):
        raise ValueError("Username or email already registered")

    # try:
    hashed_password = get_password_hash(user_data.password)
    # except Exception as e:
    # print(f"Password hashing error: {e}")
    # raise HTTPException(status_code=400, detail="Invalid password format")

    new_user = User(
        username=user_data.username,
        email=user_data.email,
        hashed_password=hashed_password,
    )
    session.add(new_user)
    await session.commit()
    await session.refresh(new_user)

    return await login_response(response, session, new_user)


def refuse_banned(user):
    if user.ban == "full":
        raise HTTPException(403, "This account is banned. Contact the administrator of this server.")


@api.post("/token", response_model=Token)
@limiter.limit(RATE_LIMITS["auth"])
@handle_errors
async def login(
    response: Response,
    request: Request,
    form_data: OAuth2PasswordRequestForm = Depends(),
    session: AsyncSession = Depends(get_session),
):
    result = await session.execute(
        select(User).where(User.username == form_data.username)
    )
    user = result.scalar_one_or_none()

    if not user or not verify_password(form_data.password, user.hashed_password):
        raise HTTPException(
            status_code=status.HTTP_401_UNAUTHORIZED,
            detail="Incorrect username or password",
            headers={"WWW-Authenticate": "Bearer"},
        )
    refuse_banned(user)

    if user.totp_enabled:
        nonce = uuid.uuid4().hex
        await session.execute(insert(LoginChallenge).values(user_id=user.id, nonce=nonce)
                              .on_conflict_do_update(index_elements=["user_id"], set_={"nonce": nonce}))
        await session.commit()
        return await login_response(response, session, user, nonce)
    user.last_login = datetime.now(timezone.utc)
    await session.commit()
    return await login_response(response, session, user)


async def sign_out_devices(session, user_id, except_token=None):
    """Commits, then closes the connections of the sessions"""
    current = except_token and decode_session(except_token)["jti"]
    await session.execute(delete(LoginSession).where(
        LoginSession.user_id == user_id, LoginSession.id != current
    ))
    await session.execute(update(LoginChallenge).where(LoginChallenge.user_id == user_id).values(nonce=None))
    await session.commit()
    for sid, identity in list(active_users.items()):
        if identity["user_id"] == user_id and identity["session"] != current:
            await sio.disconnect(sid)


@api.post("/logout")
async def logout(
    response: Response,
    other_devices: bool = False,
    token: str = Depends(session_cookie),
    current_user: User = Depends(get_current_user),
    session: AsyncSession = Depends(get_session),
):
    if other_devices:
        await sign_out_devices(session, current_user.id, token)
        return {"signed_out": True}
    session_id = decode_session(token)["jti"]
    await session.execute(delete(LoginSession).where(LoginSession.id == session_id))
    await session.commit()
    for sid, identity in list(active_users.items()):
        if identity["session"] == session_id:
            await sio.disconnect(sid)
    response.delete_cookie(SESSION_COOKIE, path="/", secure=SECURE_COOKIE, httponly=True, samesite="strict")
    return {"signed_out": True}


class AndroidDevice(BaseModel):
    token: str = Field(min_length=20, max_length=2048, pattern=r"^[a-zA-Z0-9_:-]+$")
    sound: bool
    previews: bool = False


@api.put("/push/device")
async def register_device(data: AndroidDevice, current_user: User = Depends(get_current_user),
                          token: str = Depends(session_cookie), session: AsyncSession = Depends(get_session)):
    if not push.enabled():
        raise HTTPException(503, "Push delivery is not configured")
    sid = decode_session(token)["jti"]
    await session.execute(delete(PushDevice).where(PushDevice.token == data.token, PushDevice.session_id != sid))
    await session.execute(insert(PushDevice).values(session_id=sid, **data.model_dump())
                          .on_conflict_do_update(index_elements=[PushDevice.session_id],
                                                 set_=data.model_dump()))
    await session.commit()
    return {"registered": True}


@api.delete("/push/device")
async def unregister_device(current_user: User = Depends(get_current_user),
                            token: str = Depends(session_cookie), session: AsyncSession = Depends(get_session)):
    await session.execute(delete(PushDevice).where(PushDevice.session_id == decode_session(token)["jti"]))
    await session.commit()
    return {"registered": False}


@api.get("/users/me")
@handle_errors
async def read_users_me(current_user: User = Depends(get_current_user)):
    return {
        "id": current_user.id,
        "username": current_user.username,
        "email": current_user.email,
        "avatar_url": current_user.avatar_url,
        "is_admin": bool(current_user.is_admin),
        "has_key": bool(current_user.public_key),
        "totp_enabled": bool(current_user.totp_enabled),
        "presence": current_user.presence,
    }


@api.put("/users/me")
@limiter.limit(RATE_LIMITS["update_room"])
@handle_errors
async def update_profile(
    request: Request,
    data: ProfileUpdate,
    current_user: User = Depends(get_current_user),
    session: AsyncSession = Depends(get_session),
):
    """Change the name and status that others see"""
    if data.display_name is not None:
        name = " ".join(unicodedata.normalize("NFKC", data.display_name).split())
        # Also refuses invisible characters, which could copy another name
        if len(name) > 50 or not name.isprintable():
            raise ValueError("Use up to 50 ordinary characters")
        if name and await name_taken(session, name, current_user.id):
            raise ValueError("Someone else uses this name")
        current_user.display_name = name if name not in ("", current_user.username) else None
    if data.status:
        current_user.status = data.status
    if data.presence:
        current_user.presence = data.presence
    await session.commit()
    await emit_people(session)
    return {"display_name": current_user.shown_name, "status": current_user.status, "presence": current_user.presence}


@api.post("/users/me/password")
@limiter.limit(RATE_LIMITS["totp"])
@handle_errors
async def change_password(
    request: Request,
    data: PasswordChange,
    token: str = Depends(session_cookie),
    current_user: User = Depends(get_current_user),
    session: AsyncSession = Depends(get_session),
):
    """The private key backup uses the recovery phrase, so it stays valid"""
    await session.refresh(current_user, with_for_update=True)
    new_hash = get_password_hash(data.new_password)
    await reauthenticate(session, current_user, data)
    current_user.hashed_password = new_hash
    await sign_out_devices(session, current_user.id, token)
    return {"message": "Password changed"}


async def find_reset(session, code):
    user = await session.scalar(select(User).where(
        User.reset_token == invitations.digest(code),
        User.reset_token_expires > datetime.now(timezone.utc).replace(tzinfo=None),
    ).with_for_update())
    if not user:
        raise HTTPException(403, "This code is wrong or has expired")
    refuse_banned(user)
    return user


@api.post("/password-reset/start")
@limiter.limit(RATE_LIMITS["auth"])
@handle_errors
async def start_password_reset(
    request: Request, data: PasswordResetStart, session: AsyncSession = Depends(get_session),
):
    """The code comes from an administrator, so it is not enough to take over an account"""
    user = await find_reset(session, data.code)
    if user.totp_enabled:
        return {"username": user.username, "proof": "otp"}
    if not user.public_key:
        return {"username": user.username, "proof": None}
    # Only the private key opens this, and the recovery phrase opens the private key
    nonce = uuid.uuid4().hex
    challenge = load_der_public_key(base64.b64decode(user.public_key)).encrypt(
        nonce.encode(), padding.OAEP(padding.MGF1(SHA256()), SHA256(), None))
    await session.merge(LoginChallenge(user_id=user.id, nonce=nonce))
    await session.commit()
    return {
        "username": user.username,
        "proof": "phrase",
        "encrypted_private_key": user.encrypted_private_key,
        "challenge": base64.b64encode(challenge).decode(),
    }


@api.post("/password-reset", response_model=Token)
@limiter.limit(RATE_LIMITS["auth"])
@handle_errors
async def finish_password_reset(
    response: Response, request: Request, data: PasswordReset, session: AsyncSession = Depends(get_session),
):
    user = await find_reset(session, data.code)
    new_hash = get_password_hash(data.new_password)
    if user.totp_enabled:
        await check_otp(session, user, data.proof)
    elif user.public_key:
        state = await session.get(LoginChallenge, user.id, with_for_update=True)
        if not state or not state.nonce or state.nonce != data.proof:
            raise HTTPException(403, "The recovery phrase could not be confirmed. Please start again.")
    user.hashed_password = new_hash
    user.reset_token = user.reset_token_expires = None
    user.last_login = datetime.now(timezone.utc)
    await sign_out_devices(session, user.id)
    return await login_response(response, session, user)


@api.get("/media-config")
async def get_allowed_files():
    return {
        "registration_open": os.getenv("ALLOW_REGISTRATION", "false").lower() == "true",
        "env": {
            "image_types": ALLOWED_IMAGE_TYPES,
            "video_types": ALLOWED_VIDEO_TYPES,
            "document_types": ALLOWED_DOCUMENT_TYPES,
        }
    }


class LinkPreviewRequest(BaseModel):
    url: str


# Off unless enabled: the server visits links that members post
LINK_PREVIEWS = os.getenv("ENABLE_LINK_PREVIEWS") == "true"


# POST keeps links out of access logs
@api.post("/link-preview")
@limiter.limit(RATE_LIMITS["link_preview"])
async def get_link_preview(
    request: Request,
    data: LinkPreviewRequest,
    current_user: User = Depends(get_current_user),
):
    preview = LINK_PREVIEWS and len(data.url) <= 2048 and await link_preview.cached_preview(data.url)
    if not preview:
        raise HTTPException(404, "No preview")
    return preview


@api.get("/ice-servers")
async def get_ice_servers(current_user: User = Depends(get_current_user)):
    """Call relay with a login that coturn (use-auth-secret) accepts for 12 hours."""
    secret = os.getenv("TURN_SECRET")
    if not secret:
        return []
    username = f"{int(time.time()) + 12 * 3600}:{current_user.id}"
    credential = hmac.digest(secret.encode(), username.encode(), "sha1")
    return [{
        "urls": os.environ["TURN_URL"],
        "username": username,
        "credential": base64.b64encode(credential).decode(),
    }]


##########################################
########## ENCRYPTION ENDPOINTS ##########
##########################################


async def reauthenticate(session, user, data):
    if not data.password or not verify_password(data.password, user.hashed_password):
        raise HTTPException(403, "Enter your current password")
    if user.totp_enabled:
        await check_otp(session, user, data.otp)


async def check_otp(session, user, otp):
    state = await session.get(LoginChallenge, user.id, with_for_update=True)
    now = datetime.now(timezone.utc)
    step = int(now.timestamp()) // 30
    if (not state or (state.last_step or 0) >= step or not otp
            or not pyotp.TOTP(unseal(user.id, user.totp_secret)).verify(otp, for_time=now)):
        raise HTTPException(403, "Confirm with a fresh authenticator code")
    state.last_step = step


@api.post("/users/me/public-key")
@limiter.limit(RATE_LIMITS["totp"])
@handle_errors
async def update_public_key(
    request: Request,
    data: PublicKeyUpdate,
    current_user: User = Depends(get_current_user),
    session: AsyncSession = Depends(get_session),
):
    """Store user's public key for E2EE"""
    await session.refresh(current_user, with_for_update={"key_share": True})
    first = current_user.public_key is None
    if not first:
        await reauthenticate(session, current_user, data)
    if not data.public_key or len(data.public_key) > 16384:
        raise ValueError("Invalid key data")
    current_user.public_key = data.public_key
    # Rooms made before this person had a key need a new one that includes them
    rooms = list(await session.scalars(
        select(Room).join(RoomMember, RoomMember.room_id == Room.id)
        .where(RoomMember.user_id == current_user.id, Room.encrypted_keys.isnot(None))
    )) if first else []
    for room in rooms:
        room.encrypted_keys = None
    await session.commit()
    logger.info(f"🔐 Public key updated for {current_user.username}")
    for room in rooms:
        await emit_room(room.name, "room_key_rotation_needed", {
            "room_name": room.name,
            "new_member_id": current_user.id,
            "new_member_username": current_user.username,
        })
    return {"message": "Public key updated"}


@api.get("/users/{user_id}/public-key")
@handle_errors
async def get_user_public_key(
    user_id: int,
    current_user: User = Depends(get_current_user),
    session: AsyncSession = Depends(get_session),
):
    """Get a user's public key for E2EE"""
    result = await session.execute(select(User).where(User.id == user_id))
    user = result.scalar_one_or_none()

    if not user or not user.public_key:
        raise FileNotFoundError("Public key not found")

    return {
        "user_id": user.id,
        "username": user.username,
        "public_key": user.public_key,
    }


# E2EE Key Recovery Endpoints
@api.post("/users/me/encrypted-private-key")
@limiter.limit(RATE_LIMITS["totp"])
@handle_errors
async def upload_encrypted_private_key(
    request: Request,
    data: EncryptedPrivateKeyUpload,
    current_user: User = Depends(get_current_user),
    session: AsyncSession = Depends(get_session),
):
    """Upload encrypted private key for cloud backup (encrypted with master key derived from recovery phrase)"""
    await session.refresh(current_user, with_for_update=True)
    if current_user.encrypted_private_key is not None:
        await reauthenticate(session, current_user, data)
    if not data.encrypted_private_key or len(data.encrypted_private_key) > 16384:
        raise ValueError("Invalid key data")
    current_user.encrypted_private_key = data.encrypted_private_key
    current_user.key_version = (current_user.key_version or 0) + 1
    current_user.key_created_at = datetime.now(timezone.utc)
    await session.commit()
    logger.info(f"🔐 Encrypted private key uploaded for {current_user.username}")
    return {"message": "Encrypted private key saved"}


@api.get("/users/me/encrypted-private-key")
@handle_errors
async def get_encrypted_private_key(
    current_user: User = Depends(get_current_user),
):
    """Get encrypted private key for recovery on new device"""
    if not current_user.encrypted_private_key:
        return {"has_backup": False, "public_key": current_user.public_key}

    return {
        "has_backup": True,
        "public_key": current_user.public_key,
        "encrypted_private_key": current_user.encrypted_private_key,
        "key_version": current_user.key_version,
        "key_created_at": (
            current_user.key_created_at.isoformat()
            if current_user.key_created_at
            else None
        ),
    }


# TOTP 2FA Endpoints
@api.post("/users/me/totp/setup")
@handle_errors
async def setup_totp(
    current_user: User = Depends(get_current_user),
    session: AsyncSession = Depends(get_session),
):
    """Generate TOTP secret and return QR code data"""
    await session.refresh(current_user, with_for_update=True)
    if current_user.totp_enabled:
        raise HTTPException(409, "Two-factor authentication already enabled")
    # Repeated setup requests must not invalidate an already displayed QR.
    secret = (unseal(current_user.id, current_user.totp_secret)
              if current_user.totp_secret else pyotp.random_base32())

    # Create TOTP URI for QR code
    totp_uri = pyotp.totp.TOTP(secret).provisioning_uri(
        name=current_user.email, issuer_name="Chat App E2EE"
    )

    # Store secret (but don't enable yet - user must verify first)
    current_user.totp_secret = seal(current_user.id, secret)
    await session.commit()

    logger.info(f"🔐 TOTP setup initiated for {current_user.username}")

    return {
        "secret": secret,
        "qr_uri": totp_uri,
        "message": "Scan QR code with authenticator app and verify",
    }


@api.post("/users/me/totp/enable")
@limiter.limit(RATE_LIMITS["totp"])
@handle_errors
async def enable_totp(
    response: Response,
    request: Request,
    data: TOTPEnableRequest,
    current_user: User = Depends(get_current_user),
    session: AsyncSession = Depends(get_session),
):
    """Verify TOTP token and enable 2FA"""
    await session.refresh(current_user, with_for_update=True)
    if current_user.totp_enabled:
        raise HTTPException(409, "Two-factor authentication already enabled")
    if not current_user.totp_secret:
        raise ValueError("TOTP not set up. Call /totp/setup first")

    # Verify token
    totp = pyotp.TOTP(unseal(current_user.id, current_user.totp_secret))
    if not totp.verify(data.token):
        raise ValueError("Invalid TOTP token")

    # Enable 2FA
    current_user.totp_enabled = True
    await session.execute(delete(LoginSession).where(LoginSession.user_id == current_user.id))
    # There is a row already after turning it off and on again
    await session.merge(LoginChallenge(user_id=current_user.id, nonce=None, last_step=int(time.time()) // 30))
    await session.commit()

    logger.info(f"✅ TOTP 2FA enabled for {current_user.username}")

    for sid, identity in list(active_users.items()):
        if identity["user_id"] == current_user.id:
            await sio.disconnect(sid)
    return await login_response(response, session, current_user)


@api.post("/users/me/totp/disable")
@limiter.limit(RATE_LIMITS["totp"])
@handle_errors
async def disable_totp(
    request: Request,
    data: KeyChange,
    current_user: User = Depends(get_current_user),
    session: AsyncSession = Depends(get_session),
):
    """Turn off 2FA, also to set it up again on another phone"""
    await session.refresh(current_user, with_for_update=True)
    await reauthenticate(session, current_user, data)
    current_user.totp_enabled = False
    current_user.totp_secret = None  # The next setup makes a new one
    await session.commit()
    logger.info(f"🔐 TOTP 2FA turned off for {current_user.username}")
    return {"message": "Two-factor authentication is off"}


@api.post("/users/me/totp/verify")
@limiter.limit(RATE_LIMITS["totp"])
@handle_errors
async def verify_totp(
    response: Response,
    request: Request,
    data: TOTPVerifyRequest,
    token: str = Depends(session_cookie),
    session: AsyncSession = Depends(get_session),
):
    claims = decode_session(token, "totp")
    user = await session.scalar(select(User).where(User.username == claims["sub"]))
    if not user or not user.totp_enabled or not user.totp_secret:
        raise HTTPException(401, "Invalid challenge")
    refuse_banned(user)
    challenge = await session.get(LoginChallenge, user.id, with_for_update=True)
    now = datetime.now(timezone.utc)
    step = int(now.timestamp()) // 30
    if (not challenge or not challenge.nonce or challenge.nonce != claims.get("nonce")
            or (challenge.last_step or 0) >= step
            or not pyotp.TOTP(unseal(user.id, user.totp_secret)).verify(data.token, for_time=now)):
        raise HTTPException(401, "Invalid or already used code")
    challenge.nonce = None
    challenge.last_step = step
    user.last_login = now
    await session.commit()
    return await login_response(response, session, user)


@api.get("/users/me/totp/status")
@handle_errors
async def get_totp_status(
    current_user: User = Depends(get_current_user),
):
    """Check if user has 2FA enabled"""
    return {
        "totp_enabled": current_user.totp_enabled,
        "has_totp_secret": bool(current_user.totp_secret),
    }


@api.post("/rooms/{room_name}/keys")
@handle_errors
async def update_room_keys(
    room_name: str,
    data: RoomKeyRequest,
    current_user: User = Depends(get_current_user),
    session: AsyncSession = Depends(get_session),
):
    """Update encrypted group keys for a room"""
    import json
    from sqlalchemy import select

    # Use SELECT FOR UPDATE to lock the row and prevent race conditions
    # This ensures only one client can update keys at a time
    room_result = await session.execute(
        select(Room)
        .options(selectinload(Room.members))
        .where(Room.name == room_name)
        .with_for_update(key_share=True)
    )
    room = room_result.scalar_one_or_none()

    if not room:
        raise FileNotFoundError("Room not found")

    if current_user.id not in {m.user_id for m in room.members}:
        raise HTTPException(403, "Room membership required")
    # Members who have not set up encryption get the key once they do
    recipients = {str(current_user.id)} | {str(user_id) for user_id in await session.scalars(
        select(User.id).join(RoomMember, RoomMember.user_id == User.id)
        .where(RoomMember.room_id == room.id, User.public_key.isnot(None))
    )}
    if set(data.encrypted_keys) != recipients or not all(data.encrypted_keys.values()):
        raise HTTPException(409, "Keys must cover exactly the current members")
    if room.encrypted_keys:
        return {"message": "Room keys already set", "was_first": False}
    room.encrypted_keys = json.dumps(data.encrypted_keys)

    system_message = Message(
        room=room_name,
        sender_id=current_user.id,
        content="Room keys rotated",
        message_type="system.room_keys_rotated",
    )
    session.add(system_message)
    await session.commit()
    await session.refresh(system_message)
    await session.refresh(system_message, ["sender"])

    room.last_message_id = system_message.id
    await session.commit()

    logger.info(f"🔐 Room keys updated for {room_name}")

    await emit_room(room_name,
        "new_message",
        {
            "id": system_message.id,
            "username": current_user.username,
            "sender_username": current_user.username,
            "content": system_message.content,
            "timestamp": system_message.timestamp.isoformat(),
            "sender_id": current_user.id,
            "room": {
                "name": room.name,
                "display_name": room.display_name or room.name,
                "room_type": room.room_type,
                "avatar_url": room.avatar_url,
                "member_user_ids": [member.user_id for member in room.members],
            },
            "message_type": "system.room_keys_rotated",
            "is_edited": False,
            "edited_at": None,
        },
    )

    return {"message": "Room keys updated", "was_first": True}


@api.get("/rooms/{room_name}/keys")
@handle_errors
async def get_room_keys(
    room_name: str,
    current_user: User = Depends(get_current_user),
    session: AsyncSession = Depends(get_session),
):
    """Get encrypted group key for current user"""
    room_result = await session.execute(select(Room).where(Room.name == room_name))
    room = room_result.scalar_one_or_none()

    if not room:
        raise HTTPException(status_code=404, detail="Room not found")

    # Check membership
    member_result = await session.execute(
        select(RoomMember).where(
            and_(RoomMember.room_id == room.id, RoomMember.user_id == current_user.id)
        )
    )
    if not member_result.scalar_one_or_none():
        raise PermissionError(
            f"User {current_user.username} is not a member of {room_name}"
        )

    import json

    encrypted_keys = json.loads(room.encrypted_keys) if room.encrypted_keys else {}
    user_key = encrypted_keys.get(str(current_user.id))

    members_result = await session.execute(
        select(User)
        .join(RoomMember, RoomMember.user_id == User.id)
        .where(RoomMember.room_id == room.id)
    )
    members = members_result.scalars().all()

    member_keys = {
        str(m.id): {"username": m.username, "public_key": m.public_key}
        for m in members
        if m.public_key
    }

    if not user_key:
        return {
            "room_name": room_name,
            "encrypted_key": None,
            "needs_setup": True,
            "room_type": room.room_type,
            "member_public_keys": member_keys,
        }

    return {
        "room_name": room_name,
        "encrypted_key": user_key,
        "key_version": key_version(room),
        "needs_setup": False,
        "member_public_keys": member_keys,
        "room_type": room.room_type,
    }


# Room endpoints
@api.get("/rooms")
@limiter.limit(RATE_LIMITS["read_rooms"])
@handle_errors
async def get_rooms(
    request: Request,
    token: str = Depends(session_cookie),
    current_user: User = Depends(get_current_user),
    session: AsyncSession = Depends(get_session),
):
    """Get all rooms the current user is a member of"""
    push_session = decode_session(token)["jti"] if push.enabled() else None
    result = await session.execute(
        select(Room, RoomMember)
        .join(RoomMember, RoomMember.room_id == Room.id)
        .options(selectinload(Room.members).selectinload(RoomMember.user))
        .where(RoomMember.user_id == current_user.id)
        .order_by(Room.created_at.desc())
    )
    user_rooms = result.all()

    online_user_ids = set(u["user_id"] for u in active_users.values())
    sees = await presence_rules(session)

    room_data = []
    for room, room_member in user_rooms:
        unread_count = await session.scalar(
            select(func.count(Message.id)).where(
                Message.room == room.name,
                Message.id > (room_member.last_read_message_id or 0),
                Message.sender_id != current_user.id,
                COUNTS_AS_UNREAD,
            )
        )

        # Get last message preview
        last_message_result = await session.execute(
            select(Message)
            .options(
                selectinload(Message.sender),
                selectinload(Message.receipts),
            )
            .where(
                and_(
                    Message.room == room.name,
                    Message.thread_id == None,
                )
            )
            .order_by(Message.timestamp.desc())
            .limit(1)
        )
        last_message = last_message_result.scalar_one_or_none()

        # A direct chat that someone only opened is not worth showing
        started = room.room_type != "dm" or bool(await session.scalar(
            select(Message.id).where(
                Message.room == room.name,
                Message.message_type.is_distinct_from("system.room_keys_rotated"),
            ).limit(1)))

        has_online_members = False
        for member in room.members:
            if (member.user_id != current_user.id and member.user_id in online_user_ids
                    and sees(current_user.id, member.user)):
                has_online_members = True
                break

        # Determine avatar_url and display_name based on room type
        avatar_url = room.avatar_url
        display_name = room.display_name or room.name

        if room.room_type == "dm":
            # For DMs, get the other user's info
            other_member = next(
                (m for m in room.members if m.user_id != current_user.id), None
            )
            if other_member:
                other_user_result = await session.execute(
                    select(User).where(User.id == other_member.user_id)
                )
                other_user = other_user_result.scalar_one_or_none()
                if other_user:
                    avatar_url = other_user.avatar_url  # Use other user's avatar
                    display_name = other_user.shown_name  # Use other user's name

        room_data.append(
            {
                "id": room.id,
                "name": room.name,
                "created_by": room.created_by,
                "display_name": display_name,
                "room_type": room.room_type,
                "started": started,
                "unread_count": unread_count,
                "call": call_info(room.name),
                "member_count": len(room.members),
                "members": [
                    {
                        "id": member.user_id,
                        "username": member.user.username,
                        "avatar_url": member.user.avatar_url,
                    }
                    for member in room.members
                ],
                "last_message": {
                    "id": last_message.id if last_message else None,
                    "content": last_message.content if last_message else None,
                    "room": (
                        {
                            "name": room.name,
                            "display_name": room.display_name or room.name,
                            "room_type": room.room_type,
                            "avatar_url": room.avatar_url,
                        }
                        if last_message
                        else None
                    ),
                    "message_type": last_message.message_type if last_message else None,
                    "type": last_message.message_type if last_message else None,
                    "time": (
                        last_message.timestamp.isoformat() if last_message else None
                    ),
                    "sender_id": last_message.sender.id if last_message else None,
                    "sender_username": (
                        last_message.sender.username if last_message else None
                    ),
                    "status": (
                        get_message_status(last_message, current_user.id)
                        if last_message
                        else None
                    ),
                },
                "notifications_muted": room_member.notifications_muted,
                **({"push_route": push.route(push_session, room.id),
                    "push_key": base64.b64encode(push.preview_key(push_session, room.id)).decode()}
                   if push_session else {}),
                "background": room_member.background,
                "avatar_url": avatar_url,
                "has_online_members": has_online_members,
            }
        )

    room_data.sort(key=lambda x: x["last_message"]["time"] or "", reverse=True)

    return {"rooms": room_data}


@api.post("/rooms")
@limiter.limit(RATE_LIMITS["create_room"])
@handle_errors
async def create_room(
    request: Request,
    room_data: RoomCreate,
    current_user: User = Depends(get_current_user),
    session: AsyncSession = Depends(get_session),
):
    """Create a new group chat room"""
    if (not room_data.name.strip() or len(room_data.name) > 50
            or re.search(r"[/\\\x00-\x1f]", room_data.name)
            or room_data.name in {".", "..", "__proto__", "constructor", "prototype"}):
        raise ValueError("Invalid room name")
    if room_data.room_type != "group" or room_data.name.lower().startswith("dm_"):
        raise ValueError(f"Invalid room type: {room_data.room_type}")

    # Check if room name already exists for group chats
    if room_data.room_type == "group":
        result = await session.execute(select(Room).where(Room.name == room_data.name))
        if result.scalar_one_or_none():
            raise ValueError(f"Room with name {room_data.name} already exists")

    # Create room
    new_room = Room(
        name=room_data.name, room_type=room_data.room_type, created_by=current_user.id
    )
    session.add(new_room)
    await session.flush()

    # Add creator as member
    creator_member = RoomMember(room_id=new_room.id, user_id=current_user.id)
    session.add(creator_member)

    # Add other members
    for user_id in room_data.member_ids:
        if user_id != current_user.id:
            member = RoomMember(room_id=new_room.id, user_id=user_id)
            session.add(member)

    await session.commit()
    await session.refresh(new_room)
    await emit_room(new_room.name, "room_membership_changed", {
        "room_name": new_room.name, "action": "created", "username": current_user.username,
    })

    return {
        "id": new_room.id,
        "name": new_room.name,
        "room_type": new_room.room_type,
        "created_by": new_room.created_by,
    }


@api.put("/rooms/{room_name}/settings")
@limiter.limit(RATE_LIMITS["update_room"])
@handle_errors
async def update_room_settings(
    request: Request,
    room_name: str,
    settings: UpdateRoomSettings,
    current_user: User = Depends(get_current_user),
    session: AsyncSession = Depends(get_session),
):
    """Update room settings (owner only)"""

    # Get room
    result = await session.execute(select(Room).where(Room.name == room_name))
    room = result.scalar_one_or_none()

    if not room:
        raise FileNotFoundError(f"Room '{room_name}' not found")

    # Check if user is owner
    if room.created_by != current_user.id:
        raise PermissionError("Only the room owner can update settings")

    # Update settings
    if settings.slow_mode_enabled is not None:
        room.slow_mode_enabled = settings.slow_mode_enabled

    if settings.slow_mode_interval is not None:
        # Validate interval (1 second to 1 hour)
        if settings.slow_mode_interval < 1 or settings.slow_mode_interval > 3600:
            raise ValueError("Interval must be between 1 and 3600 seconds")
        room.slow_mode_interval = settings.slow_mode_interval

    await session.commit()

    logger.info(
        f"⚙️ {current_user.username} updated {room_name} settings: slow_mode={room.slow_mode_enabled}, interval={room.slow_mode_interval}"
    )

    # Broadcast settings change
    await emit_room(room_name,
        "room_settings_updated",
        {
            "room_name": room_name,
            "slow_mode_enabled": room.slow_mode_enabled,
            "slow_mode_interval": room.slow_mode_interval,
        },
    )

    return {
        "slow_mode_enabled": room.slow_mode_enabled,
        "slow_mode_interval": room.slow_mode_interval,
    }


@api.get("/rooms/{room_name}/settings")
@handle_errors
async def get_room_settings(
    room_name: str,
    current_user: User = Depends(get_current_user),
    session: AsyncSession = Depends(get_session),
):
    await require_member(session, room_name, current_user.id)
    """Get room settings"""

    result = await session.execute(select(Room).where(Room.name == room_name))
    room = result.scalar_one_or_none()

    if not room:
        raise PermissionError(f"Room '{room_name}' not found")

    return {
        "slow_mode_enabled": room.slow_mode_enabled,
        "slow_mode_interval": room.slow_mode_interval,
        "is_owner": room.created_by == current_user.id,
    }


@api.post("/rooms/members/add")
@handle_errors
async def add_user_to_room(
    data: AddUserToRoom,
    current_user: User = Depends(get_current_user),
    session: AsyncSession = Depends(get_session),
):
    """Add a user to a room (owner only)"""

    # Get room
    room_result = await session.execute(
        select(Room)
        .options(selectinload(Room.members))
        .where(Room.name == data.room_name)
        .with_for_update(key_share=True)
    )
    room = room_result.scalar_one_or_none()

    if not room:
        raise FileNotFoundError(f"Room '{data.room_name}")

    # Check if DM room
    if room.room_type == "dm":
        raise ValueError(f"Cannot add users to DM rooms")

    # Check if current user is owner
    if room.created_by != current_user.id:
        raise PermissionError("Only the room owner can add users")

    # Get user to add
    user_result = await session.execute(
        select(User).where(User.username == data.username)
    )
    user_to_add = user_result.scalar_one_or_none()

    if not user_to_add:
        raise FileNotFoundError(f"User '{data.username}' not found")

    # Check if already a member
    existing_member = await session.execute(
        select(RoomMember).where(
            and_(RoomMember.room_id == room.id, RoomMember.user_id == user_to_add.id)
        )
    )
    if existing_member.scalar_one_or_none():
        raise ValueError(f"User '{data.username}' is already a member")

    # Add user to room
    new_member = RoomMember(room_id=room.id, user_id=user_to_add.id)
    session.add(new_member)

    system_message = Message(
        content=f"{current_user.shown_name} added {user_to_add.shown_name} to the room",
        sender_id=current_user.id,
        room=data.room_name,
        message_type="system.member_added",
    )
    room.encrypted_keys = None
    session.add(system_message)
    await session.commit()
    await session.refresh(room, ["members"])
    await session.refresh(system_message)
    await session.refresh(system_message, ["sender"])

    room.last_message_id = system_message.id
    await session.commit()

    logger.info(f"👥 {current_user.username} added {data.username} to {data.room_name}")

    await emit_room(data.room_name,
        "room_key_rotation_needed",
        {
            "room_name": data.room_name,
            "new_member_id": user_to_add.id,
            "new_member_username": data.username,
        },
    )

    await emit_room(data.room_name,
        "new_message",
        {
            "id": system_message.id,
            "username": current_user.username,
            "sender_username": current_user.username,
            "content": system_message.content,
            "timestamp": system_message.timestamp.isoformat(),
            "sender_id": current_user.id,
            "room": {
                "name": room.name,
                "display_name": room.display_name or room.name,
                "room_type": room.room_type,
                "avatar_url": room.avatar_url,
                "member_user_ids": [member.user_id for member in room.members],
            },
            "message_type": "system.member_added",
            "is_edited": False,
            "edited_at": None,
            "metadata": {
                "added_user": data.username,
                "added_by": current_user.username,
            },
        },
    )

    await emit_room(data.room_name,
        "room_membership_changed",
        {
            "action": "added",
            "room_name": data.room_name,
            "username": data.username,
            "added_by": current_user.username,
        },
    )

    return {"message": f"Added {data.username} to {data.room_name}"}


# Remove user from room
@api.post("/rooms/members/remove")
@handle_errors
async def remove_user_from_room(
    data: RemoveUserFromRoom,
    current_user: User = Depends(get_current_user),
    session: AsyncSession = Depends(get_session),
):
    """Remove a user from a room (owner only)"""

    # Get room
    room_result = await session.execute(
        select(Room)
        .options(selectinload(Room.members))
        .where(Room.name == data.room_name)
        .with_for_update(key_share=True)
    )
    room = room_result.scalar_one_or_none()

    if not room:
        raise FileNotFoundError(f"Room '{data.room_name}' not found")

    # Check if DM room
    if room.room_type == "dm":
        raise ValueError("Cannot remove users from DM rooms")

    # Check if current user is owner
    if room.created_by != current_user.id:
        raise PermissionError("Only the room owner can remove users")

    # Get user to remove
    user_result = await session.execute(
        select(User).where(User.username == data.username)
    )
    user_to_remove = user_result.scalar_one_or_none()

    if not user_to_remove:
        raise FileNotFoundError(f"User '{data.username}' not found")

    # Cannot remove the owner
    if user_to_remove.id == room.created_by:
        raise ValueError("Cannot remove the room owner")

    # Remove user from room
    result = await session.execute(
        delete(RoomMember).where(
            and_(
                RoomMember.room_id == room.id,
                RoomMember.user_id == user_to_remove.id,
            )
        )
    )

    if result.rowcount == 0:
        raise ValueError(f"User '{data.username}' is not a member")

    # Create system message
    system_message = Message(
        content=f"{current_user.shown_name} removed {user_to_remove.shown_name} from the room",
        sender_id=current_user.id,
        room=data.room_name,
        message_type="system.member_removed",
    )
    room.encrypted_keys = None
    session.add(system_message)
    await session.commit()
    participant = active_calls.get(data.room_name, {}).get(user_to_remove.id)
    if participant:
        await sio.emit("call_revoked", to=participant["sid"])
        await leave_call.__wrapped__(participant["sid"], {"roomName": data.room_name})
    await session.refresh(room, ["members"])
    await session.refresh(system_message)
    await session.refresh(system_message, ["sender"])

    # Update room's last message
    room.last_message_id = system_message.id
    await session.commit()

    logger.info(
        f"👥 {current_user.username} removed {data.username} from {data.room_name}"
    )

    # Emit key rotation event (security: removed users should not decrypt new messages)
    await emit_room(data.room_name,
        "room_key_rotation_needed",
        {
            "room_name": data.room_name,
            "removed_member_id": user_to_remove.id,
            "removed_member_username": data.username,
        },
    )

    # Broadcast system message
    await emit_room(data.room_name,
        "new_message",
        {
            "id": system_message.id,
            "username": current_user.username,
            "sender_username": current_user.username,
            "content": system_message.content,
            "timestamp": system_message.timestamp.isoformat(),
            "sender_id": current_user.id,
            "room": {
                "name": room.name,
                "display_name": room.display_name or room.name,
                "room_type": room.room_type,
                "avatar_url": room.avatar_url,
                "member_user_ids": [member.user_id for member in room.members],
            },
            "message_type": "system.member_removed",
            "is_edited": False,
            "edited_at": None,
            "metadata": {
                "removed_user": data.username,
                "removed_by": current_user.username,
            },
        },
    )

    await emit_users({user_to_remove.id}, "room_membership_changed", {
        "action": "removed", "room_name": data.room_name,
        "username": data.username, "removed_by": current_user.username,
    })
    await emit_room(data.room_name,
        "room_membership_changed",
        {
            "action": "removed",
            "room_name": data.room_name,
            "username": data.username,
            "removed_by": current_user.username,
        },
    )

    return {"message": f"Removed {data.username} from {data.room_name}"}


@api.post("/rooms/{room_name}/leave")
@handle_errors
async def leave_room(
    room_name: str,
    current_user: User = Depends(get_current_user),
    session: AsyncSession = Depends(get_session),
):
    """Leave a room (any member can leave, except DM rooms)"""

    # Get room
    room_result = await session.execute(
        select(Room).options(selectinload(Room.members)).where(Room.name == room_name)
        .with_for_update(key_share=True)
    )
    room = room_result.scalar_one_or_none()

    if not room:
        raise FileNotFoundError(f"Room '{room_name}' not found")

    # Check if DM room
    if room.room_type == "dm":
        raise ValueError("Cannot leave DM rooms")

    # Check if user is the owner
    if room.created_by == current_user.id:
        raise ValueError("Cannot leave a room you created")

    # Remove user from room
    result = await session.execute(
        delete(RoomMember).where(
            and_(
                RoomMember.room_id == room.id,
                RoomMember.user_id == current_user.id,
            )
        )
    )

    if result.rowcount == 0:
        raise ValueError(f"You are not a member of {room_name}")

    # Create system message
    system_message = Message(
        content=f"{current_user.shown_name} left the room",
        sender_id=current_user.id,
        room=room_name,
        message_type="system.member_left",
    )
    room.encrypted_keys = None
    session.add(system_message)
    await session.commit()
    participant = active_calls.get(room_name, {}).get(current_user.id)
    if participant:
        await sio.emit("call_revoked", to=participant["sid"])
        await leave_call.__wrapped__(participant["sid"], {"roomName": room_name})
    await session.refresh(room, ["members"])
    await session.refresh(system_message)
    await session.refresh(system_message, ["sender"])

    # Update room's last message
    room.last_message_id = system_message.id
    await session.commit()

    logger.info(f"👋 {current_user.username} left {room_name}")

    # Emit key rotation event (security)
    await emit_room(room_name,
        "room_key_rotation_needed",
        {
            "room_name": room_name,
            "removed_member_id": current_user.id,
            "removed_member_username": current_user.username,
        },
    )

    # Broadcast system message
    await emit_room(room_name,
        "new_message",
        {
            "id": system_message.id,
            "username": current_user.username,
            "sender_username": current_user.username,
            "content": system_message.content,
            "timestamp": system_message.timestamp.isoformat(),
            "sender_id": current_user.id,
            "room": {
                "name": room.name,
                "display_name": room.display_name or room.name,
                "room_type": room.room_type,
                "avatar_url": room.avatar_url,
                "member_user_ids": [member.user_id for member in room.members],
            },
            "message_type": "system.member_left",
            "is_edited": False,
            "edited_at": None,
        },
    )

    # Notify room membership changed
    await emit_room(room_name,
        "room_membership_changed",
        {
            "action": "left",
            "room_name": room_name,
            "username": current_user.username,
        },
    )

    return {"message": f"You left {room_name}"}


@api.delete("/rooms/{room_name}")
@limiter.limit(RATE_LIMITS["delete_room"])
@handle_errors
async def delete_room(
    request: Request,
    room_name: str,
    current_user: User = Depends(get_current_user),
    session: AsyncSession = Depends(get_session),
):
    """Delete a room (owner only) - removes all members and messages"""
    # Get room
    room_result = await session.execute(select(Room).where(Room.name == room_name).with_for_update())
    room = room_result.scalar_one_or_none()

    if not room:
        raise FileNotFoundError(f"Room '{room_name}' not found")

    # Check if DM room
    if room.room_type == "dm":
        raise ValueError("Cannot delete DM rooms")

    # Check if user is the owner
    if room.created_by != current_user.id:
        raise PermissionError("Only the room owner can delete this room")

    # Get all members before deletion to notify them
    members_result = await session.execute(
        select(RoomMember).where(RoomMember.room_id == room.id)
    )
    members = members_result.scalars().all()

    # First, set last_message_id to NULL in the room to break the FK constraint
    room.last_message_id = None
    await session.flush()

    # Set last_read_message_id to NULL for all room members
    await session.execute(
        update(RoomMember)
        .where(RoomMember.room_id == room.id)
        .values(last_read_message_id=None)
    )
    await session.flush()

    # Delete all message reactions for messages in this room
    await session.execute(
        delete(MessageReaction).where(
            MessageReaction.message_id.in_(
                select(Message.id).where(Message.room == room_name)
            )
        )
    )

    # Delete all message receipts for messages in this room
    await session.execute(
        delete(MessageReceipt).where(
            MessageReceipt.message_id.in_(
                select(Message.id).where(Message.room == room_name)
            )
        )
    )

    # Delete all messages in the room
    await session.execute(delete(Message).where(Message.room == room_name))

    # Delete all room members
    await session.execute(delete(RoomMember).where(RoomMember.room_id == room.id))

    obsolete = list(await session.scalars(select(Attachment.url).where(Attachment.room_id == room.id)))
    # Delete the room
    await session.execute(delete(Room).where(Room.id == room.id))

    await session.commit()
    remove_attachment_files(obsolete)

    logger.info(f"🗑️  {current_user.username} deleted room {room_name}")

    await sio.emit("call_revoked", room=f"call_{room_name}")
    active_calls.pop(room_name, None)
    call_started.pop(room_name, None)
    await sio.close_room(f"call_{room_name}")
    # Notify all members that room was deleted
    await emit_users({m.user_id for m in members},
        "room_deleted",
        {
            "room_name": room_name,
            "deleted_by": current_user.username,
        },
    )

    return {"message": f"Room '{room_name}' has been deleted successfully"}


@api.get("/rooms/{room_name}/members")
@handle_errors
async def get_room_members(
    room_name: str,
    current_user: User = Depends(get_current_user),
    session: AsyncSession = Depends(get_session),
):
    await require_member(session, room_name, current_user.id)
    """Get all members of a room"""

    # Get room
    room_result = await session.execute(select(Room).where(Room.name == room_name))
    room = room_result.scalar_one_or_none()

    if not room:
        raise FileNotFoundError(f"Room '{room_name}' not found")

    # Get members with joined_at timestamp
    members_result = await session.execute(
        select(User, RoomMember.joined_at)
        .join(RoomMember, RoomMember.user_id == User.id)
        .where(RoomMember.room_id == room.id)
    )
    members_with_data = members_result.all()

    # Get message counts grouped by message_type for all members in this room
    message_counts_result = await session.execute(
        select(
            Message.sender_id,
            Message.message_type,
            func.count(Message.id).label("count"),
        )
        .where(Message.room == room_name)
        .group_by(Message.sender_id, Message.message_type)
    )
    message_counts_raw = message_counts_result.all()

    # Organize message counts by user_id
    message_counts_by_user = {}
    for sender_id, msg_type, count in message_counts_raw:
        if sender_id not in message_counts_by_user:
            message_counts_by_user[sender_id] = {}
        message_counts_by_user[sender_id][msg_type] = count

    online_user_ids = set(u["user_id"] for u in active_users.values())
    sees = await presence_rules(session)
    return {
        "members": [
            {
                "id": member.User.id,
                "username": member.User.username,
                "public_key": member.User.public_key,
                "avatar_url": member.User.avatar_url,
                "is_online": member.User.id in online_user_ids and sees(current_user.id, member.User),
                "is_owner": member.User.id == room.created_by,
                "message_counts": message_counts_by_user.get(member.User.id, {}),
                "joined_at": (
                    member.joined_at.isoformat() if member.joined_at else None
                ),
            }
            for member in members_with_data
        ],
        "is_owner": current_user.id == room.created_by,
    }


@api.post("/rooms/{room_name}/avatar")
@handle_errors
async def upload_room_avatar(
    room_name: str,
    file: UploadFile = File(...),
    current_user: User = Depends(get_current_user),
    session: AsyncSession = Depends(get_session),
):
    """Upload room avatar (any member can change it)"""

    # Get room
    room_result = await session.execute(
        select(Room).options(selectinload(Room.members)).where(Room.name == room_name)
    )
    room = room_result.scalar_one_or_none()

    if not room:
        raise FileNotFoundError(f"Room '{room_name}' not found")

    # Check if DM (DMs can't have custom avatars)
    if room.room_type == "dm":
        raise ValueError("DMs can't have custom avatars")

    # Check if user is a member
    member_result = await session.execute(
        select(RoomMember).where(
            and_(RoomMember.room_id == room.id, RoomMember.user_id == current_user.id)
        )
    )
    member = member_result.scalar_one_or_none()

    if not member:
        raise PermissionError(f"You are not a member of room '{room_name}'")

    # Validate file type
    if file.content_type not in ALLOWED_IMAGE_TYPES:
        raise ValueError(f"Invalid file type: {file.content_type}")

    # Read file
    content = await bounded_read(file, 2 * 1024 * 1024)
    file_size = len(content)

    # Validate size (2MB for avatars)
    max_size = 2 * 1024 * 1024
    if file_size > max_size:
        raise ValueError("File is too large (max 2MB)")

    # Process image
    image = Image.open(io.BytesIO(content), formats=("JPEG", "PNG", "WEBP", "GIF"))
    if image.width * image.height > 16000000:
        raise HTTPException(413, "Avatar dimensions too large")

    # Crop to square
    width, height = image.size
    size = min(width, height)
    left = (width - size) // 2
    top = (height - size) // 2
    right = left + size
    bottom = top + size
    image = image.crop((left, top, right, bottom))

    # Resize to 200x200
    image = image.resize((200, 200), Image.Resampling.LANCZOS)

    # Convert RGBA to RGB if needed
    if image.mode in ("RGBA", "LA", "P"):
        background = Image.new("RGB", image.size, (255, 255, 255))
        if image.mode == "P":
            image = image.convert("RGBA")
        if image.mode in ("RGBA", "LA"):
            background.paste(image, mask=image.split()[-1])
        else:
            background.paste(image)
        image = background
    elif image.mode != "RGB":
        image = image.convert("RGB")

    # Save
    unique_filename = f"room_avatar_{room.id}_{uuid.uuid4().hex}.jpg"
    avatar_path = AVATARS_DIR / unique_filename

    image.save(avatar_path, "JPEG", quality=90)

    # Update room
    old_avatar = room.avatar_url
    room.avatar_url = f"/api/avatars/{unique_filename}"
    await session.commit()

    logger.info(f"🖼️ {current_user.username} updated avatar for room {room_name}")

    # Create system message
    system_message = Message(
        content=f"{current_user.shown_name} changed the room avatar",
        sender_id=current_user.id,
        room=room_name,
        message_type="system.avatar_changed",
    )
    session.add(system_message)
    await session.commit()
    await session.refresh(system_message)

    # Broadcast system message
    await emit_room(room_name,
        "new_message",
        {
            "id": system_message.id,
            "content": system_message.content,
            "sender_id": current_user.id,
            "sender_username": current_user.username,
            "timestamp": system_message.timestamp.isoformat(),
            "room": {
                "name": room.name,
                "display_name": room.display_name or room.name,
                "room_type": room.room_type,
                "avatar_url": room.avatar_url,
                "member_user_ids": [member.user_id for member in room.members],
            },
            "message_type": "system.avatar_changed",
            "is_edited": False,
            "status": "sent",
        },
    )

    # Broadcast avatar update
    await emit_room(room_name,
        "room_avatar_updated",
        {
            "room_name": room_name,
            "avatar_url": room.avatar_url,
            "updated_by": current_user.username,
        },
    )

    # Delete old avatar file if exists
    if old_avatar and old_avatar.startswith("/api/avatars/"):
        old_file = AVATARS_DIR / old_avatar.split("/")[-1]
        if old_file.exists():
            old_file.unlink()

    return {"avatar_url": room.avatar_url, "message": "Avatar updated successfully"}


@api.post("/rooms/dm")
@handle_errors
async def create_dm(
    dm_data: DMCreate,
    current_user: User = Depends(get_current_user),
    session: AsyncSession = Depends(get_session),
):
    """Create or get existing DM room with another user"""
    if dm_data.target_user_id == current_user.id:
        raise ValueError("You can't create a DM with yourself")

    # Check if target user exists
    target_result = await session.execute(
        select(User).where(User.id == dm_data.target_user_id)
    )
    target_user = target_result.scalar_one_or_none()
    if not target_user:
        raise FileNotFoundError(f"User with ID {dm_data.target_user_id} not found")

    if current_user.id == target_user.id:
        raise ValueError("Select another user")
    # Check if DM already exists
    existing_dm_query = (
        select(Room)
        .where(
            and_(
                Room.room_type == "dm",
                Room.id.in_(
                    select(RoomMember.room_id).where(
                        RoomMember.user_id == current_user.id
                    )
                ),
                Room.id.in_(
                    select(RoomMember.room_id).where(
                        RoomMember.user_id == dm_data.target_user_id
                    )
                ),
            )
        )
        .options(selectinload(Room.members))
    )

    result = await session.execute(existing_dm_query)
    existing_room = result.scalar_one_or_none()

    if existing_room:
        return {
            "id": existing_room.id,
            "name": existing_room.name,
            "display_name": target_user.username,
            "room_type": "dm",
        }

    if current_user.ban == "soft":
        raise HTTPException(403, SOFT_BANNED)

    # Create new DM room
    dm_name = f"dm_{min(current_user.id, target_user.id)}_{max(current_user.id, target_user.id)}"
    new_room = Room(
        name=dm_name,
        display_name=target_user.username,
        room_type="dm",
        created_by=current_user.id,
    )
    session.add(new_room)
    await session.flush()

    # Add current user as member
    session.add(RoomMember(room_id=new_room.id, user_id=current_user.id))

    # Not announced: the other person sees the chat once it has a message
    other_member = RoomMember(room_id=new_room.id, user_id=target_user.id)
    session.add(other_member)
    await session.commit()

    logger.info(
        f"💬 DM created between {current_user.username} and {target_user.username}"
    )

    return {
        "id": new_room.id,
        "name": new_room.name,
        "display_name": target_user.username,
        "room_type": "dm",
    }


@api.post("/rooms/{room_name}/toggle-mute")
@handle_errors
async def toggle_room_mute(
    room_name: str,
    current_user: User = Depends(get_current_user),
    session: AsyncSession = Depends(get_session),
):
    """Toggle notification mute for a room"""

    # Get room
    room_result = await session.execute(select(Room).where(Room.name == room_name))
    room = room_result.scalar_one_or_none()

    if not room:
        raise FileNotFoundError(f"Room with name {room_name} not found")

    # Get room member
    member_result = await session.execute(
        select(RoomMember).where(
            and_(RoomMember.room_id == room.id, RoomMember.user_id == current_user.id)
        )
    )
    member = member_result.scalar_one_or_none()

    if not member:
        raise FileNotFoundError(
            f"Member {current_user.username} not found in room {room_name}"
        )

    # Toggle mute
    member.notifications_muted = not member.notifications_muted
    await session.commit()

    logger.info(
        f"🔕 {current_user.username} {'muted' if member.notifications_muted else 'unmuted'} {room_name}"
    )

    return {"room": room_name, "muted": member.notifications_muted}


@api.put("/rooms/{room_name}/background")
@handle_errors
async def set_room_background(
    room_name: str,
    data: RoomBackground,
    current_user: User = Depends(get_current_user),
    session: AsyncSession = Depends(get_session),
):
    """Set the chat background of a room, for the current user only"""
    member = await session.scalar(
        select(RoomMember)
        .join(Room, Room.id == RoomMember.room_id)
        .where(Room.name == room_name, RoomMember.user_id == current_user.id)
    )
    if not member:
        raise FileNotFoundError(f"Room {room_name} not found")
    member.background = data.background
    await session.commit()
    return {"background": member.background}


@api.put("/rooms/{room_name}/display-name")
@handle_errors
async def update_room_display_name(
    room_name: str,
    data: UpdateRoomDisplayName,
    current_user: User = Depends(get_current_user),
    session: AsyncSession = Depends(get_session),
):
    """Update room display name (any member can change it)"""

    # Get room
    room_result = await session.execute(
        select(Room).options(selectinload(Room.members)).where(Room.name == room_name)
    )
    room = room_result.scalar_one_or_none()

    if not room:
        raise FileNotFoundError(f"Room with name {room_name} not found")

    # Check if DM (DMs can't have custom display names)
    if room.room_type == "dm":
        raise ValueError("DMs can't have custom display names")

    # Check if user is a member
    member_result = await session.execute(
        select(RoomMember).where(
            and_(RoomMember.room_id == room.id, RoomMember.user_id == current_user.id)
        )
    )
    member = member_result.scalar_one_or_none()

    if not member:
        raise PermissionError(
            f"User {current_user.username} is not a member of room {room_name}"
        )

    # Validate display name
    new_name = data.display_name.strip()
    if not new_name:
        raise ValueError("Display name cannot be empty")

    if len(new_name) > 100:
        raise ValueError("Display name cannot be longer than 100 characters")

    old_name = room.display_name or room.name

    # Update room
    room.display_name = new_name
    await session.commit()

    logger.info(
        f"✏️ {current_user.username} changed display name for room {room_name}: '{old_name}' → '{new_name}'"
    )

    # Create system message
    system_message = Message(
        content=f"{current_user.shown_name} changed the room name to '{new_name}'",
        sender_id=current_user.id,
        room=room_name,
        message_type="system.name_changed",
    )
    session.add(system_message)
    await session.commit()
    await session.refresh(system_message)

    # Broadcast system message
    await emit_room(room_name,
        "new_message",
        {
            "id": system_message.id,
            "content": system_message.content,
            "sender_id": current_user.id,
            "sender_username": current_user.username,
            "timestamp": system_message.timestamp.isoformat(),
            "room": {
                "name": room.name,
                "display_name": room.display_name or room.name,
                "room_type": room.room_type,
                "avatar_url": room.avatar_url,
                "member_user_ids": [member.user_id for member in room.members],
            },
            "message_type": "system.name_changed",
            "is_edited": False,
            "status": "sent",
        },
    )

    # Broadcast display name update
    await emit_room(room_name,
        "room_display_name_updated",
        {
            "room_name": room_name,
            "display_name": new_name,
            "updated_by": current_user.username,
        },
    )

    return {
        "display_name": new_name,
        "message": "Display name updated successfully",
    }


@api.get("/stats/activity")
@handle_errors
async def get_activity_stats(
    current_user: User = Depends(get_current_user),
    session: AsyncSession = Depends(get_session),
):
    """Get user activity statistics"""

    logger.info(f"📊 Getting stats for user: {current_user.username}")
    # Counting everyone would show that someone hidden is online
    online_users = sum(person["is_online"] for person in await get_all_users_status(current_user, session))

    # Get all rooms user is member of
    user_rooms_result = await session.execute(
        select(Room.id, Room.name)
        .join(RoomMember, RoomMember.room_id == Room.id)
        .where(RoomMember.user_id == current_user.id)
    )
    user_rooms = user_rooms_result.all()
    room_ids = [room.id for room in user_rooms]

    if not room_ids:
        # User has no rooms
        return {
            "unread_messages": 0,
            "unread_mentions": 0,
            "missed_calls": 0,
            "active_rooms": 0,
            "messages_sent_today": 0,
            "online_users": online_users,
            "total_call_time": 0,
        }

    # Get unread message count
    unread_messages = 0
    for room in user_rooms:
        # Get last read message ID for this room
        member_result = await session.execute(
            select(RoomMember.last_read_message_id).where(
                and_(
                    RoomMember.room_id == room.id,
                    RoomMember.user_id == current_user.id,
                )
            )
        )
        last_read_id = member_result.scalar()

        # Count unread messages
        if last_read_id is None:
            # Never read any messages in this room
            count_result = await session.execute(
                select(func.count(Message.id)).where(
                    and_(
                        Message.room == room.name,
                        Message.sender_id != current_user.id,
                    )
                )
            )
        else:
            # Count messages after last read
            count_result = await session.execute(
                select(func.count(Message.id)).where(
                    and_(
                        Message.room == room.name,
                        Message.id > last_read_id,
                        Message.sender_id != current_user.id,
                    )
                )
            )

        unread_messages += count_result.scalar() or 0

    # Get unread mentions (across all messages, not just unread)
    # This counts mentions in messages user hasn't seen yet
    unread_mentions_result = await session.execute(
        select(func.count(Message.id)).where(
            and_(
                Message.room.in_([room.name for room in user_rooms]),
                Message.mentioned_user_ids.contains(str(current_user.id)),
                Message.sender_id != current_user.id,
            )
        )
    )
    total_mentions = unread_mentions_result.scalar() or 0

    # Better: only count unread mentions
    # For simplicity, using total mentions for now
    unread_mentions = total_mentions

    # Get missed calls (calls TO this user that weren't answered)
    missed_calls_result = await session.execute(
        select(func.count(Message.id)).where(
            and_(
                Message.message_type == "system.missed_call",
                # The message content says "Missed call from X"
                # We want calls TO current user, so content should NOT contain current user's name as sender
                Message.content.contains("Missed call"),
                Message.room.in_([room.name for room in user_rooms]),
            )
        )
    )
    missed_calls = missed_calls_result.scalar() or 0

    # Get active rooms (rooms with messages in last 24h)
    yesterday = datetime.utcnow() - timedelta(days=1)

    active_rooms_result = await session.execute(
        select(func.count(func.distinct(Message.room))).where(
            and_(
                Message.room.in_([room.name for room in user_rooms]),
                Message.timestamp >= yesterday,
            )
        )
    )
    active_rooms = active_rooms_result.scalar() or 0

    # Get messages sent today
    today_start = datetime.utcnow().replace(hour=0, minute=0, second=0, microsecond=0)

    messages_sent_result = await session.execute(
        select(func.count(Message.id)).where(
            and_(
                Message.sender_id == current_user.id,
                Message.timestamp >= today_start,
            )
        )
    )
    messages_sent_today = messages_sent_result.scalar() or 0

    stats = {
        "unread_messages": unread_messages,
        "unread_mentions": unread_mentions,
        "missed_calls": missed_calls,
        "active_rooms": active_rooms,
        "messages_sent_today": messages_sent_today,
        "online_users": online_users,
        "total_call_time": 0,  # TODO: Implement call time tracking
    }

    logger.info(f"✅ Stats computed: {stats}")
    return stats


# Add new endpoint for voice memo upload
@api.post("/upload-voice-memo")
@limiter.limit(RATE_LIMITS["media_upload"])
@handle_errors
async def upload_voice_memo(
    request: Request,
    room: str,
    file: UploadFile = File(...),
    current_user: User = Depends(get_current_user),
    session: AsyncSession = Depends(get_session),
):
    room_id = await require_member(session, room, current_user.id)
    """Upload a voice memo"""

    # Generate unique filename
    encrypted_filename = f"{uuid.uuid4().hex}.webm.enc"

    content = await bounded_read(file, MAX_FILE_SIZE_BYTES)

    await store_upload(session, current_user.id, room_id, {
        f"/api/voice-memos/{encrypted_filename}": content
    })
    return {
        "filename": encrypted_filename,
        "url": f"/api/voice-memos/{encrypted_filename}",
        "size": len(content),
    }


# Add endpoint to serve voice memos
@api.get("/voice-memos/{filename}")
@handle_errors
async def get_voice_memo(filename: str, current_user: User = Depends(get_current_user),
                    session: AsyncSession = Depends(get_session)):
    return await download(session, current_user, VOICE_MEMOS_DIR, "/api/voice-memos/", filename)


@api.get("/all-users-status")
@handle_errors
async def get_all_users_status(
    current_user: User = Depends(get_current_user),
    session: AsyncSession = Depends(get_session),
):
    """Get all users with their online status"""

    users = (await session.scalars(select(User).order_by(User.id))).all()
    return people_for(current_user.id, users, await presence_rules(session))


@api.get("/messages")
@limiter.limit(RATE_LIMITS["read_messages"])
@handle_errors
async def get_messages(
    request: Request,
    room: str = "general",
    limit: int = 25,
    before: int = None,
    starred: bool = False,
    current_user: User = Depends(get_current_user),
    session: AsyncSession = Depends(get_session),
):

    await require_member(session, room, current_user.id)
    limit = max(1, min(limit, 100))
    room_result = await session.execute(select(Room).where(Room.name == room))
    _room = room_result.scalar_one_or_none()
    if not _room:
        raise FileNotFoundError(f"Room '{room}' not found")

    query = (
        select(Message)
        .options(
            selectinload(Message.sender),
            selectinload(Message.reply_to).selectinload(Message.sender),
            selectinload(Message.receipts),
            selectinload(Message.reactions),
        )
        .where(Message.room == room)
        .order_by(Message.timestamp.desc())
        .limit(limit)
    )

    if before:
        query = query.where(Message.id < before)
    if starred:
        query = query.join(MessageStar, and_(
            MessageStar.message_id == Message.id, MessageStar.user_id == current_user.id
        ))

    result = await session.execute(query)
    messages = result.scalars().all()
    stars = await starred_ids(session, current_user.id, messages)

    last_read_result = await session.execute(
        select(RoomMember.last_read_message_id)
        .join(Room)
        .where(
            and_(
                Room.name == room,
                RoomMember.user_id == current_user.id,
                RoomMember.room_id == Room.id,
            )
        )
    )
    last_read_message_id = last_read_result.scalar_one_or_none()

    return {
        "messages": [
            {
                "id": msg.id,
                "content": msg.content,  # return encrypted (client decrypts)
                "sender_id": msg.sender_id,
                "sender_username": msg.sender.username,
                "sender_avatar_url": msg.sender.avatar_url,
                "timestamp": msg.timestamp.isoformat(),
                "room": {
                    "name": _room.name,
                    "display_name": _room.display_name or _room.name,
                    "room_type": _room.room_type,
                    "avatar_url": _room.avatar_url,
                },
                "message_type": msg.message_type,
                "encryption_version": msg.encryption_version,
                "voice_memo_url": msg.voice_memo_url,
                "voice_memo_duration": msg.voice_memo_duration,
                "media_url": msg.media_url,
                "media_thumbnail_url": msg.media_thumbnail_url,
                "media_width": msg.media_width,
                "media_height": msg.media_height,
                "media_pages": msg.media_pages,
                "media_compressed": msg.media_compressed,
                "media_size": msg.media_size,
                "media_filename": msg.media_filename,
                "encrypted_filename": msg.encrypted_filename,
                "album_id": msg.album_id,
                "mentioned_user_ids": (
                    list(
                        map(
                            int,
                            (
                                msg.mentioned_user_ids.split(",")
                                if msg.mentioned_user_ids
                                else []
                            ),
                        )
                    )
                ),
                "is_edited": msg.is_edited,
                "edited_at": msg.edited_at.isoformat() if msg.edited_at else None,
                "reply_to_message_id": msg.reply_to_message_id,
                "reply_to": (
                    {
                        "id": msg.reply_to.id,
                        "content": msg.reply_to.content,
                        "room": {
                            "name": _room.name,
                            "display_name": _room.display_name or _room.name,
                            "room_type": _room.room_type,
                            "avatar_url": _room.avatar_url,
                        },
                        "sender_id": msg.reply_to.sender_id,
                        "sender_username": msg.reply_to.sender.username,
                        "sender_avatar_url": msg.reply_to.sender.avatar_url,
                        "message_type": msg.reply_to.message_type,
                        "voice_memo_url": msg.reply_to.voice_memo_url,
                        "voice_memo_duration": msg.reply_to.voice_memo_duration,
                        "media_url": msg.reply_to.media_url,
                        "media_thumbnail_url": msg.reply_to.media_thumbnail_url,
                        "media_width": msg.reply_to.media_width,
                        "media_height": msg.reply_to.media_height,
                        "media_size": msg.reply_to.media_size,
                        "media_filename": msg.reply_to.media_filename,
                        "encrypted_filename": msg.reply_to.encrypted_filename,
                    }
                    if msg.reply_to and msg.reply_to.room == msg.room
                    else None
                ),
                "thread_id": msg.thread_id,
                "is_thread_parent": msg.is_thread_parent,
                "thread_reply_count": msg.thread_reply_count,
                "thread_last_reply_at": (
                    msg.thread_last_reply_at.isoformat()
                    if msg.thread_last_reply_at
                    else None
                ),
                "status": get_message_status(msg, current_user.id),
                "read_by": len([r for r in msg.receipts if r.status == "read"]),
                "delivered_to": len(
                    [r for r in msg.receipts if r.status == "delivered"]
                ),
                "reactions": group_message_reactions(msg.reactions or []),
                "is_starred": msg.id in stars,
                "poll_data": msg.poll_data if msg.message_type == "poll" else None,
            }
            for msg in reversed(messages)
        ],
        "last_read_message_id": last_read_message_id,
        "has_more": len(messages) == limit,
    }


@api.post("/messages/{room_name}/mark_read")
@handle_errors
async def mark_room_as_read(
    room_name: str,
    current_user: User = Depends(get_current_user),
    session: AsyncSession = Depends(get_session),
):
    await require_member(session, room_name, current_user.id)
    """Mark all messages in a room as read"""
    # Get the room
    room_result = await session.execute(select(Room).where(Room.name == room_name))
    room = room_result.scalar_one_or_none()
    if not room:
        raise FileNotFoundError(f"Room '{room_name}' not found")

    # Get latest message in room
    msg_result = await session.execute(
        select(Message)
        .where(Message.room == room_name)
        .order_by(Message.timestamp.desc())
        .limit(1)
    )
    latest_message = msg_result.scalar_one_or_none()

    if latest_message:
        # Update room member's last_read_message_id
        member_result = await session.execute(
            select(RoomMember).where(
                and_(
                    RoomMember.room_id == room.id, RoomMember.user_id == current_user.id
                )
            )
        )
        member = member_result.scalar_one_or_none()
        if member:
            member.last_read_message_id = latest_message.id
            await session.commit()

    return {"status": "success"}


@api.post("/messages/mark-read")
@handle_errors
async def mark_messages_as_read(
    data: MarkAsRead,
    current_user: User = Depends(get_current_user),
    session: AsyncSession = Depends(get_session),
):
    """Mark messages as read"""

    ids = set(data.message_ids)
    if not ids or len(data.message_ids) > 500:
        raise ValueError("Expected 1 to 500 messages")
    rooms = list(await session.scalars(select(Message.room).where(Message.id.in_(ids))))
    if len(rooms) != len(ids) or len(set(rooms)) != 1:
        raise HTTPException(403, "Invalid room messages")
    room_name = rooms[0]
    room_id = await require_member(session, room_name, current_user.id)
    data.message_ids = list(ids)
    # Build values for upsert
    now = datetime.now(timezone.utc)
    values = [
        {
            "message_id": message_id,
            "user_id": current_user.id,
            "status": "read",
            "timestamp": now,
        }
        for message_id in data.message_ids
    ]

    # Perform bulk upsert (insert or update)
    stmt = insert(MessageReceipt).values(values)
    stmt = stmt.on_conflict_do_update(
        index_elements=["message_id", "user_id"],
        set_={
            "status": "read",
            "timestamp": stmt.excluded.timestamp,
        },
        where=(MessageReceipt.status != "read"),  # Only update if not already read
    )

    await session.execute(stmt)
    # The unread count in the room list starts after this message
    await session.execute(
        update(RoomMember)
        .where(
            RoomMember.room_id == room_id,
            RoomMember.user_id == current_user.id,
            func.coalesce(RoomMember.last_read_message_id, 0) < max(ids),
        )
        .values(last_read_message_id=max(ids))
    )
    await session.commit()

    # Deliver read receipts within the authorized room only.
    await emit_room(room_name,
        "messages_read",
        {
            "message_ids": data.message_ids,
            "user_id": current_user.id,
            "username": current_user.username,
            "timestamp": now.isoformat(),
        },
    )

    logger.info(
        f"📖 {current_user.username} marked {len(data.message_ids)} messages as read"
    )

    return {"message": "Messages marked as read"}


@api.get("/messages/{message_id}/receipts")
@handle_errors
async def get_message_receipts(
    message_id: int,
    current_user: User = Depends(get_current_user),
    session: AsyncSession = Depends(get_session),
):
    """Get read receipts for a message"""

    # Get message
    msg_result = await session.execute(select(Message).where(Message.id == message_id))
    msg = msg_result.scalar_one_or_none()

    if not msg:
        raise FileNotFoundError(f"Message '{message_id}' not found")
    await require_member(session, msg.room, current_user.id)

    # Get receipts
    receipts_result = await session.execute(
        select(MessageReceipt, User)
        .join(User, User.id == MessageReceipt.user_id)
        .where(MessageReceipt.message_id == message_id)
        .order_by(MessageReceipt.timestamp.desc())
    )
    receipts = receipts_result.all()

    return {
        "message_id": message_id,
        "receipts": [
            {
                "user_id": receipt.user_id,
                "username": user.username,
                "avatar_url": user.avatar_url,
                "status": receipt.status,
                "timestamp": receipt.timestamp.isoformat(),
            }
            for receipt, user in receipts
        ],
    }


# ==================== MESSAGE REACTIONS ====================

ALLOWED_REACTIONS = ["thumbs_up", "love", "laugh", "wow", "cry", "thumbs_down", "curious"]


@api.post("/messages/{message_id}/reactions/{reaction_type}")
@handle_errors
async def add_reaction(
    message_id: int,
    reaction_type: str,
    current_user: User = Depends(get_current_user),
    session: AsyncSession = Depends(get_session),
):
    """Add a reaction to a message"""

    # Validate reaction type
    if reaction_type not in ALLOWED_REACTIONS:
        raise ValueError(f"Invalid reaction type: {reaction_type}")

    # Check if message exists
    msg_result = await session.execute(select(Message).where(Message.id == message_id))
    msg = msg_result.scalar_one_or_none()

    if not msg:
        raise FileNotFoundError(f"Message '{message_id}' not found")
    await require_member(session, msg.room, current_user.id)

    # Check if user already reacted with this type
    existing_reaction = await session.execute(
        select(MessageReaction).where(
            and_(
                MessageReaction.message_id == message_id,
                MessageReaction.user_id == current_user.id,
                MessageReaction.reaction_type == reaction_type,
            )
        )
    )

    if existing_reaction.scalar_one_or_none():
        # Already reacted - remove the reaction (toggle behavior)
        await session.execute(
            delete(MessageReaction).where(
                and_(
                    MessageReaction.message_id == message_id,
                    MessageReaction.user_id == current_user.id,
                    MessageReaction.reaction_type == reaction_type,
                )
            )
        )
        await session.commit()

        logger.info(
            f"➖ {current_user.username} removed {reaction_type} from message {message_id}"
        )

        # Emit reaction removed event
        await emit_room(msg.room,
            "reaction_removed",
            {
                "message_id": message_id,
                "user_id": current_user.id,
                "username": current_user.username,
                "reaction_type": reaction_type,
                "room": msg.room,
            },
        )

        return {"action": "removed", "reaction_type": reaction_type}

    # Add new reaction
    new_reaction = MessageReaction(
        message_id=message_id,
        user_id=current_user.id,
        reaction_type=reaction_type,
    )
    session.add(new_reaction)
    await session.commit()

    logger.info(
        f"➕ {current_user.username} reacted {reaction_type} to message {message_id}"
    )

    # Emit reaction added event
    await emit_room(msg.room,
        "reaction_added",
        {
            "message_id": message_id,
            "user_id": current_user.id,
            "username": current_user.username,
            "reaction_type": reaction_type,
            "room": msg.room,
        },
    )

    return {"action": "added", "reaction_type": reaction_type}


@api.put("/messages/{message_id}/star")
@api.delete("/messages/{message_id}/star")
@handle_errors
async def star_message(
    request: Request,
    message_id: int,
    current_user: User = Depends(get_current_user),
    session: AsyncSession = Depends(get_session),
):
    """Save a message for later, or stop saving it"""
    # Locked, so that a message being deleted cannot be starred
    msg = await session.get(Message, message_id, with_for_update={"read": True})
    if not msg:
        raise FileNotFoundError(f"Message '{message_id}' not found")
    await require_member(session, msg.room, current_user.id)

    starred = request.method == "PUT"
    if starred:
        if msg.message_type == "deleted" or msg.message_type.startswith("system"):
            raise ValueError("This message cannot be starred")
        await session.execute(insert(MessageStar).values(
            message_id=message_id, user_id=current_user.id
        ).on_conflict_do_nothing())
    else:
        await session.execute(delete(MessageStar).where(
            MessageStar.message_id == message_id, MessageStar.user_id == current_user.id
        ))
    await session.commit()

    # Stars are private: only this person's own devices hear about them
    await emit_users({current_user.id}, "message_starred",
                     {"message_id": message_id, "room": msg.room, "starred": starred})
    return {"starred": starred}


@api.get("/messages/{message_id}/reactions")
@handle_errors
async def get_reactions(
    message_id: int,
    current_user: User = Depends(get_current_user),
    session: AsyncSession = Depends(get_session),
):
    """Get all reactions for a message"""

    # Check if message exists
    msg_result = await session.execute(select(Message).where(Message.id == message_id))
    msg = msg_result.scalar_one_or_none()

    if not msg:
        raise FileNotFoundError(f"Message '{message_id}' not found")
    await require_member(session, msg.room, current_user.id)

    # Get all reactions with user info
    reactions_result = await session.execute(
        select(MessageReaction, User)
        .join(User, User.id == MessageReaction.user_id)
        .where(MessageReaction.message_id == message_id)
        .order_by(MessageReaction.created_at.asc())
    )
    reactions = reactions_result.all()

    # Group reactions by type
    reactions_by_type = {}
    for reaction, user in reactions:
        if reaction.reaction_type not in reactions_by_type:
            reactions_by_type[reaction.reaction_type] = []

        reactions_by_type[reaction.reaction_type].append(
            {
                "user_id": user.id,
                "username": user.username,
                "avatar_url": user.avatar_url,
                "created_at": reaction.created_at.isoformat(),
            }
        )

    return {
        "message_id": message_id,
        "reactions": reactions_by_type,
    }


@api.put("/messages/{message_id}")
@handle_errors
async def edit_message(
    message_id: int,
    edit: MessageEdit,
    current_user: User = Depends(get_current_user),
    session: AsyncSession = Depends(get_session),
):
    """Edit a message (within 15 minutes of creation)"""

    # Get message
    result = await session.execute(select(Message).where(Message.id == message_id))
    message = result.scalar_one_or_none()

    if not message:
        raise FileNotFoundError(f"Message '{message_id}' not found")

    room_result = await session.execute(select(Room).where(Room.name == message.room).with_for_update(key_share=True))
    room = room_result.scalar_one_or_none()

    # Check ownership
    await require_member(session, message.room, current_user.id)
    if message.sender_id != current_user.id:
        raise PermissionError("Only the message sender can edit this message")

    if not room or key_version(room) != edit.key_version:
        raise HTTPException(409, "Room keys changed. Reopen the room before editing.")
    # Check if within edit window (15 minutes)
    now_utc = datetime.now(timezone.utc)

    # If message.timestamp is naive, make it UTC-aware
    if message.timestamp.tzinfo is None:
        message_time_utc = message.timestamp.replace(tzinfo=timezone.utc)
    else:
        message_time_utc = message.timestamp

    time_since_creation = now_utc - message_time_utc

    if time_since_creation > timedelta(minutes=15):
        minutes_ago = int(time_since_creation.total_seconds() / 60)
        raise ValueError(
            f"Can only edit messages within 15 minutes of creation (was {minutes_ago} minutes ago)"
        )

    # Can only edit text messages
    if message.message_type != "text":
        raise ValueError("Only text messages can be edited")

    # Update message
    message.content = edit.new_content
    message.edited_at = datetime.now(timezone.utc)
    message.is_edited = True

    await session.commit()
    await session.refresh(message)
    await session.refresh(message, ["sender"])

    logger.info(f"✏️  {current_user.username} edited message {message.id}")

    # Broadcast edit via Socket.IO
    await emit_room(message.room,
        "message_edited",
        {
            "id": message.id,
            "message_type": message.message_type,
            "room": {
                "name": room.name,
                "display_name": room.display_name or room.name,
                "room_type": room.room_type,
                "avatar_url": room.avatar_url,
            },
            "content": edit.new_content,
            "edited_at": message.edited_at.isoformat(),
            "is_edited": True,
        },
    )

    return {
        "id": message.id,
        "message_type": message.message_type,
        "content": edit.new_content,
        "edited_at": message.edited_at.isoformat(),
        "is_edited": True,
    }


@api.post("/upload-avatar")
@limiter.limit(RATE_LIMITS["avatar_upload"])
@handle_errors
async def upload_avatar(
    request: Request,
    file: UploadFile = File(...),
    current_user: User = Depends(get_current_user),
    session: AsyncSession = Depends(get_session),
):
    """Upload user avatar"""

    # Validate file type
    if not file.content_type.startswith("image/"):
        raise ValueError("Please select an image file")

    # Read and process image
    content = await bounded_read(file, 2 * 1024 * 1024)
    image = Image.open(io.BytesIO(content), formats=("JPEG", "PNG", "WEBP", "GIF"))
    if image.width * image.height > 16000000:
        raise HTTPException(413, "Avatar dimensions too large")

    # Resize to 200x200 (or whatever size you want)
    image = image.convert("RGB")
    image.thumbnail((200, 200), Image.Resampling.LANCZOS)

    # Save with unique filename
    filename = f"{current_user.id}_{uuid.uuid4().hex[:8]}.jpg"
    file_path = AVATARS_DIR / filename

    # Save processed image
    image.save(file_path, "JPEG", quality=85)

    # Delete old avatar if exists
    if current_user.avatar_url:
        old_filename = current_user.avatar_url.split("/")[-1]
        old_path = AVATARS_DIR / old_filename
        if old_path.exists():
            old_path.unlink()

    # Update user's avatar_url
    avatar_url = f"/api/avatars/{filename}"
    current_user.avatar_url = avatar_url
    await session.commit()

    logger.info(f"📸 Avatar uploaded: {current_user.username}")

    await sio.emit(
        "avatar_updated",
        {
            "user_id": current_user.id,
            "username": current_user.username,
            "avatar_url": avatar_url,
        },
    )

    return {"avatar_url": avatar_url, "message": "Avatar uploaded successfully"}


@api.post("/upload-media")
@limiter.limit(RATE_LIMITS["media_upload"])
@handle_errors
async def upload_media(
    request: Request,
    room: str,
    file: UploadFile = File(...),
    thumbnail: UploadFile = File(None),
    current_user: User = Depends(get_current_user),
    session: AsyncSession = Depends(get_session),
):
    room_id = await require_member(session, room, current_user.id)
    """Upload an image, video, or document file with optional thumbnail"""

    # Validate file type
    file_type = file.content_type

    is_image = file_type in ALLOWED_IMAGE_TYPES
    is_video = file_type in ALLOWED_VIDEO_TYPES
    is_document = file_type in ALLOWED_DOCUMENT_TYPES

    if not (is_image or is_video or is_document):
        raise ValueError(
            "Unsupported file type. Allowed types: images, videos, PDFs, Word documents, Excel files, text files, and ZIP/RAR archives"
        )

    # Read file - arrives ALREADY ENCRYPTED from client (E2EE)
    content = await bounded_read(file, MAX_FILE_SIZE_BYTES)
    file_size = len(content)

    # Generate unique filename
    file_extension = mimetypes.guess_extension(file_type) or ".bin"
    unique_filename = f"{uuid.uuid4().hex}{file_extension}"
    encrypted_filename = f"{unique_filename}.enc"
    files = {f"/api/media/{encrypted_filename}": content}
    thumbnail_url = None
    if thumbnail:
        thumbnail_url = f"/api/media/thumb_{encrypted_filename}"
        files[thumbnail_url] = await bounded_read(thumbnail, 2 * 1024 * 1024)
    await store_upload(session, current_user.id, room_id, files)

    # Determine media type
    if is_image:
        media_type = "image"
    elif is_video:
        media_type = "video"
    else:
        media_type = "document"

    return {
        "media_url": f"/api/media/{encrypted_filename}",
        "media_type": media_type,
        "thumbnail_url": thumbnail_url,
        "size": file_size,
        "filename": file.filename,
    }


@api.get("/media/{filename}")
@handle_errors
async def get_media(filename: str, current_user: User = Depends(get_current_user),
                    session: AsyncSession = Depends(get_session)):
    return await download(session, current_user, MEDIA_DIR, "/api/media/", filename)


@api.get("/avatars/{filename}")
@handle_errors
async def get_avatar(filename: str, current_user: User = Depends(get_current_user)):
    """Serve an avatar file"""
    if not filename.endswith(".jpg"):
        raise HTTPException(404, "Avatar not found")
    return FileResponse(safe_file(AVATARS_DIR, filename), media_type="image/jpeg")


FEEDBACK_PER_DAY = 10  # Of each kind


def feedback_picture(content):
    try:
        image = Image.open(io.BytesIO(content), formats=("JPEG", "PNG", "WEBP", "GIF"))
        if image.width * image.height > 16000000:
            raise ValueError("A picture is too large")
        image = ImageOps.exif_transpose(image).convert("RGB")  # Upright, without the location and camera
    except OSError:
        raise ValueError("Use JPEG, PNG, WebP or GIF pictures")
    image.thumbnail((1920, 1920), Image.Resampling.LANCZOS)
    result = io.BytesIO()
    image.save(result, "JPEG", quality=85)
    return result.getvalue()


@api.post("/feedback")
@limiter.limit(RATE_LIMITS["media_upload"])
@handle_errors
async def send_feedback(
    request: Request,
    kind: Literal["bug", "feature"] = Form(),
    text: str = Form(),
    images: List[UploadFile] = File([]),
    current_user: User = Depends(get_current_user),
    session: AsyncSession = Depends(get_session),
):
    text = text.strip()
    if not 0 < len(text) <= 5000:
        raise ValueError("Write up to 5000 characters")
    if len(images) > 3:
        raise ValueError("Attach up to 3 pictures")
    pictures = [await asyncio.to_thread(feedback_picture, await bounded_read(file, 5 * 1024 * 1024))
                for file in images]
    # One at a time per person, so the limit holds
    await session.refresh(current_user, with_for_update=True)
    sent = await session.scalar(select(func.count()).select_from(Feedback).where(
        Feedback.user_id == current_user.id, Feedback.kind == kind,
        Feedback.created_at > datetime.now(timezone.utc) - timedelta(days=1),
    ))
    if sent >= FEEDBACK_PER_DAY:
        name = "bug reports" if kind == "bug" else "suggestions"
        raise HTTPException(429, f"You can send {FEEDBACK_PER_DAY} {name} per day. Please try again later.")
    session.add(Feedback(user_id=current_user.id, kind=kind, text=text, images=pictures))
    await session.commit()
    return {"message": "Feedback sent"}


async def get_admin(current_user: User = Depends(get_current_user)):
    if not current_user.is_admin:
        raise HTTPException(403, "Only for the administrator")
    return current_user


@api.get("/feedback")
@handle_errors
async def read_feedback(admin: User = Depends(get_admin), session: AsyncSession = Depends(get_session)):
    """What is still to do comes first, then the latest. The pictures load one by one."""
    rows = await session.execute(
        select(Feedback.id, Feedback.kind, Feedback.text, Feedback.state, Feedback.created_at, User.username,
               func.cardinality(Feedback.images).label("images"))
        .join(User, User.id == Feedback.user_id).order_by(Feedback.state != "todo", Feedback.id.desc()).limit(100)
    )
    return [{**row, "created_at": row["created_at"].isoformat()} for row in rows.mappings()]


class FeedbackState(BaseModel):
    state: Literal["todo", "done", "discarded"]


@api.put("/feedback/{feedback_id}")
@handle_errors
async def mark_feedback(
    feedback_id: int, change: FeedbackState,
    admin: User = Depends(get_admin), session: AsyncSession = Depends(get_session),
):
    entry = await session.get(Feedback, feedback_id)
    if not entry:
        raise HTTPException(404, "Feedback not found")
    entry.state = change.state
    await session.commit()
    return {"state": entry.state}


@api.get("/feedback/{feedback_id}/images/{number}")
async def read_feedback_picture(
    feedback_id: int, number: int,
    admin: User = Depends(get_admin), session: AsyncSession = Depends(get_session),
):
    images = await session.scalar(select(Feedback.images).where(Feedback.id == feedback_id))
    if not images or not 0 <= number < len(images):
        raise HTTPException(404, "File not found")
    return Response(images[number], media_type="image/jpeg")


##########################################
############ USER MANAGEMENT #############
##########################################

# Hard to undo, or gives power over others
CONFIRMED_ACTIONS = {"reset_password", "reset_account", "make_admin", "remove_admin"}


@api.get("/admin/users")
@handle_errors
async def list_accounts(admin: User = Depends(get_admin), session: AsyncSession = Depends(get_session)):
    now = datetime.now(timezone.utc)
    devices = dict((await session.execute(
        select(LoginSession.user_id, func.count()).where(LoginSession.expires > now).group_by(LoginSession.user_id)
    )).all())
    users = await session.scalars(select(User).order_by(func.lower(User.username)))
    invited = await session.scalars(
        select(Invitation).where(Invitation.expires > now).order_by(Invitation.expires))
    return {
        "users": [{
            "id": user.id,
            "username": user.username,
            "display_name": user.shown_name,
            "email": user.email,
            "created_at": user.created_at.isoformat(),
            "last_login": user.last_login and user.last_login.isoformat(),
            "is_admin": bool(user.is_admin),
            "ban": user.ban,
            "totp_enabled": bool(user.totp_enabled),
            "has_key": bool(user.public_key),
            "devices": devices.get(user.id, 0),
            "reset_pending": bool(user.reset_token and user.reset_token_expires > now.replace(tzinfo=None)),
        } for user in users],
        "invitations": [{"id": entry.digest, "email": entry.email, "expires": entry.expires.isoformat()}
                        for entry in invited],
    }


def folder_size(folder):
    size = 0
    for file in folder.iterdir():
        try:
            size += file.stat().st_size
        except FileNotFoundError:
            pass  # Deleted in the meantime
    return size


@api.get("/admin/stats")
@handle_errors
async def get_app_stats(admin: User = Depends(get_admin), session: AsyncSession = Depends(get_session)):
    week_ago = datetime.now(timezone.utc) - timedelta(days=7)
    online = {identity["user_id"] for identity in active_users.values()}

    def count(*conditions):
        return func.count().filter(*conditions)

    users = (await session.execute(select(
        func.count().label("total"),
        count(or_(User.last_login > week_ago, User.id.in_(online))).label("active"),
        count(User.totp_enabled).label("with_2fa"),
    ).select_from(User))).one()
    rooms = dict((await session.execute(select(Room.room_type, func.count()).group_by(Room.room_type))).all())
    # Notices of the app and deleted messages do not count
    messages = (await session.execute(
        select(Message.message_type, func.count(), count(Message.timestamp > week_ago))
        .where(Message.message_type != "deleted", ~Message.message_type.startswith("system"))
        .group_by(Message.message_type)
    )).all()
    media, voice_memos, avatars, disk = await asyncio.gather(
        *(asyncio.to_thread(folder_size, folder) for folder in (MEDIA_DIR, VOICE_MEMOS_DIR, AVATARS_DIR)),
        asyncio.to_thread(shutil.disk_usage, MEDIA_DIR))
    return {
        "users": {"total": users.total, "online": len(online), "active": users.active, "with_2fa": users.with_2fa},
        "rooms": {"groups": rooms.get("group", 0), "direct": rooms.get("dm", 0)},
        "messages": {
            "total": sum(total for _, total, _ in messages),
            "week": sum(week for _, _, week in messages),
            "types": {kind: total for kind, total, _ in messages},
        },
        "storage": {
            "media": media, "voice_memos": voice_memos, "avatars": avatars,
            "database": await session.scalar(select(func.pg_database_size(func.current_database()))),
            "free": disk.free,
        },
    }


@api.post("/admin/invitations")
@limiter.limit(RATE_LIMITS["create_room"])
@handle_errors
async def invite(
    request: Request, data: Invite, admin: User = Depends(get_admin), session: AsyncSession = Depends(get_session),
):
    if os.getenv("ALLOW_REGISTRATION", "false").lower() != "true":
        raise ValueError("Registration is closed on this server. Set ALLOW_REGISTRATION=true first.")
    email = invitations.normalize(data.email)
    if await session.scalar(select(User.id).where(func.lower(User.email) == email)):
        raise ValueError("Someone already has an account with this email")
    code = await invitations.issue(session, email)
    logger.info(f"👤 {admin.username} created an invitation")
    return {"email": email, "code": code}


@api.delete("/admin/invitations/{digest}")
@handle_errors
async def cancel_invitation(
    digest: str, admin: User = Depends(get_admin), session: AsyncSession = Depends(get_session),
):
    await session.execute(delete(Invitation).where(Invitation.digest == digest))
    await session.commit()
    return {"message": "Invitation cancelled"}


async def set_soft_ban(user_id, banned):
    """Takes effect on connected devices, which also leave their calls"""
    for sid, identity in list(active_users.items()):
        if identity["user_id"] != user_id or identity["soft_ban"] == banned:
            continue
        identity["soft_ban"] = banned
        await sio.emit("soft_ban", banned, to=sid)
        if not banned:
            continue
        for caller, recipients in list(direct_calls.items()):
            if sid == caller or sid in recipients:
                await stop_direct_call(caller, None)
        for name, participants in list(active_calls.items()):
            if participants.get(user_id, {}).get("sid") == sid:
                await sio.emit("call_revoked", to=sid)
                await leave_call.__wrapped__(sid, {"roomName": name})


@api.post("/admin/users/{user_id}")
@limiter.limit(RATE_LIMITS["create_room"])
@handle_errors
async def manage_account(
    request: Request, user_id: int, data: AccountAction,
    admin: User = Depends(get_admin), session: AsyncSession = Depends(get_session),
):
    # Locked, so two administrators cannot remove each other at the same time
    admins = list(await session.scalars(select(User.id).where(User.is_admin).order_by(User.id).with_for_update()))
    if admin.id not in admins:
        raise HTTPException(403, "Only for the administrator")
    user = await session.get(User, user_id, with_for_update=True)
    if not user:
        raise HTTPException(404, "User not found")
    if user.id == admin.id:
        raise ValueError("You cannot do this to your own account")
    if user.is_admin and data.action != "remove_admin":
        raise ValueError("Remove their administrator rights first")
    if data.action in CONFIRMED_ACTIONS:
        await reauthenticate(session, admin, data)

    code = None
    if data.action in ("make_admin", "remove_admin"):
        if user.ban:
            raise ValueError("Lift the ban first")
        user.is_admin = data.action == "make_admin"
    elif data.action in ("soft_ban", "ban", "lift_ban"):
        user.ban = {"soft_ban": "soft", "ban": "full", "lift_ban": None}[data.action]
    elif data.action in ("reset_password", "reset_account"):
        if data.action == "reset_account":
            user.totp_enabled = False
            user.totp_secret = None
            # Their rooms get new keys once they set up encryption again
            user.public_key = user.encrypted_private_key = None
        elif user.public_key and not user.encrypted_private_key and not user.totp_enabled:
            raise ValueError("They have no authenticator or recovery phrase to confirm a new password with. "
                             "Reset the whole account instead.")
        code = secrets.token_urlsafe(24)
        user.hashed_password = get_password_hash(secrets.token_urlsafe(32))
        user.reset_token = invitations.digest(code)
        user.reset_token_expires = datetime.now(timezone.utc).replace(tzinfo=None) + timedelta(hours=24)
    if data.action in ("sign_out", "ban", "reset_password", "reset_account"):
        await sign_out_devices(session, user.id)
    else:
        await session.commit()
        await set_soft_ban(user.id, user.ban == "soft")
    logger.info(f"👤 {admin.username}: {data.action} for {user.username}")
    return {"code": code}


async def expire_socket(sid, expires):
    await asyncio.sleep(max(0, expires - time.time()))
    if sid in active_users:
        await sio.disconnect(sid)


@sio.event
async def connect(sid, environ, auth):
    if environ.get("HTTP_ORIGIN") not in ALLOWED_ORIGINS:
        return False
    from http.cookies import SimpleCookie, CookieError
    try:
        token = SimpleCookie(environ.get("HTTP_COOKIE", ""))[SESSION_COOKIE].value
    except (CookieError, KeyError):
        return False
    try:
        claims = decode_session(token)
        expires = claims["exp"]
        if expires <= time.time():
            return False
        async with async_session_maker() as session:
            user = await get_current_user(token, session)
            if not isinstance(auth, dict) or auth.get("userId") != user.id:
                return False
    except HTTPException:
        return False
    active_users[sid] = {
        "username": user.username, "user_id": user.id, "expires": expires,
        "session": claims["jti"], "soft_ban": user.ban == "soft",
        "timer": asyncio.create_task(expire_socket(sid, expires)),
    }
    return True


@sio.event
async def disconnect(sid):
    user_data = active_users.get(sid)
    for caller, recipients in list(direct_calls.items()):
        if sid == caller:
            await stop_direct_call(caller, sid)
        elif recipients == {sid} and not ringing.get(caller, {}).get("phones"):
            await stop_direct_call(caller, sid)
        else:
            recipients.discard(sid)
    if user_data:
        if user_data["timer"] is not asyncio.current_task():
            user_data["timer"].cancel()
        for name, participants in list(active_calls.items()):
            if participants.get(user_data["user_id"], {}).get("sid") == sid:
                await leave_call.__wrapped__(sid, {"roomName": name, "userId": user_data["user_id"]})
        active_users.pop(sid, None)
        username = user_data["username"]

        from database import async_session_maker

        async with async_session_maker() as session:
            # update user's last login time
            user_result = await session.execute(
                select(User).where(User.id == user_data["user_id"])
            )
            user = user_result.scalar_one_or_none()
            if user:
                user.last_login = datetime.now(timezone.utc)
                await session.commit()

            await emit_people(session)
        logger.info(f"👋 {username} went offline ({len(active_users)} users online)")
    else:
        logger.debug(f"🔌 Client disconnected: {sid} (no user data)")


async def deliver_waiting(session, user_id):
    """Messages sent while someone was away arrive when they come back"""
    waiting = select(
        Message.id, RoomMember.user_id, literal("delivered"), func.now()
    ).join(Room, Room.name == Message.room).join(RoomMember, RoomMember.room_id == Room.id).join(
        User, User.id == RoomMember.user_id
    ).where(
        RoomMember.user_id == user_id,
        User.presence != "nobody",  # Arriving would show that they are online
        Message.sender_id != user_id,
        Message.id > func.coalesce(RoomMember.last_read_message_id, 0),
        Message.timestamp >= RoomMember.joined_at,
    )
    arrived = insert(MessageReceipt).from_select(
        ["message_id", "user_id", "status", "timestamp"], waiting
    ).on_conflict_do_nothing().returning(MessageReceipt.message_id).cte("arrived")
    senders = defaultdict(list)
    for message_id, sender_id in await session.execute(
            select(Message.id, Message.sender_id).join(arrived, arrived.c.message_id == Message.id)):
        senders[sender_id].append(message_id)
    await session.commit()
    for sender_id, message_ids in senders.items():
        await emit_users({sender_id}, "message_delivered", {"message_ids": message_ids})


@authenticated_event
async def user_connected(sid, data):
    user_id = active_users[sid]["user_id"]
    username = active_users[sid]["username"]
    await sio.emit("soft_ban", active_users[sid]["soft_ban"], to=sid)
    for caller, call in list(ringing.items()):
        if call["user_id"] == active_users[sid]["user_id"] and not active_users[sid]["soft_ban"] and caller in ringing:
            direct_calls[caller].add(sid)
            await ring_device(caller, sid)

    async with async_session_maker() as session:
        await emit_people(session)
        await deliver_waiting(session, user_id)
    logger.info(f"✅ {username} came online ({len(active_users)} users online)")


@authenticated_event
async def send_message(sid, data):
    return await post_message(active_users[sid], data, sid)


async def post_message(user_data, data, sid=None):
    """Returns the id of the new message. Without a sid it comes from a notification, where nobody is told why it failed"""
    async def tell(event, payload):
        if sid:  # Without one it would go to everybody
            await sio.emit(event, payload, to=sid)

    room_name = data.get("room", "general")
    # Check slow mode
    from database import async_session_maker

    async with async_session_maker() as session:
        room_result = await session.execute(
            select(Room)
            .options(selectinload(Room.members))
            .where(Room.name == room_name)
        )
        room = room_result.scalar_one_or_none()

        if not room or not any(m.user_id == user_data["user_id"] for m in room.members):
            return
        # Files sent together count as one message for slow mode, and make one sound
        album_id = data.get("album_id")
        if album_id is not None and not (isinstance(album_id, str) and 0 < len(album_id) <= 36):
            return
        album_key = (user_data["user_id"], room_name)
        last_album, files_left = user_albums.get(album_key, (None, 0))
        continues = album_id is not None and album_id == last_album and files_left > 0

        if room.slow_mode_enabled and not continues:
            # Check if user is room owner (owner exempt from slow mode)
            is_owner = room.created_by == user_data["user_id"]

            if not is_owner:
                # Check last message time
                user_room_key = (user_data["user_id"], room_name)
                last_message_time = user_last_message_time.get(user_room_key)

                if last_message_time:
                    time_since_last = (
                        datetime.now(timezone.utc) - last_message_time
                    ).total_seconds()

                    if time_since_last < room.slow_mode_interval:
                        remaining = int(room.slow_mode_interval - time_since_last)
                        await tell(
                            "slow_mode_limit",
                            {
                                "room": room_name,
                                "remaining_seconds": remaining,
                                "interval": room.slow_mode_interval,
                            },
                        )
                        return

                # Update last message time
                user_last_message_time[user_room_key] = datetime.now(timezone.utc)

        user_albums[album_key] = (album_id, files_left - 1 if continues else ALBUM_FILES - 1)

    message_content = data.get("content", "")
    message_type = data.get("message_type", "text")
    voice_memo_url = data.get("voice_memo_url")
    voice_memo_duration = data.get("voice_memo_duration")
    media_url = data.get("media_url")
    media_thumbnail_url = data.get("media_thumbnail_url")
    media_width = data.get("media_width")
    media_height = data.get("media_height")
    media_size = data.get("media_size")
    media_pages = data.get("media_pages")
    media_compressed = data.get("media_compressed") is True
    media_filename = data.get("media_filename")
    encrypted_filename = data.get("encrypted_filename")
    mentioned_user_ids = data.get("mentioned_user_ids", [])
    reply_to_message_id = data.get("reply_to_message_id")
    thread_id = data.get("thread_id")  # Thread support
    room_name = data.get("room", "general")
    client_message_id = data.get("client_message_id")
    poll_metadata = data.get("poll_metadata")

    # Messages arrive ALREADY ENCRYPTED from client (E2EE)
    # no server-side encryption/decryption needed

    async with async_session_maker() as session:

        if message_type not in {"text", "image", "video", "document", "voice_memo", "gif", "poll"}:
            return
        if encrypted_filename is not None and not (isinstance(encrypted_filename, str) and len(encrypted_filename) <= 2000):
            return
        room_id = await require_member(session, room_name, user_data["user_id"])
        current = await session.scalar(select(Room).where(Room.id == room_id).with_for_update(key_share=True))
        if not current or not current.encrypted_keys or data.get("key_version") != key_version(current):
            await tell("refresh_room_key", {"room_name": room_name})
            return False
        for url in (media_url, media_thumbnail_url, voice_memo_url):
            if not url:
                continue
            if not isinstance(url, str):
                return
            if message_type == "gif" and re.fullmatch(r"https://[a-z0-9.-]+\.giphy\.com/[^\s]+", url):
                continue
            upload = await session.get(Attachment, url, with_for_update=True)
            if not upload or upload.room_id != room_id or upload.uploader_id != user_data["user_id"]:
                return
        reply_to_data = None
        if reply_to_message_id:
            reply_result = await session.execute(
                select(Message)
                .options(selectinload(Message.sender))
                .where(Message.id == reply_to_message_id)
            )
            reply_msg = reply_result.scalar_one_or_none()
            if not reply_msg or reply_msg.room != room_name:
                return
            if reply_msg:
                reply_to_data = {
                    "id": reply_msg.id,
                    "content": reply_msg.content,
                    "sender_username": reply_msg.sender.username,
                    "message_type": reply_msg.message_type,
                }

        # If this is a thread message, update the parent thread
        if thread_id:
            thread_parent_result = await session.execute(
                select(Message).where(Message.id == thread_id)
            )
            thread_parent = thread_parent_result.scalar_one_or_none()
            if not thread_parent or thread_parent.room != room_name:
                return
            if thread_parent:
                thread_parent.thread_reply_count = (
                    thread_parent.thread_reply_count or 0
                ) + 1
                thread_parent.thread_last_reply_at = datetime.now(timezone.utc)

        # Initialize poll_data if this is a poll message
        poll_data_dict = None
        if message_type == "poll":
            # For polls, content is encrypted question/options
            # poll_data stores unencrypted votes and metadata
            poll_data_dict = {
                "votes": {},
                "expires_at": (
                    poll_metadata.get("expires_at") if poll_metadata else None
                ),
                "allow_multiple": (
                    poll_metadata.get("allow_multiple", False)
                    if poll_metadata
                    else False
                ),
            }

        msg = Message(
            content=message_content,
            sender_id=user_data["user_id"],
            room=room_name,
            message_type=message_type,
            encryption_version=1,
            voice_memo_url=voice_memo_url,
            voice_memo_duration=voice_memo_duration,
            media_url=media_url,
            media_thumbnail_url=media_thumbnail_url,
            media_width=media_width,
            media_height=media_height,
            media_size=media_size,
            media_pages=media_pages,
            media_compressed=media_compressed,
            media_filename=media_filename,
            encrypted_filename=encrypted_filename,
            album_id=album_id,
            mentioned_user_ids=(
                ",".join(map(str, mentioned_user_ids)) if mentioned_user_ids else None
            ),
            reply_to_message_id=reply_to_message_id,
            thread_id=thread_id,  # Thread support
            poll_data=poll_data_dict,
        )
        session.add(msg)
        await session.commit()
        await session.refresh(msg)
        await session.refresh(msg, ["sender"])

        # room_result = await session.execute(select(Room).where(Room.name == room_name))
        # room = room_result.scalar_one_or_none()

        delivered = False
        if room:
            room.last_message_id = msg.id

            # Get all room members except sender
            members_result = await session.execute(
                select(RoomMember, User)
                .join(User, User.id == RoomMember.user_id)
                .where(
                    and_(
                        RoomMember.room_id == room.id,
                        RoomMember.user_id != user_data["user_id"],
                    )
                )
            )
            members = members_result.all()

            # Create delivered receipts for online members
            for member, user in members:
                # Check if member is online
                is_online = any(
                    u["user_id"] == member.user_id for u in active_users.values()
                )

                # Arriving at once would show that they are online
                if is_online and user.presence != "nobody":
                    # They may have come back just now, which delivers it as well
                    await session.execute(insert(MessageReceipt).values(
                        message_id=msg.id, user_id=member.user_id, status="delivered"
                    ).on_conflict_do_nothing())
                    delivered = True

            await session.commit()

        # Broadcast to current members only
        await emit_room(room_name,
            "new_message",
            {
                "id": msg.id,
                "client_message_id": client_message_id,
                "username": user_data["username"],
                "sender_username": user_data["username"],
                "sender_avatar_url": msg.sender.avatar_url,
                "content": message_content,
                "timestamp": msg.timestamp.isoformat(),
                "sender_id": user_data["user_id"],
                "room": {
                    "name": room.name,
                    "display_name": room.display_name or room.name,
                    "room_type": room.room_type,
                    "avatar_url": room.avatar_url,
                    "member_user_ids": [member.user_id for member in room.members],
                },
                "message_type": message_type,
                "voice_memo_url": voice_memo_url,
                "voice_memo_duration": voice_memo_duration,
                "media_url": media_url,
                "media_thumbnail_url": media_thumbnail_url,
                "media_width": media_width,
                "media_height": media_height,
                "media_size": media_size,
                "media_pages": media_pages,
                "media_compressed": media_compressed,
                "media_filename": media_filename,
                "encrypted_filename": encrypted_filename,
                "album_id": album_id,
                "mentioned_user_ids": mentioned_user_ids,
                "reply_to_message_id": reply_to_message_id,
                "reply_to": (
                    {
                        "id": reply_msg.id,
                        "content": reply_msg.content,
                        "sender_username": reply_msg.sender.username,
                        "sender_avatar_url": reply_msg.sender.avatar_url,
                        "message_type": reply_msg.message_type,
                        "room": reply_msg.room,
                    }
                    if reply_to_data
                    else None
                ),
                "thread_id": msg.thread_id,
                "is_thread_parent": msg.is_thread_parent,
                "thread_reply_count": msg.thread_reply_count,
                "thread_last_reply_at": (
                    msg.thread_last_reply_at.isoformat()
                    if msg.thread_last_reply_at
                    else None
                ),
                "is_edited": False,
                "edited_at": None,
                "status": "delivered" if delivered else "sent",
                "reactions": {},
                "thread_id": thread_id,  # Thread support
                "poll_data": msg.poll_data if message_type == "poll" else None,
            },
        )

        push.dispatch(async_session_maker, room, msg, msg.sender, data["key_version"], quiet=continues)

        return msg.id


class NotificationTarget(BaseModel):
    room: str = Field(max_length=200)
    message_id: int  # The one in the notification


class NotificationReply(NotificationTarget):
    content: str = Field(min_length=1, max_length=100_000)  # Encrypted by the phone
    key_version: str = Field(max_length=100)
    thread_id: int | None = None


@api.post("/push/read")
@handle_errors
async def read_from_notification(data: NotificationTarget, current_user: User = Depends(get_current_user),
                                 session: AsyncSession = Depends(get_session)):
    room_id = await require_member(session, data.room, current_user.id)
    last_read = select(func.coalesce(RoomMember.last_read_message_id, 0)).where(
        RoomMember.room_id == room_id, RoomMember.user_id == current_user.id).scalar_subquery()
    unread = list(await session.scalars(select(Message.id).where(
        Message.room == data.room, Message.id > last_read, Message.id <= data.message_id,
        Message.sender_id != current_user.id).order_by(Message.id.desc()).limit(500)))
    if unread:
        await mark_messages_as_read(MarkAsRead(message_ids=unread), current_user, session)
    return {"read": len(unread)}


@api.post("/push/mute")
@handle_errors
async def mute_from_notification(data: NotificationTarget, current_user: User = Depends(get_current_user),
                                 session: AsyncSession = Depends(get_session)):
    room_id = await require_member(session, data.room, current_user.id)
    await session.execute(update(RoomMember).where(
        RoomMember.room_id == room_id, RoomMember.user_id == current_user.id).values(notifications_muted=True))
    await session.commit()
    return {"muted": True}


@api.post("/push/reply")
@limiter.limit(RATE_LIMITS["send_message"])
@handle_errors
async def reply_from_notification(request: Request, data: NotificationReply,
                                  current_user: User = Depends(get_current_user),
                                  session: AsyncSession = Depends(get_session)):
    user = {"user_id": current_user.id, "username": current_user.username}
    if not await post_message(user, data.model_dump(include={"room", "content", "key_version", "thread_id"})):
        raise HTTPException(409, "Not sent")
    await read_from_notification(data, current_user, session)
    return {"sent": True}


@api.delete("/messages/{message_id}")
async def delete_message(
    message_id: int,
    current_user: User = Depends(get_current_user),
    session: AsyncSession = Depends(get_session),
):
    """Delete a message (replaces with 'Message was deleted')"""
    try:
        # Get message
        result = await session.execute(select(Message).where(Message.id == message_id))
        message = result.scalar_one_or_none()

        if not message:
            raise HTTPException(status_code=404, detail="Message not found")

        await require_member(session, message.room, current_user.id)
        if message.sender_id != current_user.id:
            raise HTTPException(status_code=403, detail="Not your message")

        room_result = await session.execute(
            select(Room).where(Room.name == message.room).with_for_update(key_share=True)
        )
        room = room_result.scalar_one_or_none()

        deleted_content = "[This message was deleted]"

        # Mark as deleted
        message.content = deleted_content
        message.message_type = "deleted"
        message.edited_at = datetime.now(timezone.utc)
        message.is_edited = False  # Not "edited", it's "deleted"
        await session.execute(delete(MessageStar).where(MessageStar.message_id == message_id))

        urls = [url for url in (message.voice_memo_url, message.media_url,
                                message.media_thumbnail_url) if url]
        # Clear media URLs if any
        message.voice_memo_url = None
        message.voice_memo_duration = None
        message.media_url = None
        message.media_thumbnail_url = None
        message.media_width = None
        message.media_height = None
        message.media_pages = None
        message.media_compressed = False
        message.media_size = None
        message.media_filename = None
        message.encrypted_filename = None

        await session.flush()
        obsolete = await drop_unreferenced(session, and_(
            Attachment.room_id == room.id, Attachment.uploader_id == current_user.id,
            Attachment.url.in_(urls)
        )) if urls else []
        await session.commit()
        remove_attachment_files(obsolete)
        await session.refresh(message)
        await session.refresh(message, ["sender"])

        logger.info(f"🗑️  {current_user.username} deleted message {message_id}")

        # Broadcast deletion via Socket.IO
        await emit_room(message.room,
            "message_deleted",
            {
                "message_id": message_id,
                "room": {
                    "name": room.name,
                    "display_name": room.display_name or room.name,
                    "room_type": room.room_type,
                    "avatar_url": room.avatar_url,
                },
                "deleted_at": message.edited_at.isoformat(),
            },
        )

        return {
            "id": message.id,
            "content": deleted_content,
            "message_type": "deleted",
            "deleted_at": message.edited_at.isoformat(),
        }

    except HTTPException:
        raise
    except Exception as e:
        logger.error(f"❌ Failed to delete message: {e}")
        logger.exception(e)
        raise HTTPException(status_code=500, detail="Failed to delete message")


# =============================================================================
# THREAD ENDPOINTS
# =============================================================================


@api.post("/threads/create")
@limiter.limit(RATE_LIMITS["create_room"])
@handle_errors
async def create_thread(
    request: Request,
    data: ThreadCreate,
    current_user: User = Depends(get_current_user),
    session: AsyncSession = Depends(get_session),
):
    """Start a thread from a message"""
    # Get the parent message
    parent_result = await session.execute(
        select(Message).where(Message.id == data.message_id)
    )
    parent_message = parent_result.scalar_one_or_none()

    if not parent_message:
        raise FileNotFoundError(f"Message {data.message_id} not found")

    # Check if user is a member of the room
    room_result = await session.execute(
        select(Room).where(Room.name == parent_message.room)
    )
    room = room_result.scalar_one_or_none()

    if not room:
        raise FileNotFoundError(f"Room '{parent_message.room}' not found")

    member_check = await session.execute(
        select(RoomMember).where(
            and_(RoomMember.room_id == room.id, RoomMember.user_id == current_user.id)
        )
    )
    if not member_check.scalar_one_or_none():
        raise PermissionError("You must be a member of this room to create threads")

    # Mark parent message as thread parent
    parent_message.is_thread_parent = True
    parent_message.thread_reply_count = 1 if data.first_reply else 0
    parent_message.thread_last_reply_at = (
        datetime.now(timezone.utc) if data.first_reply else None
    )

    await session.commit()

    logger.info(
        f"🧵 {current_user.username} started a thread on message {data.message_id}"
    )

    # Broadcast thread creation
    await emit_room(parent_message.room,
        "thread_created",
        {
            "message_id": parent_message.id,
            "room": parent_message.room,
            "thread_reply_count": parent_message.thread_reply_count,
            "created_by": current_user.username,
        },
    )

    return {
        "message_id": parent_message.id,
        "is_thread_parent": True,
        "thread_reply_count": parent_message.thread_reply_count,
    }


@api.get("/threads/{message_id}/messages")
@limiter.limit(RATE_LIMITS["read_messages"])
@handle_errors
async def get_thread_messages(
    request: Request,
    message_id: int,
    limit: int = 50,
    before: int = None,
    current_user: User = Depends(get_current_user),
    session: AsyncSession = Depends(get_session),
):
    """Get all messages in a thread"""
    # Get the parent message
    parent_result = await session.execute(
        select(Message).options(selectinload(Message.sender)).where(Message.id == message_id)
    )
    parent_message = parent_result.scalar_one_or_none()

    if not parent_message:
        raise FileNotFoundError(f"Message {message_id} not found")

    if not parent_message.is_thread_parent:
        raise ValueError("This message does not have a thread")

    # Check if user is a member of the room
    room_result = await session.execute(
        select(Room).where(Room.name == parent_message.room)
    )
    room = room_result.scalar_one_or_none()

    if not room:
        raise FileNotFoundError(f"Room '{parent_message.room}' not found")

    member_check = await session.execute(
        select(RoomMember).where(
            and_(RoomMember.room_id == room.id, RoomMember.user_id == current_user.id)
        )
    )
    if not member_check.scalar_one_or_none():
        raise PermissionError("You must be a member of this room to view threads")

    # Build query for thread messages
    query = (
        select(Message)
        .options(selectinload(Message.sender), selectinload(Message.reply_to).selectinload(Message.sender))
        .where(Message.thread_id == message_id, Message.room == parent_message.room)
        .order_by(Message.timestamp.asc())
        .limit(max(1, min(100, limit)))
    )

    if before:
        query = query.where(Message.id < before)

    result = await session.execute(query)
    thread_messages = result.scalars().all()
    stars = await starred_ids(session, current_user.id, thread_messages)

    # Format messages
    formatted_messages = [
        {
            "id": msg.id,
            "content": msg.content,
            "sender_id": msg.sender_id,
            "sender_username": msg.sender.username,
            "sender_avatar_url": msg.sender.avatar_url,
            "timestamp": msg.timestamp.isoformat(),
            "message_type": msg.message_type,
            "room": {
                "name": room.name,
                "display_name": room.display_name or room.name,
                "room_type": room.room_type,
                "avatar_url": room.avatar_url,
            },
            "thread_id": msg.thread_id,
            "reply_to_message_id": msg.reply_to_message_id,
            "reply_to": (
                {
                    "id": msg.reply_to.id,
                    "content": msg.reply_to.content,
                    "sender_username": msg.reply_to.sender.username,
                }
                if msg.reply_to and msg.reply_to.room == msg.room
                else None
            ),
            "mentioned_user_ids": (
                list(
                    map(
                        int,
                        (
                            msg.mentioned_user_ids.split(",")
                            if msg.mentioned_user_ids
                            else []
                        ),
                    )
                )
            ),
            "voice_memo_url": msg.voice_memo_url,
            "voice_memo_duration": msg.voice_memo_duration,
            "media_url": msg.media_url,
            "media_thumbnail_url": msg.media_thumbnail_url,
            "media_width": msg.media_width,
            "media_height": msg.media_height,
            "media_size": msg.media_size,
            "media_filename": msg.media_filename,
            "encrypted_filename": msg.encrypted_filename,
            "album_id": msg.album_id,
            "media_pages": msg.media_pages,
            "media_compressed": msg.media_compressed,
            "edited_at": msg.edited_at.isoformat() if msg.edited_at else None,
            "is_edited": msg.is_edited,
            "is_starred": msg.id in stars,
            "poll_data": msg.poll_data if msg.message_type == "poll" else None,
        }
        for msg in thread_messages
    ]

    return {
        "messages": formatted_messages,
        "parent_message": {
            "id": parent_message.id,
            "content": parent_message.content,
            "sender_id": parent_message.sender_id,
            "sender_username": parent_message.sender.username,
            "timestamp": parent_message.timestamp.isoformat(),
            "thread_reply_count": parent_message.thread_reply_count,
        },
    }


@api.get("/rooms/{room_name}/threads")
@limiter.limit(RATE_LIMITS["read_rooms"])
@handle_errors
async def get_room_threads(
    request: Request,
    room_name: str,
    current_user: User = Depends(get_current_user),
    session: AsyncSession = Depends(get_session),
):
    """Get all active threads in a room"""
    # Get room
    room_result = await session.execute(select(Room).where(Room.name == room_name))
    room = room_result.scalar_one_or_none()

    if not room:
        raise FileNotFoundError(f"Room '{room_name}' not found")

    # Check if user is a member
    member_check = await session.execute(
        select(RoomMember).where(
            and_(RoomMember.room_id == room.id, RoomMember.user_id == current_user.id)
        )
    )
    if not member_check.scalar_one_or_none():
        raise PermissionError("You must be a member of this room to view threads")

    # Get all thread parent messages
    result = await session.execute(
        select(Message)
        .options(selectinload(Message.sender))
        .where(and_(Message.room == room_name, Message.is_thread_parent == True))
        .order_by(Message.thread_last_reply_at.desc())
    )
    threads = result.scalars().all()

    # Format threads
    formatted_threads = [
        {
            "id": thread.id,
            "content": thread.content,
            "sender_id": thread.sender_id,
            "sender_username": thread.sender.username,
            "sender_avatar_url": thread.sender.avatar_url,
            "timestamp": thread.timestamp.isoformat(),
            "thread_reply_count": thread.thread_reply_count,
            "thread_last_reply_at": (
                thread.thread_last_reply_at.isoformat()
                if thread.thread_last_reply_at
                else None
            ),
            "message_type": thread.message_type,
            "media_url": thread.media_url,
            "media_thumbnail_url": thread.media_thumbnail_url,
            "room": {
                "name": room.name,
                "display_name": room.display_name or room.name,
                "room_type": room.room_type,
                "avatar_url": room.avatar_url,
            },
        }
        for thread in threads
    ]

    return {"threads": formatted_threads}


@authenticated_event
async def poll_vote(sid, data):
    """Handle poll voting"""
    user_data = active_users.get(sid)
    if not user_data:
        logger.warning(f"❌ User not found for sid: {sid}")
        return

    room_name = data.get("room")
    poll_id = message_id = data.get("pollId")
    option_indices = data.get("optionIndices", [])
    user_id = user_data["user_id"]

    logger.debug(f"📊 Poll vote from {user_data['username']} in {room_name}")

    from database import async_session_maker

    async with async_session_maker() as session:
        # Get the poll message
        message_result = await session.execute(
            select(Message).where(Message.id == message_id)
        )
        message = message_result.scalar_one_or_none()

        if not message or message.message_type != "poll":
            logger.warning(f"❌ Poll message not found: {message_id}")
            return

        await require_member(session, message.room, user_id)
        # Get poll_data (unencrypted votes) - content stays encrypted
        poll_data = message.poll_data or {"votes": {}, "allow_multiple": False}
        votes = poll_data.get("votes", {})
        allow_multiple = poll_data.get("allow_multiple", False)

        # Remove user's previous votes if not allowing multiple answers
        if not allow_multiple:
            for option_idx in list(votes.keys()):
                if user_id in votes[option_idx]:
                    votes[option_idx].remove(user_id)
                if not votes[option_idx]:
                    del votes[option_idx]

        for option_key, voter_list in votes.items():
            if int(option_key) in option_indices:
                if user_id not in voter_list:
                    voter_list.append(user_id)
            else:
                if user_id in voter_list:
                    voter_list.remove(user_id)

        # Add user's vote
        for option_idx in map(str, option_indices):
            if option_idx not in votes:
                votes[option_idx] = [user_id]
            else:
                if user_id not in votes[option_idx]:
                    votes[option_idx].append(user_id)

        # Update poll_data (not content - content stays encrypted)
        poll_data["votes"] = votes
        message.poll_data = poll_data
        await session.commit()

        # Broadcast updated votes to current members
        await emit_room(message.room, "poll_vote_update", {"pollId": poll_id, "votes": votes})

        logger.debug(f"✅ Poll vote recorded for message {message_id}")


@authenticated_event
async def typing(sid, data):
    """Handle typing indicator"""
    room = data.get("room")
    username = active_users[sid]["username"]
    async with async_session_maker() as db:
        await require_member(db, room, active_users[sid]["user_id"])
    is_typing = data.get("is_typing", False)

    logger.debug(
        f"{'⌨️' if is_typing else '⏸️'} {username} {'typing' if is_typing else 'stopped'} in {room}"
    )

    # Broadcast to all users in the room except sender
    await emit_room(room,
        "user_typing",
        {"room": room, "username": username, "is_typing": is_typing},
        skip_sid=sid,
    )


# WebRTC signaling (keeping existing)
async def stop_direct_call(caller, by_sid):
    """End a direct call and tell every device in it except the one that ended it"""
    recipients = direct_calls.pop(caller, set())
    started = direct_answered.pop(caller, None)
    unanswered = stop_ringing(caller)
    users = [active_users.get(s) for s in (caller, *recipients)]
    for s in {caller, *recipients} - {by_sid}:
        await sio.emit("call_ended", to=s)
    if started and all(users):
        await announce_direct_call(*users, f"Voice call ended · {call_duration(started)}", "system.call_ended")
    elif unanswered and by_sid == caller:
        await announce_missed_call(users[0], unanswered)


def stop_ringing(caller):
    call = ringing.pop(caller, None)
    if call:
        if call["timer"] is not asyncio.current_task():
            call["timer"].cancel()
        if call["phones"]:
            push.stop_ringing(async_session_maker, call["user_id"], call["id"])
    return call


async def ring_device(caller, sid):
    call = ringing[caller]
    signal, *later = call["signals"]
    await sio.emit("incoming_call", {
        "id": call["id"], "from_sid": caller, "from_username": call["from_username"], "signal": signal}, to=sid)
    for signal in later:
        await sio.emit("direct_signal", {"from_sid": caller, "signal": signal}, to=sid)


async def miss_call(caller):
    """Nobody answered"""
    call = stop_ringing(caller)
    if not call:
        return
    for s in direct_calls.pop(caller, set()):
        await sio.emit("call_ended", to=s)
    await sio.emit("call_missed", {"username": call["username"]}, room=caller)
    await announce_missed_call(active_users.get(caller), call)


async def miss_call_later(caller):
    await asyncio.sleep(RING_SECONDS)
    await miss_call(caller)


async def announce_missed_call(caller, recipient):
    if caller:
        await announce_direct_call(caller, recipient, "📞 Missed call from {name}", "system.missed_call", alert=True)


async def claim_direct_call(caller, sid):
    """The first device to answer gets the call and the others stop ringing"""
    stop_ringing(caller)
    others = direct_calls[caller] - {sid}
    direct_calls[caller] = {sid}
    for s in others:
        await sio.emit("call_ended", to=s)


def is_called(caller, sid):
    return isinstance(caller, str) and sid in direct_calls.get(caller, ())


@authenticated_event
async def call_user(sid, data):
    caller = active_users[sid]
    async with async_session_maker() as session:
        target = await session.scalar(select(User).where(
            User.username == data.get("target_username"), User.id != caller["user_id"], User.ban.is_(None)))
        if not target:
            await sio.emit("call_failed", {"reason": "Unreachable"}, room=sid)
            return
        phones = bool(await push.phones(session, target.id))
        room_id = await session.scalar(select(Room.id).where(
            Room.name == f"dm_{min(target.id, caller['user_id'])}_{max(target.id, caller['user_id'])}"))
        caller_name = (await session.get(User, caller["user_id"])).shown_name
    if sid not in active_users:
        return
    target_sids = {s for s, u in active_users.items() if u["user_id"] == target.id and not u["soft_ban"]}
    if ({sid} | target_sids) & set(direct_calls).union(*direct_calls.values()) or any(
            call["user_id"] == target.id for call in ringing.values()):
        await sio.emit("call_failed", {"reason": "Busy"}, to=sid)
        return
    call = {"id": secrets.token_hex(16), "user_id": target.id, "username": target.username,
            "from_username": caller["username"], "signals": [data.get("signal")], "phones": phones}
    if not target_sids and not phones:
        logger.warning(f"❌ Cannot call {target.username} - no device to ring")
        await sio.emit("call_failed", {"reason": "Unreachable"}, room=sid)
        await announce_missed_call(caller, call)
        return
    direct_calls[sid] = target_sids
    direct_answered.pop(sid, None)
    ringing[sid] = {**call, "timer": asyncio.create_task(miss_call_later(sid))}
    logger.info(f"📞 {caller['username']} calling {target.username}")
    if phones:
        push.ring(async_session_maker, target.id, call["id"], room_id, caller_name)
    for target_sid in list(target_sids):
        if sid in ringing and is_called(sid, target_sid):  # Not answered elsewhere or cancelled
            await ring_device(sid, target_sid)


@authenticated_event
async def answer_call(sid, data):
    """Sent when someone taps Answer, before the microphone and connection are ready"""
    caller = data.get("target_sid")
    if is_called(caller, sid):
        await claim_direct_call(caller, sid)


@authenticated_event
async def accept_call(sid, data):
    target_sid = data.get("target_sid")
    if not is_called(target_sid, sid):
        return
    direct_answered.setdefault(target_sid, time.monotonic())
    await claim_direct_call(target_sid, sid)
    logger.debug(
        f"📞 Call accepted by {active_users.get(sid, {}).get('username', 'unknown')}"
    )
    await sio.emit(
        "call_accepted",
        {"signal": data.get("signal"), "from_sid": sid},
        room=target_sid,
    )


@authenticated_event
async def direct_signal(sid, data):
    """Pass on connection details found after the call or the answer was sent"""
    caller = sid if sid in direct_calls else data.get("target_sid")
    if caller != sid and not is_called(caller, sid):
        return
    if caller == sid and sid in ringing and len(ringing[sid]["signals"]) < 100:
        ringing[sid]["signals"].append(data.get("signal"))
    for s in list(direct_calls[sid]) if caller == sid else [caller]:
        await sio.emit("direct_signal", {"from_sid": sid, "signal": data.get("signal")}, to=s)


@authenticated_event
async def call_declined(sid, data):
    target_sid = data.get("target_sid")
    if not is_called(target_sid, sid):
        return
    await claim_direct_call(target_sid, sid)
    direct_calls.pop(target_sid, None)
    username = active_users[sid]["username"]
    logger.info(f"📞 {username} declined call")

    await sio.emit("call_declined", {"username": username}, room=target_sid)


@api.post("/calls/{call_id}/decline")
async def decline_call(call_id: str, current_user: User = Depends(get_current_user)):
    """From the notification of a phone, where the app and its socket are closed"""
    for caller, call in list(ringing.items()):
        if call["id"] == call_id and call["user_id"] == current_user.id:
            stop_ringing(caller)
            for s in direct_calls.pop(caller, set()):
                await sio.emit("call_ended", to=s)
            await sio.emit("call_declined", {"username": current_user.username}, room=caller)
    return {"declined": True}


@authenticated_event
async def call_missed(sid, data):
    """Sent by apps from before RING_SECONDS, which stop ringing earlier than the others"""
    from_sid = data.get("from_sid")
    if not is_called(from_sid, sid) or from_sid not in ringing:
        return
    direct_calls[from_sid].discard(sid)
    if not direct_calls[from_sid] and not ringing[from_sid]["phones"]:
        await miss_call(from_sid)


@authenticated_event
async def call_ended(sid, data):
    """End a direct call for everyone in it"""
    caller = sid if sid in direct_calls else data.get("target_sid")
    if caller == sid or is_called(caller, sid):
        logger.info("📴 Call ended")
        await stop_direct_call(caller, sid)


def call_duration(started):
    minutes, seconds = divmod(int(time.monotonic() - started), 60)
    hours, minutes = divmod(minutes, 60)
    return f"{hours}:{minutes:02}:{seconds:02}" if hours else f"{minutes}:{seconds:02}"


def call_info(room_name):
    """Who is in the room call and for how long it has been going"""
    if not active_calls.get(room_name):
        return None
    return {
        "user_ids": list(active_calls[room_name]),
        "seconds": int(time.monotonic() - call_started[room_name]),
    }


async def direct_room_name(user_id, other_id):
    """Name of the direct message room of two people, created when missing"""
    name = f"dm_{min(user_id, other_id)}_{max(user_id, other_id)}"
    async with async_session_maker() as session:
        room = await session.scalar(
            select(Room).options(selectinload(Room.members)).where(Room.name == name)
        )
        if not room:
            room = Room(name=name, room_type="dm", created_by=user_id)
            session.add(room)
            await session.flush()
            session.add_all(RoomMember(room_id=room.id, user_id=i) for i in {user_id, other_id})
            await session.commit()
        elif room.room_type != "dm" or {m.user_id for m in room.members} != {user_id, other_id}:
            return None
    return name


async def announce_direct_call(caller, recipient, content, message_type, alert=False):
    try:
        room_name = await direct_room_name(caller["user_id"], recipient["user_id"])
    except Exception:
        logger.exception("❌ Failed to open the direct message room")
        return
    if room_name:
        await announce_call(room_name, caller, content, message_type, alert)


async def announce_call(room_name, user, content, message_type, alert=False):
    """Tell the room about a call with a system message, where {name} is the user. An alert also goes to phones.
    Calls work without it, so it never raises."""
    try:
        async with async_session_maker() as session:
            room = await session.scalar(
                select(Room).options(selectinload(Room.members)).where(Room.name == room_name)
            )
            sender = await session.get(User, user["user_id"])
            message = Message(
                content=content.replace("{name}", sender.shown_name),
                sender_id=user["user_id"],
                room=room_name,
                message_type=message_type,
            )
            session.add(message)
            await session.flush()
            room.last_message_id = message.id
            payload = {
                "id": message.id,
                "username": user["username"],
                "sender_username": user["username"],
                "content": message.content,
                "timestamp": message.timestamp.isoformat(),
                "sender_id": user["user_id"],
                "room": {
                    "name": room.name,
                    "display_name": room.display_name or room.name,
                    "room_type": room.room_type,
                    "avatar_url": room.avatar_url,
                    "member_user_ids": [member.user_id for member in room.members],
                },
                "message_type": message.message_type,
            }
            await session.commit()
        await emit_room(room_name, "new_message", payload)
        if alert:
            push.dispatch(async_session_maker, room, message, sender)
    except Exception:
        logger.exception("❌ Failed to announce call")


@authenticated_event
async def join_call(sid, data):
    room_name = data.get("roomName")
    user = active_users[sid]
    username, user_id = user["username"], user["user_id"]
    async with async_session_maker() as db:
        await require_member(db, room_name, user_id)
    if any(user_id in users for users in active_calls.values()):
        return False
    is_video = data.get("isVideo", False)

    logger.info(f"📞 {username} joining call in {room_name}")

    if room_name not in active_calls:
        active_calls[room_name] = {}
        call_started[room_name] = time.monotonic()

    active_calls[room_name][user_id] = {
        "username": username,
        "sid": sid,
        "is_video": is_video,
    }
    participants = len(active_calls[room_name])

    # Join socket room
    await sio.enter_room(sid, f"call_{room_name}")

    # Notify ALL others in the call about the new joiner
    await sio.emit(
        "user_joined_call",
        {"userId": user_id, "username": username, "isVideo": is_video},
        room=f"call_{room_name}",
        skip_sid=sid,
    )

    # Broadcast call status to room (for "Join" button)
    await emit_room(room_name, "call_status", {"roomName": room_name, "call": call_info(room_name)})

    logger.info(
        f"✅ {username} joined call ({participants} participants)"
    )

    action = "joined the call"
    if participants == 1:
        action = "started a video call" if is_video else "started a voice call"
    await announce_call(room_name, user, "{name} " + action, "system.call_joined", alert=participants == 1)

    return True


@authenticated_event
async def send_call_signal(sid, data):
    target_user_id = data.get("targetUserId")
    signal = data.get("signal")
    from_user_id = active_users[sid]["user_id"]

    logger.debug(f"📡 Signal from {from_user_id} to {target_user_id}")

    # Find the target user's socket ID
    for room_name, users in active_calls.items():
        if target_user_id in users and users.get(from_user_id, {}).get("sid") == sid:
            # Read first: the target may leave during the checks
            target_sid = users[target_user_id]["sid"]
            async with async_session_maker() as db:
                await require_member(db, room_name, from_user_id)
                await require_member(db, room_name, target_user_id)
            if users.get(from_user_id, {}).get("sid") != sid:
                return  # Left during the checks. The others would connect to nobody
            await sio.emit(
                "call_signal",
                {
                    "userId": from_user_id,
                    "signal": signal,
                    "username": active_users.get(sid, {}).get("username", "Unknown"),
                },
                room=target_sid,
            )
            logger.debug(f"✅ Forwarded signal to {target_sid}")
            return

    logger.warning(f"❌ Target user {target_user_id} not found in any call")


@authenticated_event
async def leave_call(sid, data):
    room_name = data.get("roomName")
    user_id = active_users[sid]["user_id"]
    if active_calls.get(room_name, {}).get(user_id, {}).get("sid") != sid:
        return

    logger.info(f"📴 User {user_id} leaving call in {room_name}")

    if room_name in active_calls and user_id in active_calls[room_name]:
        user = active_users[sid]
        username = user["username"]
        del active_calls[room_name][user_id]

        # Notify others
        await sio.emit(
            "user_left_call",
            {"userId": user_id, "username": username},
            room=f"call_{room_name}",
        )

        await sio.leave_room(sid, f"call_{room_name}")

        # Update call status
        ended = active_calls.get(room_name) == {}
        if ended:
            del active_calls[room_name]
            duration = call_duration(call_started.pop(room_name))
        await emit_room(room_name, "call_status", {"roomName": room_name, "call": call_info(room_name)})
        if ended:
            await announce_call(room_name, user, f"Call ended · {duration}", "system.call_ended")

        logger.info(f"✅ {username} left call")


app.include_router(api)

socket_app = sio_app = TrustedHostMiddleware(
    HttpSecurity(socketio.ASGIApp(sio, app), MAX_FILE_SIZE_BYTES),
    allowed_hosts=ALLOWED_HOSTS,
)


if not os.environ.get("DEV_MODE") == "true":
    if FRONTEND_BUILD_DIR.exists():
        app.mount(
            "/", StaticFiles(directory=FRONTEND_BUILD_DIR, html=True), name="frontend"
        )
        logger.info(f"✅ Serving frontend from {FRONTEND_BUILD_DIR}")
    else:
        logger.warning(f"⚠️  Frontend build directory not found: {FRONTEND_BUILD_DIR}")
        logger.warning(f"   Run 'cd frontend && npm run build' to create it")


if __name__ == "__main__":
    import uvicorn

    uvicorn.run(socket_app, host="127.0.0.1", port=8000, log_level="warning")
