"""Write .env.development with new secrets and print the SQL that creates its database.

Usage: python create_dev_env.py | psql -U postgres
"""
import re
import secrets
from pathlib import Path

from cryptography.fernet import Fernet

folder = Path(__file__).resolve().parent
password = secrets.token_hex(24)
values = {
    "DATABASE_URL": f"postgresql+asyncpg://spindley_dev:{password}@127.0.0.1:5432/spindley_dev",
    "SECRET_KEY": secrets.token_hex(48),
    "ENCRYPTION_KEY": Fernet.generate_key().decode(),
    "TOTP_ENCRYPTION_KEY": Fernet.generate_key().decode(),
}
text = (folder / ".env.example").read_text(encoding="utf-8")
for name, value in values.items():
    text, count = re.subn(f"^{name}=$", f"{name}={value}", text, flags=re.M)
    assert count == 1, name
# "x" refuses to replace existing settings.
with open(folder / ".env.development", "x", encoding="utf-8") as config:
    config.write(text)
print(f"CREATE ROLE spindley_dev LOGIN PASSWORD '{password}';")
print("CREATE DATABASE spindley_dev OWNER spindley_dev;")
