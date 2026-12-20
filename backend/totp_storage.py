"""Authenticated storage for TOTP seeds. Keep the key outside the database."""
import os
import re
from cryptography.fernet import Fernet, InvalidToken

key = os.environ["TOTP_ENCRYPTION_KEY"]
if key in {os.getenv("ENCRYPTION_KEY"), os.getenv("SECRET_KEY")}:
    raise RuntimeError("Use a dedicated TOTP_ENCRYPTION_KEY")
cipher = Fernet(key.encode())


def seal(user_id, seed):
    if not re.fullmatch("[A-Z2-7]{32}", seed):
        raise RuntimeError("Unexpected TOTP seed format")
    return "v1." + cipher.encrypt(f"{user_id}:{seed}".encode()).decode()


def unseal(user_id, stored):
    try:
        if not stored or not stored.startswith("v1."):
            raise InvalidToken()
        owner, seed = cipher.decrypt(stored[3:].encode()).decode().split(":", 1)
        if owner != str(user_id):
            raise InvalidToken()
        return seed
    except (ValueError, InvalidToken):
        raise RuntimeError("Cannot decrypt TOTP data. Check the migration and key.") from None
