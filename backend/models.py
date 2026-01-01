from sqlalchemy import (
    Column,
    Integer,
    String,
    DateTime,
    ForeignKey,
    Boolean,
    Text,
    UniqueConstraint,
)
from sqlalchemy.ext.declarative import declarative_base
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
    message_id = Column(Integer, ForeignKey("messages.id"), index=True)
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
    email = Column(String(100), unique=True, nullable=False)
    hashed_password = Column(String(255), nullable=False)
    created_at = Column(
        DateTime(timezone=True), default=lambda: datetime.now(timezone.utc)
    )
    last_login = Column(DateTime(timezone=True), nullable=True)
    avatar_url = Column(String(255), nullable=True)
    is_admin = Column(Boolean, default=False)
    reset_token = Column(String(100), nullable=True)
    reset_token_expires = Column(DateTime, nullable=True)
    messages = relationship("Message", back_populates="sender")
    read_receipts = relationship("ReadReceipt", back_populates="user")
    public_key = Column(Text, nullable=True)

    # E2EE Key Recovery (Private key encrypted with master key)
    encrypted_private_key = Column(Text, nullable=True)
    key_version = Column(Integer, default=1)  # For future key rotation
    key_created_at = Column(DateTime(timezone=True), nullable=True)

    # 2FA / TOTP
    totp_secret = Column(String(32), nullable=True)  # Base32 encoded TOTP secret
    totp_enabled = Column(Boolean, default=False)


class Message(Base):
    __tablename__ = "messages"
    id = Column(Integer, primary_key=True, index=True)
    content = Column(Text, nullable=False)
    sender_id = Column(Integer, ForeignKey("users.id"))
    room = Column(String(50), default="general")
    timestamp = Column(
        DateTime(timezone=True), default=lambda: datetime.now(timezone.utc), index=True
    )
    # 'text', 'voice_memo', 'image', 'video'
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
    media_filename = Column(String(255), nullable=True)

    # Mentions and replies
    mentioned_user_ids = Column(Text, nullable=True)  # comma-separated user IDs
    reply_to_message_id = Column(Integer, ForeignKey("messages.id"), nullable=True)

    # Edit tracking
    edited_at = Column(DateTime(timezone=True), nullable=True)
    is_edited = Column(Boolean, default=False)

    sender = relationship("User", back_populates="messages")
    read_receipts = relationship("ReadReceipt", back_populates="message")
    reply_to = relationship(
        "Message", remote_side=[id], foreign_keys=[reply_to_message_id]
    )
    receipts = relationship(
        "MessageReceipt", back_populates="message", cascade="all, delete-orphan"
    )
    reactions = relationship(
        "MessageReaction", back_populates="message", cascade="all, delete-orphan"
    )


class ReadReceipt(Base):
    """Track which messages each user has read"""

    __tablename__ = "read_receipts"
    id = Column(Integer, primary_key=True, index=True)
    user_id = Column(Integer, ForeignKey("users.id"), nullable=False)
    message_id = Column(
        Integer, ForeignKey("messages.id", ondelete="CASCADE"), nullable=False
    )
    read_at = Column(
        DateTime(timezone=True), default=lambda: datetime.now(timezone.utc)
    )

    user = relationship("User", back_populates="read_receipts")
    message = relationship("Message", back_populates="read_receipts")

    # __table_args__ = (
    #     # Ensure a user can only mark a message as read once
    #     {"sqlite_autoincrement": True},
    # )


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
    last_message_id = Column(Integer, ForeignKey("messages.id"), nullable=True)
    slow_mode_enabled = Column(Boolean, default=False)
    slow_mode_interval = Column(Integer, default=5)
    avatar_url = Column(String(255), nullable=True)
    encrypted_keys = Column(Text, nullable=True)

    last_message = relationship(
        "Message", foreign_keys=[last_message_id], post_update=True
    )
    members = relationship("RoomMember", back_populates="room")
    creator = relationship("User", foreign_keys=[created_by])


class RoomMember(Base):
    """Track room membership"""

    __tablename__ = "room_members"
    id = Column(Integer, primary_key=True, index=True)
    room_id = Column(Integer, ForeignKey("rooms.id"), nullable=False)
    user_id = Column(Integer, ForeignKey("users.id"), nullable=False)
    joined_at = Column(DateTime(timezone=True), default=datetime.now(timezone.utc))
    last_read_message_id = Column(Integer, ForeignKey("messages.id"), nullable=True)

    notifications_muted = Column(Boolean, default=False)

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
