import base64
import os

from cryptography.fernet import Fernet

from logger import logger

ENCRYPTION_ENABLED = os.getenv("ENABLE_ENCRYPTION") == "true"
ENCRYPTION_KEY = os.getenv("ENCRYPTION_KEY")

if ENCRYPTION_ENABLED:
    cipher = Fernet(ENCRYPTION_KEY.encode())
else:
    cipher = None


def is_encryption_enabled() -> bool:
    return ENCRYPTION_ENABLED


def get_encryption_status() -> dict:
    """Return encryption status for debugging"""
    return {"enabled": ENCRYPTION_ENABLED, "key_configured": ENCRYPTION_KEY is not None}


def encrypt_message(content: str) -> str:
    """Encrypt message content if encryption is enabled"""
    if not is_encryption_enabled():
        return content

    try:
        encrypted = cipher.encrypt(content.encode("utf-8"))
        return base64.b64encode(encrypted).decode("utf-8")
    except Exception as e:
        logger.error(f"Encryption error: {e}")
        return content


def decrypt_message(encrypted_content: str) -> str:
    """Decrypt message content if encryption is enabled"""
    if not is_encryption_enabled():
        return encrypted_content

    try:
        decoded = base64.b64decode(encrypted_content.encode("utf-8"))
        decrypted = cipher.decrypt(decoded)
        return decrypted.decode("utf-8")
    except Exception as e:
        logger.error(f"Decryption error: {e}")
        return encrypted_content


def encrypt_file(file_data: bytes) -> bytes:
    """Encrypt file data"""
    return cipher.encrypt(file_data)


def decrypt_file(encrypted_data: bytes) -> bytes:
    """Decrypt file data"""
    return cipher.decrypt(encrypted_data)
