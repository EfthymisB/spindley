import os

from datetime import datetime, timedelta
from typing import Optional
import jwt
from jwt import InvalidTokenError as JWTError
from passlib.context import CryptContext
from fastapi import Depends, HTTPException
from fastapi import Request
from sqlalchemy.ext.asyncio import AsyncSession
from sqlalchemy import select, func
from models import LoginSession, User
from database import get_session

SECRET_KEY = os.getenv("SECRET_KEY")
if not SECRET_KEY:
    raise ValueError("SECRET_KEY environment variable must be set")
if len(SECRET_KEY) < 32:
    raise ValueError("SECRET_KEY must be at least 32 characters")

ALGORITHM = "HS256"
ACCESS_TOKEN_EXPIRE_MINUTES = 60 * 24

pwd_context = CryptContext(schemes=["bcrypt"], deprecated="auto")
SECURE_COOKIE = os.getenv("DEV_MODE") != "true"
SESSION_COOKIE = "__Host-chat" if SECURE_COOKIE else "chat_dev"

SOFT_BANNED = "An administrator has restricted your account. You can only read."
# Someone with a soft ban can still read, leave rooms, look after their account and send feedback
SOFT_BAN_ALLOWS = {"/api" + path for path in (
    "/logout", "/push/device", "/push/read", "/push/mute", "/feedback", "/link-preview",
    "/messages/mark-read", "/messages/{message_id}/star",
    "/rooms/dm", "/rooms/{room_name}/keys", "/rooms/{room_name}/leave", "/rooms/{room_name}/toggle-mute",
    "/rooms/{room_name}/background", "/messages/{room_name}/mark_read",
    "/users/me/password", "/users/me/public-key", "/users/me/encrypted-private-key",
    "/users/me/totp/setup", "/users/me/totp/enable", "/users/me/totp/disable",
)}


def session_cookie(request: Request):
    return request.cookies.get(SESSION_COOKIE)



def verify_password(plain_password, hashed_password):
    return validate_password(plain_password) and pwd_context.verify(
        plain_password, hashed_password
    )


def get_password_hash(password):
    if len(password) < 12:
        raise ValueError("Use at least 12 characters")
    if not validate_password(password):
        raise ValueError("Password is too long (max 72 bytes)")
    return pwd_context.hash(password)


def validate_password(password: str):
    """Validate password meets requirements"""
    if len(password) < 6:
        raise ValueError("Password must be at least 6 characters")
    if len(password.encode("utf-8")) > 72:
        raise ValueError("Password is too long (max 72 bytes)")
    return True


def create_access_token(data: dict, expires_delta: Optional[timedelta] = None):
    to_encode = data.copy()
    if expires_delta:
        expire = datetime.utcnow() + expires_delta
    else:
        expire = datetime.utcnow() + timedelta(minutes=15)
    to_encode.update({"exp": expire, "session_version": 2})
    encoded_jwt = jwt.encode(to_encode, SECRET_KEY, algorithm=ALGORITHM)
    return encoded_jwt


def decode_session(token, purpose="access"):
    try:
        if not isinstance(token, str) or len(token) > 4096:
            raise JWTError()
        claims = jwt.decode(token, SECRET_KEY, algorithms=[ALGORITHM],
                            options={"require": ["exp", "sub"]})
        if claims.get("purpose") != purpose or claims.get("session_version") != 2:
            raise JWTError()
        return claims
    except (JWTError, ValueError, TypeError):
        raise HTTPException(401, "Invalid or expired session")


async def get_current_user(
    token: str = Depends(session_cookie), session: AsyncSession = Depends(get_session),
    request: Request = None,
):
    claims = decode_session(token)
    user = await session.scalar(
        select(User).join(LoginSession, LoginSession.user_id == User.id).where(
            User.username == claims["sub"],
            LoginSession.id == claims.get("jti"),
            LoginSession.expires > func.now(),
        )
    )
    if not user or user.ban == "full" or (user.totp_enabled and claims.get("mfa") is not True):
        raise HTTPException(401, "Sign in again")
    if (user.ban == "soft" and request and request.method not in {"GET", "HEAD"}
            and request.scope["route"].path not in SOFT_BAN_ALLOWS):
        raise HTTPException(403, SOFT_BANNED)
    return user
