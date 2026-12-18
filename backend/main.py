import io
import json
import mimetypes
import os
import uuid

from functools import wraps
from collections import defaultdict
from datetime import datetime, timedelta, timezone
from pathlib import Path
from typing import Dict, List

import pyotp

from dotenv import load_dotenv

load_dotenv()

from encryption import is_encryption_enabled
from logger import logger

import socketio
import aiofiles

from PIL import Image

from fastapi import (
    FastAPI,
    APIRouter,
    Depends,
    HTTPException,
    status,
    File,
    UploadFile,
    Request,
)
from fastapi.middleware.cors import CORSMiddleware
from fastapi.middleware.trustedhost import TrustedHostMiddleware
from fastapi.responses import FileResponse
from fastapi.security import OAuth2PasswordRequestForm
from fastapi.staticfiles import StaticFiles

from slowapi import Limiter, _rate_limit_exceeded_handler
from slowapi.util import get_remote_address
from slowapi.errors import RateLimitExceeded

from pydantic import BaseModel
from sqlalchemy import select, and_, or_, func, delete, update
from sqlalchemy.dialects.postgresql import insert
from sqlalchemy.ext.asyncio import AsyncSession
from sqlalchemy.orm import selectinload

from database import init_db, get_session
from models import User, Message, MessageReceipt, Room, RoomMember, MessageReaction
from auth import (
    get_password_hash,
    verify_password,
    create_access_token,
    get_current_user,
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

ALLOWED_IMAGE_TYPES = set(os.getenv("ALLOWED_IMAGE_TYPES", "").split(","))
ALLOWED_VIDEO_TYPES = set(os.getenv("ALLOWED_VIDEO_TYPES", "").split(","))
ALLOWED_DOCUMENT_TYPES = set(os.getenv("ALLOWED_DOCUMENT_TYPES", "").split(","))

# Environment configuration
ALLOWED_ORIGINS = os.getenv("ALLOWED_ORIGINS").split(",")
ALLOWED_HOSTS = os.getenv("ALLOWED_HOSTS").split(",")

# Setup logging based on environment
LOG_LEVEL = os.getenv("LOG_LEVEL", "INFO")
VERBOSE_LOGGING = os.getenv("VERBOSE_LOGGING", "false").lower() == "true"


# Initialize FastAPI
api = APIRouter(prefix="/api")
app = FastAPI(title="Chat App API")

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
    allow_headers=["Authorization", "Content-Type"],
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
    "media_upload": "10/minute",  # Images, videos, files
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
    # Global default for unspecified endpoints
    "default": "100/minute",
}

# Socket.IO setup
sio = socketio.AsyncServer(
    async_mode="asgi",
    cors_allowed_origins=ALLOWED_ORIGINS,
    logger=VERBOSE_LOGGING,
    engineio_logger=VERBOSE_LOGGING,
)
socket_app = socketio.ASGIApp(sio, app)

# In-memory storage
active_users: Dict[str, dict] = {}  # sid -> {username, user_id}
active_calls = {}  # { roomName: { userId: { username, stream_type } } }
user_last_message_time = {}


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


class Token(BaseModel):
    access_token: str
    token_type: str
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


class PublicKeyUpdate(BaseModel):
    public_key: str


class RoomKeyRequest(BaseModel):
    encrypted_keys: dict  # {user_id: encrypted_group_key}


# E2EE Key Recovery Models
class EncryptedPrivateKeyUpload(BaseModel):
    encrypted_private_key: str


class TOTPSetupRequest(BaseModel):
    pass  # No body needed


class TOTPVerifyRequest(BaseModel):
    token: str


class TOTPEnableRequest(BaseModel):
    token: str


# Authentication endpoints (keeping existing ones)
@api.post("/register", response_model=Token)
@limiter.limit(RATE_LIMITS["register"])
@handle_errors
async def register(
    request: Request,
    user_data: UserCreate,
    session: AsyncSession = Depends(get_session),
):
    result = await session.execute(
        select(User).where(
            (User.username == user_data.username) | (User.email == user_data.email)
        )
    )
    if result.scalar_one_or_none():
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

    # Check if this is the first user and create general room if needed
    user_count_result = await session.execute(select(func.count(User.id)))
    user_count = user_count_result.scalar()
    # TODO: If first user, create an Adminc user, then create the general room
    # with Admin as creator and add it to it, then add the new user. We need to
    # do this using the API Endpoints to ensure all relevant singals are fired

    # if user_count == 1:
    # First user - create general room
    # create_room_result = await create_room(
    #     session=session,
    #     name="general",
    #     room_type="group",
    #     created_by=new_user.id,
    # )
    # general_room = Room(
    #     name="general", room_type="group", created_by=new_user.id
    # )
    # session.add(general_room)
    # await session.commit()
    # await session.refresh(general_room)
    # logger.info("✅ Created default 'general' room (first user)")

    # Add user to general room
    # result = await session.execute(select(Room).where(Room.name == "general"))
    # general_room = result.scalar_one_or_none()
    # if general_room:
    #     room_member = RoomMember(room_id=general_room.id, user_id=new_user.id)
    #     session.add(room_member)
    #     await session.commit()

    access_token_expires = timedelta(minutes=ACCESS_TOKEN_EXPIRE_MINUTES)
    access_token = create_access_token(
        data={"sub": new_user.username}, expires_delta=access_token_expires
    )

    logger.info(f"✅ New user registered: {new_user.username}")

    return {
        "access_token": access_token,
        "token_type": "bearer",
        "user_id": new_user.id,
        "username": new_user.username,
    }


@api.post("/token", response_model=Token)
@limiter.limit(RATE_LIMITS["auth"])
@handle_errors
async def login(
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

    # Update last login time
    user.last_login = datetime.now(timezone.utc)
    await session.commit()

    access_token_expires = timedelta(minutes=ACCESS_TOKEN_EXPIRE_MINUTES)
    access_token = create_access_token(
        data={"sub": user.username}, expires_delta=access_token_expires
    )

    return {
        "access_token": access_token,
        "token_type": "bearer",
        "user_id": user.id,
        "username": user.username,
    }


@api.get("/users/me")
@handle_errors
async def read_users_me(current_user: User = Depends(get_current_user)):
    return {
        "id": current_user.id,
        "username": current_user.username,
        "email": current_user.email,
        "avatar_url": current_user.avatar_url,
    }


@api.get("/media-config")
async def get_allowed_files():
    return {
        "env": {
            "image_types": ALLOWED_IMAGE_TYPES,
            "video_types": ALLOWED_VIDEO_TYPES,
            "document_types": ALLOWED_DOCUMENT_TYPES,
        }
    }


##########################################
########## ENCRYPTION ENDPOINTS ##########
##########################################


@api.post("/users/me/public-key")
@handle_errors
async def update_public_key(
    data: PublicKeyUpdate,
    current_user: User = Depends(get_current_user),
    session: AsyncSession = Depends(get_session),
):
    """Store user's public key for E2EE"""
    current_user.public_key = data.public_key
    await session.commit()
    logger.info(f"🔐 Public key updated for {current_user.username}")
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
@handle_errors
async def upload_encrypted_private_key(
    data: EncryptedPrivateKeyUpload,
    current_user: User = Depends(get_current_user),
    session: AsyncSession = Depends(get_session),
):
    """Upload encrypted private key for cloud backup (encrypted with master key derived from recovery phrase)"""
    current_user.encrypted_private_key = data.encrypted_private_key
    current_user.key_version = 1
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
        return {"has_backup": False}

    return {
        "has_backup": True,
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
    # Generate new TOTP secret
    secret = pyotp.random_base32()

    # Create TOTP URI for QR code
    totp_uri = pyotp.totp.TOTP(secret).provisioning_uri(
        name=current_user.email, issuer_name="Chat App E2EE"
    )

    # Store secret (but don't enable yet - user must verify first)
    current_user.totp_secret = secret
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
    request: Request,
    data: TOTPEnableRequest,
    current_user: User = Depends(get_current_user),
    session: AsyncSession = Depends(get_session),
):
    """Verify TOTP token and enable 2FA"""
    if not current_user.totp_secret:
        raise ValueError("TOTP not set up. Call /totp/setup first")

    # Verify token
    totp = pyotp.TOTP(current_user.totp_secret)
    if not totp.verify(data.token):
        raise ValueError("Invalid TOTP token")

    # Enable 2FA
    current_user.totp_enabled = True
    await session.commit()

    logger.info(f"✅ TOTP 2FA enabled for {current_user.username}")

    return {"message": "2FA enabled successfully"}


@api.post("/users/me/totp/verify")
@limiter.limit(RATE_LIMITS["totp"])
@handle_errors
async def verify_totp(
    request: Request,
    data: TOTPVerifyRequest,
    current_user: User = Depends(get_current_user),
):
    """Verify TOTP token (for login or sensitive operations)"""
    if not current_user.totp_enabled or not current_user.totp_secret:
        raise ValueError("2FA not enabled")

    totp = pyotp.TOTP(current_user.totp_secret)
    if not totp.verify(data.token):
        raise HTTPException(status_code=401, detail="Invalid 2FA token")

    return {"verified": True}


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
        .with_for_update()
    )
    room = room_result.scalar_one_or_none()

    if not room:
        raise FileNotFoundError("Room not found")

    # Check if keys already exist (another client won the race)
    existing_keys = json.loads(room.encrypted_keys) if room.encrypted_keys else {}

    # If keys already exist for all members, reject this update
    # The first client to set keys wins
    if existing_keys and not data.encrypted_keys.keys() - existing_keys.keys():
        logger.info(
            f"🔐 Room keys already initialized for {room_name} (race condition prevented)"
        )
        return {"message": "Room keys already set", "was_first": False}

    # Merge with existing keys
    existing_keys.update(data.encrypted_keys)
    room.encrypted_keys = json.dumps(existing_keys)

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

    await sio.emit(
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

    if not user_key:
        # Get all member public keys for key generation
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
        "needs_setup": False,
        "room_type": room.room_type,
    }


# Room endpoints
@api.get("/rooms")
@limiter.limit(RATE_LIMITS["read_rooms"])
@handle_errors
async def get_rooms(
    request: Request,
    current_user: User = Depends(get_current_user),
    session: AsyncSession = Depends(get_session),
):
    """Get all rooms the current user is a member of"""
    result = await session.execute(
        select(Room, RoomMember)
        .join(RoomMember, RoomMember.room_id == Room.id)
        .options(selectinload(Room.members).selectinload(RoomMember.user))
        .where(RoomMember.user_id == current_user.id)
        .order_by(Room.created_at.desc())
    )
    user_rooms = result.all()

    online_user_ids = set(u["user_id"] for u in active_users.values())

    room_data = []
    for room, room_member in user_rooms:
        # Get unread count
        if room_member.last_read_message_id:
            unread_result = await session.execute(
                select(func.count(Message.id)).where(
                    and_(
                        Message.room == room.name,
                        Message.id > room_member.last_read_message_id,
                        Message.sender_id != current_user.id,
                    )
                )
            )
        else:
            unread_result = await session.execute(
                select(func.count(Message.id)).where(
                    and_(
                        Message.room == room.name,
                        Message.sender_id != current_user.id,
                    )
                )
            )

        unread_count = unread_result.scalar() or 0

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

        has_online_members = False
        for member in room.members:
            if member.user_id != current_user.id and member.user_id in online_user_ids:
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
                    display_name = other_user.username  # Use other user's name

        room_data.append(
            {
                "id": room.id,
                "name": room.name,
                "created_by": room.created_by,
                "display_name": display_name,
                "room_type": room.room_type,
                "unread_count": unread_count,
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
    if room_data.room_type not in ["group", "dm"]:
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
    await sio.emit(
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
    room_result = (
        select(Room)
        .options(selectinload(Room.members))
        .where(Room.name == data.room_name)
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
        content=f"{current_user.username} added {data.username} to the room",
        sender_id=current_user.id,
        room=data.room_name,
        message_type="system.member_added",
    )
    session.add(system_message)
    await session.commit()
    await session.refresh(system_message)
    await session.refresh(system_message, ["sender"])

    room.last_message_id = system_message.id
    await session.commit()

    logger.info(f"👥 {current_user.username} added {data.username} to {data.room_name}")

    await sio.emit(
        "room_key_rotation_needed",
        {
            "room_name": data.room_name,
            "new_member_id": user_to_add.id,
            "new_member_username": data.username,
        },
    )

    await sio.emit(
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

    await sio.emit(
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
    room_result = (
        select(Room)
        .options(selectinload(Room.members))
        .where(Room.name == data.room_name)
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
        content=f"{current_user.username} removed {data.username} from the room",
        sender_id=current_user.id,
        room=data.room_name,
        message_type="system.member_removed",
    )
    session.add(system_message)
    await session.commit()
    await session.refresh(system_message)
    await session.refresh(system_message, ["sender"])

    # Update room's last message
    room.last_message_id = system_message.id
    await session.commit()

    logger.info(
        f"👥 {current_user.username} removed {data.username} from {data.room_name}"
    )

    # Emit key rotation event (security: removed users should not decrypt new messages)
    await sio.emit(
        "room_key_rotation_needed",
        {
            "room_name": data.room_name,
            "removed_member_id": user_to_remove.id,
            "removed_member_username": data.username,
        },
    )

    # Broadcast system message
    await sio.emit(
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

    # Notify the removed user to refresh their room list
    await sio.emit(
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
    room_result = (
        select(Room).options(selectinload(Room.members)).where(Room.name == room_name)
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
        content=f"{current_user.username} left the room",
        sender_id=current_user.id,
        room=room_name,
        message_type="system.member_left",
    )
    session.add(system_message)
    await session.commit()
    await session.refresh(system_message)
    await session.refresh(system_message, ["sender"])

    # Update room's last message
    room.last_message_id = system_message.id
    await session.commit()

    logger.info(f"👋 {current_user.username} left {room_name}")

    # Emit key rotation event (security)
    await sio.emit(
        "room_key_rotation_needed",
        {
            "room_name": room_name,
            "removed_member_id": current_user.id,
            "removed_member_username": current_user.username,
        },
    )

    # Broadcast system message
    await sio.emit(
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
    await sio.emit(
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
    room_result = await session.execute(select(Room).where(Room.name == room_name))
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

    # Delete the room
    await session.execute(delete(Room).where(Room.id == room.id))

    await session.commit()

    logger.info(f"🗑️  {current_user.username} deleted room {room_name}")

    # Notify all members that room was deleted
    await sio.emit(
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
    return {
        "members": [
            {
                "id": member.User.id,
                "username": member.User.username,
                "avatar_url": member.User.avatar_url,
                "is_online": member.User.id in online_user_ids,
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
    content = await file.read()
    file_size = len(content)

    # Validate size (2MB for avatars)
    max_size = 2 * 1024 * 1024
    if file_size > max_size:
        raise ValueError("File is too large (max 2MB)")

    # Process image
    image = Image.open(io.BytesIO(content))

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
    unique_filename = f"room_avatar_{room.name}_{uuid.uuid4().hex}.jpg"
    avatar_path = AVATARS_DIR / unique_filename

    image.save(avatar_path, "JPEG", quality=90)

    # Update room
    old_avatar = room.avatar_url
    room.avatar_url = f"/api/avatars/{unique_filename}"
    await session.commit()

    logger.info(f"🖼️ {current_user.username} updated avatar for room {room_name}")

    # Create system message
    system_message = Message(
        content=f"{current_user.username} changed the room avatar",
        sender_id=current_user.id,
        room=room_name,
        message_type="system.avatar_changed",
    )
    session.add(system_message)
    await session.commit()
    await session.refresh(system_message)

    # Broadcast system message
    await sio.emit(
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
    await sio.emit(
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
    await session.commit()
    await session.refresh(new_room)

    # Add target user as member (this will emit the necessary signals)
    # Add the other user to the room
    other_member = RoomMember(room_id=new_room.id, user_id=target_user.id)
    session.add(other_member)
    await session.commit()

    logger.info(
        f"💬 DM created between {current_user.username} and {target_user.username}"
    )

    # Emit room key rotation signal for E2EE setup
    await sio.emit(
        "room_key_rotation_needed",
        {
            "room_name": new_room.name,
            "new_member_id": target_user.id,
            "new_member_username": target_user.username,
        },
    )

    # Emit room membership changed signal
    await sio.emit(
        "room_membership_changed",
        {
            "action": "added",
            "room_name": new_room.name,
            "username": target_user.username,
            "added_by": current_user.username,
        },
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
        content=f"{current_user.username} changed the room name to '{new_name}'",
        sender_id=current_user.id,
        room=room_name,
        message_type="system.name_changed",
    )
    session.add(system_message)
    await session.commit()
    await session.refresh(system_message)

    # Broadcast system message
    await sio.emit(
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
    await sio.emit(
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
            "online_users": len(active_users),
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
        "online_users": len(active_users),
        "total_call_time": 0,  # TODO: Implement call time tracking
    }

    logger.info(f"✅ Stats computed: {stats}")
    return stats


# Add new endpoint for voice memo upload
@api.post("/upload-voice-memo")
@handle_errors
async def upload_voice_memo(
    room: str,
    file: UploadFile = File(...),
    current_user: User = Depends(get_current_user),
):
    """Upload a voice memo"""

    # Generate unique filename
    file_extension = file.filename.split(".")[-1] if "." in file.filename else "webm"
    unique_filename = f"{uuid.uuid4()}.{file_extension}"
    encrypted_filename = f"{unique_filename}.enc"
    file_path = VOICE_MEMOS_DIR / encrypted_filename

    content = await file.read()

    # Voice memos arrive ALREADY ENCRYPTED from client (E2EE)
    # Just save the encrypted content as-is
    async with aiofiles.open(file_path, "wb") as f:
        await f.write(content)
    logger.info(f"🔐 Voice memo uploaded (E2EE): {current_user.username} → {room}")

    return {
        "filename": encrypted_filename,
        "url": f"/api/voice-memos/{encrypted_filename}",
        "size": len(content),
    }


# Add endpoint to serve voice memos
@api.get("/voice-memos/{filename}")
@handle_errors
async def get_voice_memo(filename: str):
    """Serve a voice memo file (encrypted)"""
    file_path = VOICE_MEMOS_DIR / filename

    if not file_path.exists():
        FileNotFoundError(f"Voice memo '{filename}' not found")

    async with aiofiles.open(file_path, "rb") as f:
        encrypted_content = await f.read()

    # File is encrypted client-side (E2EE), return as-is
    # Client will decrypt with room key
    content = encrypted_content

    from fastapi.responses import Response

    return Response(content=content, media_type="audio/webm")


@api.get("/all-users-status")
@handle_errors
async def get_all_users_status(
    current_user: User = Depends(get_current_user),
    session: AsyncSession = Depends(get_session),
):
    """Get all users with their online status"""

    result = await session.execute(select(User))
    all_users = result.scalars().all()

    online_user_ids = set(u["user_id"] for u in active_users.values())
    return [
        {
            "id": user.id,
            "username": user.username,
            "is_online": user.id in online_user_ids,
            "avatar_url": user.avatar_url,
            "last_login": (user.last_login or user.created_at).isoformat(),
        }
        for user in all_users
    ]


@api.get("/messages")
@limiter.limit(RATE_LIMITS["read_messages"])
@handle_errors
async def get_messages(
    request: Request,
    room: str = "general",
    limit: int = 25,
    before: int = None,
    current_user: User = Depends(get_current_user),
    session: AsyncSession = Depends(get_session),
):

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

    result = await session.execute(query)
    messages = result.scalars().all()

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
                "media_size": msg.media_size,
                "media_filename": msg.media_filename,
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
                    }
                    if msg.reply_to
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
    await session.commit()

    # The frontend will filter to only update sender's messages
    await sio.emit(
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

ALLOWED_REACTIONS = ["thumbs_up", "love", "laugh", "cry", "thumbs_down", "curious"]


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
        await sio.emit(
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
    await sio.emit(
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

    room_result = await session.execute(select(Room).where(Room.name == message.room))
    room = room_result.scalar_one_or_none()

    # Check ownership
    if message.sender_id != current_user.id:
        raise PermissionError("Only the message sender can edit this message")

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
    await sio.emit(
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
    content = await file.read()
    image = Image.open(io.BytesIO(content))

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
):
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
    content = await file.read()
    file_size = len(content)

    # Validate file size
    if file_size > MAX_FILE_SIZE_BYTES:
        raise ValueError(
            f"File is too large ({file_size} bytes). Max size: {MAX_FILE_SIZE_BYTES} bytes"
        )

    # Generate unique filename
    file_extension = mimetypes.guess_extension(file_type) or ".bin"
    unique_filename = f"{uuid.uuid4().hex}{file_extension}"
    encrypted_filename = f"{unique_filename}.enc"
    file_path = MEDIA_DIR / encrypted_filename

    # Save encrypted file as-is (client will decrypt)
    async with aiofiles.open(file_path, "wb") as f:
        await f.write(content)

    # Handle thumbnail if provided
    thumbnail_url = None
    if thumbnail:
        thumbnail_content = await thumbnail.read()
        thumbnail_filename = f"thumb_{unique_filename}.enc"
        thumbnail_path = MEDIA_DIR / thumbnail_filename

        async with aiofiles.open(thumbnail_path, "wb") as f:
            await f.write(thumbnail_content)

        thumbnail_url = f"/api/media/{thumbnail_filename}"

    logger.info(
        f"🔐 Media uploaded (E2EE): {current_user.username} → {room}"
        + (f" with thumbnail" if thumbnail else "")
    )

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
async def get_media(filename: str):
    """Serve an encrypted media file"""
    file_path = MEDIA_DIR / filename

    if not file_path.exists():
        raise FileNotFoundError(f"Media file '{filename}' not found")

    # Read encrypted file
    async with aiofiles.open(file_path, "rb") as f:
        encrypted_content = await f.read()

    # File is encrypted client-side (E2EE), return as-is
    # Client will decrypt with room key
    content = encrypted_content

    # Determine mime type from filename (remove .enc extension)
    original_filename = filename.replace(".enc", "")
    mime_type = mimetypes.guess_type(original_filename)[0] or "application/octet-stream"

    # Return encrypted content (client decrypts)
    from fastapi.responses import Response

    return Response(content=content, media_type=mime_type)


# Add endpoint to serve avatars
@api.get("/avatars/{filename}")
@handle_errors
async def get_avatar(filename: str):
    """Serve an avatar file"""
    file_path = AVATARS_DIR / filename

    if not file_path.exists():
        raise FileNotFoundError(f"Avatar file '{filename}' not found")

    return FileResponse(file_path, media_type="image/jpeg")


# Socket.IO events
@sio.event
async def connect(sid, environ, auth):
    logger.debug(f"🔌 Client attempting connection: {sid}")
    if not auth or "token" not in auth:
        logger.warning(f"❌ Connection rejected (no auth): {sid}")
        return False
    logger.debug(f"✅ Connection accepted: {sid}")
    return True


@sio.event
async def disconnect(sid):
    user_data = active_users.pop(sid, None)
    if user_data:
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

            # Get all users from database
            all_users_list = await get_all_users_status(session=session)

        await sio.emit("users_updated", {"users": all_users_list})
        logger.info(f"👋 {username} went offline ({len(active_users)} users online)")
    else:
        logger.debug(f"🔌 Client disconnected: {sid} (no user data)")


@sio.event
async def user_connected(sid, data):
    username = data.get("username")
    user_id = data.get("user_id")

    logger.debug(f"📥 join_room: {username} (sid: {sid})")

    active_users[sid] = {"username": username, "user_id": user_id}

    # Get all users from database
    from database import async_session_maker

    async with async_session_maker() as session:
        all_users_list = await get_all_users_status(session=session)

    await sio.emit("users_updated", {"users": all_users_list})
    logger.info(f"✅ {username} came online ({len(active_users)} users online)")


@sio.event
async def send_message(sid, data):
    user_data = active_users.get(sid)
    if not user_data:
        logger.warning(f"❌ User not found for sid: {sid}")
        return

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

        if room and room.slow_mode_enabled:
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
                        await sio.emit(
                            "slow_mode_limit",
                            {
                                "room": room_name,
                                "remaining_seconds": remaining,
                                "interval": room.slow_mode_interval,
                            },
                            room=sid,
                        )
                        return

                # Update last message time
                user_last_message_time[user_room_key] = datetime.now(timezone.utc)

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
    media_filename = data.get("media_filename")
    mentioned_user_ids = data.get("mentioned_user_ids", [])
    reply_to_message_id = data.get("reply_to_message_id")
    thread_id = data.get("thread_id")  # Thread support
    room_name = data.get("room", "general")
    client_message_id = data.get("client_message_id")
    poll_metadata = data.get("poll_metadata")

    # Messages arrive ALREADY ENCRYPTED from client (E2EE)
    # no server-side encryption/decryption needed

    async with async_session_maker() as session:

        reply_to_data = None
        if reply_to_message_id:
            reply_result = await session.execute(
                select(Message)
                .options(selectinload(Message.sender))
                .where(Message.id == reply_to_message_id)
            )
            reply_msg = reply_result.scalar_one_or_none()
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
            media_filename=media_filename,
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

        delivered_to_users = []  # Track who it was delivered to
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

                if is_online:
                    receipt = MessageReceipt(
                        message_id=msg.id, user_id=member.user_id, status="delivered"
                    )
                    session.add(receipt)
                    delivered_to_users.append(
                        {"user_id": user.id, "username": user.username}
                    )

            await session.commit()

        # Broadcast to all clients in this room
        await sio.emit(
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
                "media_filename": media_filename,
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
                "status": "sent",
                "reactions": {},
                "thread_id": thread_id,  # Thread support
                "poll_data": msg.poll_data if message_type == "poll" else None,
            },
        )

        # Notify sender about delivery receipts
        if delivered_to_users:
            await sio.emit(
                "message_delivered",
                {
                    "message_id": msg.id,
                    "delivered_to": delivered_to_users,
                    "timestamp": datetime.now(timezone.utc).isoformat(),
                },
                room=sid,
            )  # Only to sender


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

        if message.sender_id != current_user.id:
            raise HTTPException(status_code=403, detail="Not your message")

        room_result = await session.execute(
            select(Room).where(Room.name == message.room)
        )
        room = room_result.scalar_one_or_none()

        deleted_content = "[This message was deleted]"

        # Mark as deleted
        message.content = deleted_content
        message.message_type = "deleted"
        message.edited_at = datetime.now(timezone.utc)
        message.is_edited = False  # Not "edited", it's "deleted"

        # Clear media URLs if any
        message.voice_memo_url = None
        message.voice_memo_duration = None
        message.media_url = None
        message.media_thumbnail_url = None
        message.media_width = None
        message.media_height = None
        message.media_pages = None
        message.media_size = None
        message.media_filename = None

        await session.commit()
        await session.refresh(message)
        await session.refresh(message, ["sender"])

        logger.info(f"🗑️  {current_user.username} deleted message {message_id}")

        # Broadcast deletion via Socket.IO
        await sio.emit(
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
    await sio.emit(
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
        select(Message).where(Message.id == message_id)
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
        .options(selectinload(Message.sender), selectinload(Message.reply_to))
        .where(Message.thread_id == message_id)
        .order_by(Message.timestamp.asc())
        .limit(limit)
    )

    if before:
        query = query.where(Message.id < before)

    result = await session.execute(query)
    thread_messages = result.scalars().all()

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
                if msg.reply_to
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
            "media_pages": msg.media_pages,
            "edited_at": msg.edited_at.isoformat() if msg.edited_at else None,
            "is_edited": msg.is_edited,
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


@sio.event
async def poll_vote(sid, data):
    """Handle poll voting"""
    user_data = active_users.get(sid)
    if not user_data:
        logger.warning(f"❌ User not found for sid: {sid}")
        return

    room_name = data.get("room")
    poll_id = message_id = data.get("pollId")
    option_indices = data.get("optionIndices", [])
    user_id = data.get("userId")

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

        # Broadcast updated votes to all users in the room
        await sio.emit("poll_vote_update", {"pollId": poll_id, "votes": votes})

        logger.debug(f"✅ Poll vote recorded for message {message_id}")


@sio.event
async def typing(sid, data):
    """Handle typing indicator"""
    room = data.get("room")
    username = data.get("username")
    is_typing = data.get("is_typing", False)

    logger.debug(
        f"{'⌨️' if is_typing else '⏸️'} {username} {'typing' if is_typing else 'stopped'} in {room}"
    )

    # Broadcast to all users in the room except sender
    await sio.emit(
        "user_typing",
        {"room": room, "username": username, "is_typing": is_typing},
        skip_sid=sid,
    )


# WebRTC signaling (keeping existing)
@sio.event
async def call_user(sid, data):
    target_username = data.get("target_username")
    target_sid = None
    for s, u in active_users.items():
        if u["username"] == target_username:
            target_sid = s
            break

    if target_sid:
        caller = active_users[sid]["username"]
        logger.info(f"📞 {caller} calling {target_username}")
        await sio.emit(
            "incoming_call",
            {
                "from_sid": sid,
                "from_username": active_users[sid]["username"],
                "signal": data.get("signal"),
            },
            room=target_sid,
        )
    else:
        logger.warning(f"❌ Cannot call {target_username} - user not online")
        await sio.emit("call_failed", {"reason": "User is not online"}, room=sid)


@sio.event
async def accept_call(sid, data):
    target_sid = data.get("target_sid")
    logger.debug(
        f"📞 Call accepted by {active_users.get(sid, {}).get('username', 'unknown')}"
    )
    await sio.emit(
        "call_accepted",
        {"signal": data.get("signal"), "from_sid": sid},
        room=target_sid,
    )


@sio.event
async def call_declined(sid, data):
    target_sid = data.get("target_sid")
    username = data.get("username")
    logger.info(f"📞 {username} declined call")

    await sio.emit("call_declined", {"username": username}, room=target_sid)


@sio.event
async def call_timeout(sid, data):
    """Handle call timeout from caller side"""
    target_username = data.get("target_username")

    # Find target user's SID
    target_sid = None
    for s, u in active_users.items():
        if u["username"] == target_username:
            target_sid = s
            break

    if target_sid:
        caller = active_users.get(sid, {}).get("username", "Unknown")
        logger.info(f"⏱️ Call timeout: {caller} → {target_username}")

        # Notify receiver to stop ringing
        await sio.emit("call_missed", {"username": caller}, room=target_sid)


@sio.event
async def call_missed(sid, data):
    """Handle missed call and send notification message"""
    from_username = data.get("from_username")
    to_username = data.get("to_username")
    from_sid = data.get("from_sid")

    logger.info(f"📞 Missed call: {from_username} → {to_username}")

    if from_sid:
        await sio.emit("call_missed", {"username": to_username}, room=from_sid)

    from database import async_session_maker

    async with async_session_maker() as session:
        from_user_result = await session.execute(
            select(User).where(User.username == from_username)
        )
        to_user_result = await session.execute(
            select(User).where(User.username == to_username)
        )

        from_user = from_user_result.scalar_one_or_none()
        to_user = to_user_result.scalar_one_or_none()

        if not from_user or not to_user:
            return

        dm_name = f"dm_{min(from_user.id, to_user.id)}_{max(from_user.id, to_user.id)}"
        room_result = await session.execute(
            select(Room).options(selectinload(Room.members)).where(Room.name == dm_name)
        )
        room = room_result.scalar_one_or_none()

        if not room:
            # Create DM room if doesn't exist
            room = Room(name=dm_name, room_type="dm", created_by=from_user.id)
            session.add(room)
            await session.flush()

            session.add(RoomMember(room_id=room.id, user_id=from_user.id))
            session.add(RoomMember(room_id=room.id, user_id=to_user.id))
            await session.commit()
            await session.refresh(room)

        # Create missed call message
        missed_call_msg = Message(
            content=f"📞 Missed call from {from_username}",
            sender_id=from_user.id,
            room=dm_name,
            message_type="system.missed_call",
        )
        session.add(missed_call_msg)
        await session.commit()
        await session.refresh(missed_call_msg)
        await session.refresh(missed_call_msg, ["sender"])

        # Update room's last message
        room.last_message_id = missed_call_msg.id
        await session.commit()

        # Broadcast the missed call message
        await sio.emit(
            "new_message",
            {
                "id": missed_call_msg.id,
                "username": from_username,
                "sender_username": from_username,
                "content": missed_call_msg.content,
                "timestamp": missed_call_msg.timestamp.isoformat(),
                "sender_id": from_user.id,
                "room": {
                    "name": room.name,
                    "display_name": room.display_name or room.name,
                    "room_type": room.room_type,
                    "avatar_url": room.avatar_url,
                    "member_user_ids": [member.user_id for member in room.members],
                },
                "message_type": "system.missed_call",
            },
        )


@sio.event
async def call_ended(sid, data):
    """Notify specific user that call ended"""
    target_sid = data.get("target_sid")

    if target_sid:
        logger.info(f"📴 Call ended - notifying {target_sid}")
        await sio.emit("call_ended", room=target_sid)
    else:
        logger.warning("❌ call_ended: No target_sid provided")


@sio.event
async def join_call(sid, data):
    room_name = data.get("roomName")
    username = data.get("username")
    user_id = data.get("userId")
    is_video = data.get("isVideo", False)

    logger.info(f"📞 {username} joining call in {room_name}")

    if room_name not in active_calls:
        active_calls[room_name] = {}

    active_calls[room_name][user_id] = {
        "username": username,
        "sid": sid,
        "is_video": is_video,
    }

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
    await sio.emit(
        "call_status",
        {
            "roomName": room_name,
            "active": True,
            "participantCount": len(active_calls[room_name]),
        },
        room=room_name,
    )

    logger.info(
        f"✅ {username} joined call ({len(active_calls[room_name])} participants)"
    )


@sio.event
async def send_call_signal(sid, data):
    target_user_id = data.get("targetUserId")
    signal = data.get("signal")
    from_user_id = data.get("userId")

    logger.debug(f"📡 Signal from {from_user_id} to {target_user_id}")

    # Find the target user's socket ID
    for room_name, users in active_calls.items():
        if target_user_id in users:
            target_sid = users[target_user_id]["sid"]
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


@sio.event
async def leave_call(sid, data):
    room_name = data.get("roomName")
    user_id = data.get("userId")

    logger.info(f"📴 User {user_id} leaving call in {room_name}")

    if room_name in active_calls and user_id in active_calls[room_name]:
        username = active_calls[room_name][user_id]["username"]
        del active_calls[room_name][user_id]

        # Notify others
        await sio.emit(
            "user_left_call",
            {"userId": user_id, "username": username},
            room=f"call_{room_name}",
        )

        await sio.leave_room(sid, f"call_{room_name}")

        # Update call status
        if active_calls[room_name]:
            await sio.emit(
                "call_status",
                {
                    "roomName": room_name,
                    "active": True,
                    "participantCount": len(active_calls[room_name]),
                },
                room=room_name,
            )
        else:
            # No one left, call ended
            del active_calls[room_name]
            await sio.emit(
                "call_status",
                {"roomName": room_name, "active": False, "participantCount": 0},
                room=room_name,
            )

        logger.info(f"✅ {username} left call")


# ==================== LINK PREVIEW ====================


@api.get("/link-preview")
@handle_errors
async def get_link_preview(url: str):
    """Fetch link preview metadata from a URL"""
    import httpx
    from bs4 import BeautifulSoup
    from urllib.parse import urlparse

    try:
        logger.debug(f"🔗 Fetching link preview for: {url}")

        import re

        # Special handling for X/Twitter links
        if "twitter.com" in url or "x.com" in url:
            logger.debug(f"🐦 Detected Twitter/X link, using microlink API")

            async with httpx.AsyncClient(timeout=10.0) as client:
                try:
                    # Use microlink.io API for Twitter previews (free tier)
                    microlink_url = f"https://api.microlink.io?url={url}"
                    response = await client.get(microlink_url)

                    if response.status_code == 200:
                        data = response.json()

                        if data.get("status") == "success" and "data" in data:
                            preview_data = data["data"]

                            # Extract image URL (handle both dict and string formats)
                            image = None
                            if isinstance(preview_data.get("image"), dict):
                                image = preview_data["image"].get("url")
                            elif isinstance(preview_data.get("image"), str):
                                image = preview_data["image"]

                            result = {
                                "title": preview_data.get("title", "Twitter Post"),
                                "description": preview_data.get("description", "")[
                                    :200
                                ],
                                "image": image,
                                "siteName": "X (formerly Twitter)",
                                "url": url,
                            }

                            logger.debug(
                                f"✅ Microlink result: title={result['title'][:50]}, image={bool(result['image'])}"
                            )
                            return result
                except Exception as e:
                    logger.warning(
                        f"Microlink API failed for Twitter: {e}, falling back to standard scraping"
                    )

        # Fetch the URL with a timeout
        async with httpx.AsyncClient(timeout=10.0, follow_redirects=True) as client:
            response = await client.get(
                url,
                headers={
                    "User-Agent": "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120.0.0.0 Safari/537.36",
                    "Accept": "text/html,application/xhtml+xml,application/xml;q=0.9,image/webp,*/*;q=0.8",
                    "Accept-Language": "en-US,en;q=0.9",
                    "Accept-Encoding": "gzip, deflate",
                    "DNT": "1",
                    "Connection": "keep-alive",
                    "Upgrade-Insecure-Requests": "1",
                },
            )
            response.raise_for_status()

            # Parse HTML
            soup = BeautifulSoup(response.text, "html.parser")

            # Extract metadata
            def get_meta_content(property_name, name_attr="property"):
                tag = soup.find("meta", attrs={name_attr: property_name})
                if not tag:
                    tag = soup.find("meta", attrs={"name": property_name})
                return tag.get("content") if tag else None

            # Try multiple image sources
            image = (
                get_meta_content("og:image")
                or get_meta_content("twitter:image")
                or get_meta_content("twitter:image:src")
            )

            # Try multiple title sources
            title = (
                get_meta_content("og:title")
                or get_meta_content("twitter:title")
                or (soup.find("title") and soup.find("title").string)
                or url
            )

            # Try multiple description sources
            description = (
                get_meta_content("og:description")
                or get_meta_content("twitter:description")
                or get_meta_content("description")
            )

            site_name = get_meta_content("og:site_name")
            if not site_name:
                site_name = urlparse(url).hostname

            result = {
                "title": title.strip() if title else url,
                "description": description.strip()[:200] if description else "",
                "image": image,
                "siteName": site_name,
                "url": url,
            }

            logger.debug(
                f"✅ Link preview result: title={result['title'][:50]}, image={bool(image)}"
            )
            return result

    except Exception as e:
        logger.warning(f"❌ Failed to fetch link preview for {url}: {e}")
        raise HTTPException(status_code=400, detail="Failed to fetch link preview")


app.include_router(api)

sio_app = socketio.ASGIApp(sio, app)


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

    uvicorn.run(socket_app, host="0.0.0.0", port=8000, log_level="warning")
