import os
from cryptography.fernet import Fernet, MultiFernet

ENCRYPTION_ENABLED = os.getenv("ENABLE_ENCRYPTION") == "true"
ENCRYPTION_KEY = os.getenv("ENCRYPTION_KEY")

if ENCRYPTION_ENABLED:
    keys = [Fernet(ENCRYPTION_KEY.encode())]
    if os.getenv("LEGACY_ENCRYPTION_KEY"):
        keys.append(Fernet(os.environ["LEGACY_ENCRYPTION_KEY"].encode()))
    cipher = MultiFernet(keys)
else:
    cipher = None


def is_encryption_enabled() -> bool:
    return ENCRYPTION_ENABLED


def encrypt_file(file_data: bytes) -> bytes:
    """Encrypt file data (media only)"""
    if not is_encryption_enabled():
        return file_data
    return cipher.encrypt(file_data)


def decrypt_file(encrypted_data: bytes) -> bytes:
    """Decrypt file data (media only)"""
    if not is_encryption_enabled():
        return encrypted_data
    return cipher.decrypt(encrypted_data)
