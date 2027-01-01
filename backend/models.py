from sqlalchemy import (
    Column,
    Integer,
    String,
    DateTime,
    ForeignKey,
    Boolean,
    LargeBinary,
    Text,
    UniqueConstraint,
    or_,
)
from sqlalchemy.dialects.postgresql import ARRAY, JSONB
from sqlalchemy.ext.declarative import declarative_base
from sqlalchemy.ext.mutable import MutableDict
from sqlalchemy.orm import relationship
from datetime import datetime, timezone

Base = declarative_base()

from enum import Enum


class MessageStatus(str, Enum):
    SENDING = "sending"  # Client side only (optimistic update)
    SENT = "sent"  # Received by server
    DELIVERED = "delivered"  # Delivered to at least one recipient
    READ = "read"  # Read by at least one recipient


class MessageReceipt(Base):
    __tablename__ = "message_receipts"
    id = Column(Integer, primary_key=True, index=True)
    message_id = Column(
        Integer, ForeignKey("messages.id", ondelete="CASCADE"), index=True
    )
    user_id = Column(Integer, ForeignKey("users.id"), index=True)
    status = Column(String(20), default="delivered")  # delivered or read
    timestamp = Column(
        DateTime(timezone=True), default=lambda: datetime.now(timezone.utc)
    )

    __table_args__ = (
        # Unique constraint: one receipt per user per message
        UniqueConstraint("message_id", "user_id", name="uix_message_user"),
    )

    message = relationship("Message", back_populates="receipts")
    user = relationship("User")


class User(Base):
    __tablename__ = "users"
    id = Column(Integer, primary_key=True, index=True)
    username = Column(String(50), unique=True, nullable=False, index=True)
    display_name = Column(String(50), nullable=True)  # Shown instead of the username, which never changes
    status = Column(String(20), nullable=False, default="available", server_default="available")
    # Who sees when they are online: 'everyone', 'shared' (rooms and direct chats they wrote in) or 'nobody'
    presence = Column(String(10), nullable=False, default="everyone", server_default="everyone")
    email = Column(String(100), unique=True, nullable=False)
    hashed_password = Column(String(255), nullable=False)
    created_at = Column(
        DateTime(timezone=True), default=lambda: datetime.now(timezone.utc)
    )
    last_login = Column(DateTime(timezone=True), nullable=True)
    avatar_url = Column(String(255), nullable=True)
    is_admin = Column(Boolean, default=False)
    ban = Column(String(10), nullable=True)  # 'soft' can only read, 'full' cannot sign in
    reset_token = Column(String(100), nullable=True)  # Digest of the code for a new password
    reset_token_expires = Column(DateTime, nullable=True)
    messages = relationship("Message", back_populates="sender")
    public_key = Column(Text, nullable=True)

    # E2EE Key Recovery (Private key encrypted with master key)
    encrypted_private_key = Column(Text, nullable=True)
    key_version = Column(Integer, default=1)  # For future key rotation
    key_created_at = Column(DateTime(timezone=True), nullable=True)

    # 2FA / TOTP
    totp_secret = Column(Text, nullable=True)  # encrypted by the application
    totp_enabled = Column(Boolean, default=False)

    @property
    def shown_name(self):
        return self.display_name or self.username


class LoginChallenge(Base):
    __tablename__ = "login_challenges"
    user_id = Column(Integer, ForeignKey("users.id", ondelete="CASCADE"), primary_key=True)
    nonce = Column(String(32), nullable=True)
    last_step = Column(Integer, nullable=True)


class Message(Base):
    __tablename__ = "messages"
    id = Column(Integer, primary_key=True, index=True)
    content = Column(Text, nullable=False)
    sender_id = Column(Integer, ForeignKey("users.id"))
    room = Column(String(50), default="general")
    timestamp = Column(
        DateTime(timezone=True), default=lambda: datetime.now(timezone.utc), index=True
    )
    # 'text', 'voice_memo', 'image', 'video', 'document'
    message_type = Column(String(50), default="text")
    encryption_version = Column(Integer, default=1)

    # Media fields
    voice_memo_url = Column(String(255), nullable=True)
    voice_memo_duration = Column(Integer, nullable=True)
    media_url = Column(String(255), nullable=True)
    media_thumbnail_url = Column(String(255), nullable=True)
    media_width = Column(Integer, nullable=True)
    media_height = Column(Integer, nullable=True)
    media_size = Column(Integer, nullable=True)  # file size in bytes
    media_filename = Column(String(255), nullable=True)  # Readable: only GIFs and older app versions
    encrypted_filename = Column(Text, nullable=True)
    media_pages = Column(Integer, nullable=True)  # for pdf, txt, etc
    album_id = Column(String(36), nullable=True)  # The same for files that were sent together
    # The sender's device made this smaller version of the original
    media_compressed = Column(Boolean, nullable=False, default=False, server_default="false")

    # Mentions and replies
    mentioned_user_ids = Column(Text, nullable=True)  # comma-separated user IDs
    reply_to_message_id = Column(Integer, ForeignKey("messages.id"), nullable=True)

    # Thread support
    thread_id = Column(
        Integer, nullable=True
    )  # ID of the parent message that started this thread
    is_thread_parent = Column(
        Boolean, default=False
    )  # True if this message has a thread
    thread_reply_count = Column(Integer, default=0)  # Number of replies in the thread
    thread_last_reply_at = Column(
        DateTime(timezone=True), nullable=True
    )  # When the last reply was sent

    # Edit tracking
    edited_at = Column(DateTime(timezone=True), nullable=True)
    is_edited = Column(Boolean, default=False)

    # Poll data (unencrypted) - stores votes and metadata
    # Format: {"votes": {"0": [user_id1, user_id2], "1": [user_id3]}, "expires_at": "ISO timestamp", "allow_multiple": bool}
    poll_data = Column(MutableDict.as_mutable(JSONB), nullable=True)

    sender = relationship("User", back_populates="messages")
    reply_to = relationship(
        "Message", remote_side=[id], foreign_keys=[reply_to_message_id]
    )
    receipts = relationship(
        "MessageReceipt", back_populates="message", cascade="all, delete-orphan"
    )
    reactions = relationship(
        "MessageReaction", back_populates="message", cascade="all, delete-orphan"
    )


# Key rotations and calls that came and went are not something to read
COUNTS_AS_UNREAD = or_(
    Message.message_type.is_(None),
    Message.message_type.not_like("system.%"),
    Message.message_type == "system.missed_call",
)


class Room(Base):
    """Chat rooms for group chats and DMs"""

    __tablename__ = "rooms"
    id = Column(Integer, primary_key=True, index=True)
    name = Column(String(100), nullable=False)
    display_name = Column(String(100), nullable=True)
    room_type = Column(String(20), nullable=False)  # 'group', 'dm'
    created_by = Column(Integer, ForeignKey("users.id"))
    created_at = Column(
        DateTime(timezone=True), default=lambda: datetime.now(timezone.utc)
    )
    last_message_id = Column(
        Integer, ForeignKey("messages.id", ondelete="SET NULL"), nullable=True
    )
    slow_mode_enabled = Column(Boolean, default=False)
    slow_mode_interval = Column(Integer, default=5)
    avatar_url = Column(String(255), nullable=True)
    encrypted_keys = Column(Text, nullable=True)

    last_message = relationship(
        "Message", foreign_keys=[last_message_id], post_update=True
    )
    members = relationship(
        "RoomMember", back_populates="room", cascade="all, delete-orphan"
    )
    creator = relationship("User", foreign_keys=[created_by])


class RoomMember(Base):
    """Track room membership"""

    __tablename__ = "room_members"
    id = Column(Integer, primary_key=True, index=True)
    room_id = Column(
        Integer, ForeignKey("rooms.id", ondelete="CASCADE"), nullable=False
    )
    user_id = Column(Integer, ForeignKey("users.id"), nullable=False)
    joined_at = Column(
        DateTime(timezone=True), default=lambda: datetime.now(timezone.utc)
    )
    last_read_message_id = Column(
        Integer, ForeignKey("messages.id", ondelete="SET NULL"), nullable=True
    )

    notifications_muted = Column(Boolean, default=False)
    background = Column(String(30), nullable=True)  # Chat background, for this member only

    room = relationship("Room", back_populates="members")
    user = relationship("User")


class MessageReaction(Base):
    """Track reactions to messages"""

    __tablename__ = "message_reactions"
    id = Column(Integer, primary_key=True, index=True)
    message_id = Column(
        Integer,
        ForeignKey("messages.id", ondelete="CASCADE"),
        nullable=False,
        index=True,
    )
    user_id = Column(Integer, ForeignKey("users.id"), nullable=False, index=True)
    reaction_type = Column(String(50), nullable=False)
    created_at = Column(
        DateTime(timezone=True), default=lambda: datetime.now(timezone.utc)
    )

    # Relationships
    message = relationship("Message", back_populates="reactions")
    user = relationship("User")

    # Unique constraint: one reaction type per user per message
    __table_args__ = (
        UniqueConstraint(
            "message_id", "user_id", "reaction_type", name="uix_message_user_reaction"
        ),
    )


class MessageStar(Base):
    """Messages a person saved for later. Only they can see them."""

    __tablename__ = "message_stars"
    message_id = Column(
        Integer, ForeignKey("messages.id", ondelete="CASCADE"), primary_key=True
    )
    user_id = Column(Integer, ForeignKey("users.id"), primary_key=True, index=True)


class Feedback(Base):
    """Bug reports and suggestions for the owner of this server. Not end-to-end encrypted."""

    __tablename__ = "feedback"
    id = Column(Integer, primary_key=True)
    user_id = Column(Integer, ForeignKey("users.id"), nullable=False, index=True)
    kind = Column(String(10), nullable=False)  # bug or feature
    text = Column(Text, nullable=False)
    images = Column(ARRAY(LargeBinary), nullable=False)  # JPEG
    state = Column(String(10), nullable=False, default="todo", server_default="todo")  # or done, discarded
    created_at = Column(DateTime(timezone=True), nullable=False, default=lambda: datetime.now(timezone.utc))


class Attachment(Base):
    __tablename__ = "attachments"
    url = Column(String(255), primary_key=True)
    room_id = Column(Integer, ForeignKey("rooms.id", ondelete="CASCADE"), nullable=False)
    uploader_id = Column(Integer, ForeignKey("users.id"), nullable=False, index=True)
    byte_size = Column(Integer, nullable=False)
    created_at = Column(DateTime(timezone=True), nullable=False, default=lambda: datetime.now(timezone.utc))


class LoginSession(Base):
    __tablename__ = "login_sessions"
    id = Column(String(32), primary_key=True)
    user_id = Column(Integer, ForeignKey("users.id", ondelete="CASCADE"), nullable=False, index=True)
    expires = Column(DateTime(timezone=True), nullable=False, index=True)


class PushDevice(Base):
    __tablename__ = "push_devices"
    session_id = Column(String(32), ForeignKey("login_sessions.id", ondelete="CASCADE"), primary_key=True)
    token = Column(String(2048), nullable=False, unique=True)
    sound = Column(Boolean, nullable=False)
    previews = Column(Boolean, nullable=False, server_default="false")  # The app can open sealed previews


class Invitation(Base):
    __tablename__ = "invitations"
    digest = Column(String(64), primary_key=True)
    email = Column(String(100), nullable=False)
    expires = Column(DateTime(timezone=True), nullable=False, index=True)
