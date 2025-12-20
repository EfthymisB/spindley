from cryptography.fernet import Fernet
import os
import base64

# Feature flag - set to False during development
ENCRYPTION_ENABLED = os.getenv("ENABLE_ENCRYPTION", "false").lower() == "true"

# Generate or load encryption key
# FIXME:In production, store this in environment variable or secure key management
ENCRYPTION_KEY = os.getenv("ENCRYPTION_KEY")

if ENCRYPTION_ENABLED:
    if not ENCRYPTION_KEY:
        # Generate a key - SAVE THIS SOMEWHERE SAFE!
        key = Fernet.generate_key()
        print("=" * 60)
        print("GENERATED NEW ENCRYPTION KEY - SAVE THIS!")
        print(f"ENCRYPTION_KEY={key.decode()}")
        print("=" * 60)
        cipher = Fernet(key)
    else:
        cipher = Fernet(ENCRYPTION_KEY.encode())
else:
    cipher = None


def encrypt_message(content: str) -> str:
    """Encrypt message content if encryption is enabled"""
    if not ENCRYPTION_ENABLED or not cipher:
        return content

    try:
        encrypted = cipher.encrypt(content.encode("utf-8"))
        return base64.b64encode(encrypted).decode("utf-8")
    except Exception as e:
        print(f"Encryption error: {e}")
        return content


def decrypt_message(encrypted_content: str) -> str:
    """Decrypt message content if encryption is enabled"""
    if not ENCRYPTION_ENABLED or not cipher:
        return encrypted_content

    try:
        decoded = base64.b64decode(encrypted_content.encode("utf-8"))
        decrypted = cipher.decrypt(decoded)
        return decrypted.decode("utf-8")
    except Exception as e:
        print(f"Decryption error: {e}")
        return encrypted_content


def get_encryption_status() -> dict:
    """Return encryption status for debugging"""
    return {"enabled": ENCRYPTION_ENABLED, "key_configured": ENCRYPTION_KEY is not None}
