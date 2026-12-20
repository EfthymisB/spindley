"""Create an email-bound invitation from a trusted shell with an owner DATABASE_URL."""
import argparse
import asyncio
import hashlib
import re
import secrets
from datetime import datetime, timedelta, timezone

from sqlalchemy import delete, func
from models import Invitation


def digest(code):
    return hashlib.sha256(code.strip().encode()).hexdigest()


def normalize(email):
    email = email.strip().casefold()
    if len(email) > 100 or not re.fullmatch(r"[^@\s]+@[^@\s]+\.[^@\s]+", email):
        raise ValueError("Invalid email address")
    return email


async def issue(session, email, hours=24):
    email = normalize(email)
    code = secrets.token_urlsafe(32)
    await session.execute(delete(Invitation).where(
        (Invitation.email == email) | (Invitation.expires <= func.now())
    ))
    session.add(Invitation(digest=digest(code), email=email,
                           expires=datetime.now(timezone.utc) + timedelta(hours=hours)))
    await session.commit()
    return code


async def consume(session, email, code):
    # One transaction consumes the invitation and creates the account.
    result = await session.execute(delete(Invitation).where(
        Invitation.email == normalize(email), Invitation.digest == digest(code),
        Invitation.expires > func.now()
    ))
    return result.rowcount == 1


async def main():
    from database import async_session_maker, engine
    parser = argparse.ArgumentParser()
    parser.add_argument("email")
    parser.add_argument("--hours", type=int, default=24, choices=range(1, 169), metavar="1-168")
    args = parser.parse_args()
    async with async_session_maker() as session:
        print(await issue(session, args.email, args.hours))
    await engine.dispose()


if __name__ == "__main__":
    asyncio.run(main())
