"""Run directly with the backend venv. Requires PostgreSQL tools on PATH."""
import asyncio
import base64
import hashlib
import hmac
import io
import json
import os
import secrets
import socket
import subprocess
import tempfile
import threading
import time
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path
from unittest.mock import AsyncMock, patch

import httpx
import pyotp
from cryptography.fernet import Fernet
from cryptography.hazmat.primitives.ciphers.aead import AESGCM
from sqlalchemy import select, text


class Site(BaseHTTPRequestHandler):
    PNG = base64.b64decode("iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR4nGNgYGD4DwABBAEAwS2OUAAAAABJRU5ErkJggg==")

    def do_GET(self):
        if self.path == "/away":
            self.send_response(302)
            self.send_header("Location", f"http://127.0.0.2:{self.server.server_port}/")
            self.end_headers()
            return
        image = self.path == "/pic.png"
        body = self.PNG if image else (b'<html><head><title>Plain</title><meta property="og:title" content=" A  page ">'
                                       b'<meta property="og:image" content="/pic.png"></head></html>')
        self.send_response(200)
        self.send_header("Content-Type", "image/png" if image else "text/html; charset=utf-8")
        self.end_headers()
        self.wfile.write(body)

    def log_message(self, *args):
        pass


async def previews(request, token):
    import main
    import link_preview
    site = ThreadingHTTPServer(("127.0.0.1", 0), Site)
    # A working page on an address that is not allowed, for the redirect
    other = ThreadingHTTPServer(("127.0.0.2", site.server_port), Site)
    for server in site, other:
        threading.Thread(target=server.serve_forever, daemon=True).start()
    page = f"http://127.0.0.1:{site.server_port}"
    body = {"json": {"url": page + "/"}}
    await request("POST", "link-preview", token, 404, **body)  # off by default
    main.LINK_PREVIEWS = True
    await request("POST", "link-preview", None, 401, **body)
    await request("POST", "link-preview", token, 404, **body)  # the server's own machine
    try:
        with patch.object(link_preview, "PORTS", {"http": site.server_port}), \
             patch.object(link_preview, "allowed", lambda ip: str(ip) == "127.0.0.1"):
            found = await request("POST", "link-preview", token, **body)
            assert found["title"] == "A page" and found["image"].startswith("data:image/png;base64,"), found
            for url in ["/away", "ftp://127.0.0.1/", "http://localhost:{port}/", "http://u@127.0.0.1:{port}/",
                        "http://127.0.0.1:1/"]:
                url = url.format(port=site.server_port)
                await request("POST", "link-preview", token, 404, json={"url": page + url if url[0] == "/" else url})
    finally:
        main.LINK_PREVIEWS = False
        site.shutdown()
        other.shutdown()


async def presence(main, request, ta, tb, dm, dm_key):
    """What alice learns about bob, who is online, by his choice. They only have a direct chat."""
    async def seen():
        person = next(u for u in await request("GET", "all-users-status", ta) if u["username"] == "bob")
        [room] = [r for r in (await request("GET", "rooms", ta))["rooms"] if r["name"] == dm]
        member = next(m for m in (await request("GET", f"rooms/{dm}/members", ta))["members"] if m["username"] == "bob")
        stats = await request("GET", "stats/activity", ta)
        # Every place says the same
        assert person["is_online"] == room["has_online_members"] == member["is_online"] == (stats["online_users"] == 2)
        assert person["is_online"] or (person["last_login"], person["status"]) == (None, "available")
        return person["is_online"]

    async def choose(choice):
        with patch.object(main.sio, "emit", new_callable=AsyncMock) as emit:
            await request("PUT", "users/me", tb, json={"presence": choice, "status": "dnd"})
            lists = {c.kwargs["to"]: {u["username"]: u for u in c.args[1]["users"]}
                     for c in emit.await_args_list if c.args[0] == "users_updated"}
        assert set(lists) == {"a", "b"} and lists["b"]["bob"]["is_online"]  # He still sees himself
        assert lists["a"]["bob"]["is_online"] == await seen()
        assert "presence" not in lists["a"]["bob"]  # Nor that he hides
        return await seen()

    async def delivered():
        with patch.object(main.sio, "emit", new_callable=AsyncMock) as emit:
            await main.send_message("a", {"room": dm, "content": "opaque", "key_version": dm_key})
            [status] = {c.args[1]["status"] for c in emit.await_args_list if c.args[0] == "new_message"}
            return status == "delivered"

    async def back():
        """The messages that alice hears about when bob's connection comes back"""
        with patch.object(main.sio, "emit", new_callable=AsyncMock) as emit:
            await main.user_connected("b", {})
            told = [(c.kwargs["to"], c.args[1]["message_ids"]) for c in emit.await_args_list if c.args[0] == "message_delivered"]
        return sorted(id for to, ids in told for id in ids if to == "a")

    async def statuses(count):
        return [m["status"] for m in (await request("GET", f"messages?room={dm}", ta))["messages"][-count:]]

    await request("PUT", "users/me", tb, 422, json={"presence": "friends"})
    assert await seen() and await delivered()
    assert not await choose("nobody") and not await delivered()
    assert (await request("GET", "users/me", tb))["presence"] == "nobody"
    # Writing to someone does not show whether they are online, until they answer
    assert not await choose("shared")
    await main.send_message("b", {"room": dm, "content": "opaque", "key_version": dm_key})
    assert await seen() and await choose("shared")
    assert await choose("everyone")
    await request("PUT", "users/me", tb, json={"status": "available"})

    # What was sent while bob was away is delivered when he comes back, not only what follows
    await back()
    bob = main.active_users.pop("b")
    assert not await delivered() and not await delivered() and await statuses(2) == ["sent", "sent"]
    main.active_users["b"] = bob
    async with main.async_session_maker() as db:
        await db.execute(main.update(main.User).where(main.User.username == "bob").values(presence="nobody"))
        await db.commit()
    assert not await back() and await statuses(2) == ["sent", "sent"]  # It would show that he is online
    async with main.async_session_maker() as db:
        await db.execute(main.update(main.User).where(main.User.username == "bob").values(presence="everyone"))
        await db.commit()
    assert len(await back()) >= 2 and await delivered() and await statuses(3) == ["delivered"] * 3
    assert not await back()  # Once


async def albums(main, request, ta, tb, dm, dm_key):
    """Files sent together count once for slow mode and make one sound"""
    async def history():
        return (await request("GET", f"messages?room={dm}&limit=100", tb))["messages"]

    async def slow(enabled):
        async with main.async_session_maker() as db:
            await db.execute(main.update(main.Room).where(main.Room.name == dm).values(
                slow_mode_enabled=enabled, slow_mode_interval=600, created_by=2))
            await db.commit()

    async def send(album, count):
        before = len(await history())
        with patch.object(main.push, "dispatch") as dispatch:
            for _ in range(count):
                await main.send_message("a", {"room": dm, "content": "image", "message_type": "image",
                                              "key_version": dm_key, "album_id": album})
        quiet = [c.kwargs["quiet"] for c in dispatch.call_args_list]
        sent = (await history())[before:]
        assert len(sent) == len(quiet) and all(m["album_id"] == album for m in sent)
        return quiet

    for invalid in (5, "", "x" * 37):
        assert await send(invalid, 1) == []
    assert await send(None, 2) == [False, False]
    assert await send("first", 3) == [False, True, True]
    await slow(True)
    main.user_last_message_time.clear()
    assert await send("second", 12) == [False] + [True] * 9  # No way around slow mode
    assert await send("third", 2) == [] and await send(None, 1) == []
    await slow(False)
    main.user_last_message_time.clear()

    # A reply that arrives quotes the photo like one that is loaded, with where the photo is
    with patch.object(main.sio, "emit", new_callable=AsyncMock) as emit:
        await main.send_message("a", {"room": dm, "content": "opaque", "key_version": dm_key,
                                      "reply_to_message_id": (await history())[-1]["id"]})
        arrived = [c.args[1]["reply_to"] for c in emit.await_args_list if c.args[0] == "new_message"]
    loaded = (await history())[-1]["reply_to"]
    assert "media_thumbnail_url" in loaded and arrived and all(quote == loaded for quote in arrived)


async def notification_buttons(main, request, ta, tb, dm, dm_key):
    """Bob answers, reads and mutes from a notification. A reply that fails leaves the message unread"""
    async def history():
        return (await request("GET", f"messages?room={dm}", ta))["messages"]

    async def unread():
        return next(r["unread_count"] for r in (await request("GET", "rooms", tb))["rooms"] if r["name"] == dm)

    async def written():
        await main.send_message("a", {"room": dm, "content": "opaque", "key_version": dm_key})
        return (await history())[-1]["id"]

    with patch.object(main.sio, "emit", new_callable=AsyncMock) as emit:
        reply = {"room": dm, "message_id": await written(), "content": "answer", "key_version": dm_key}
        before = await unread()
        assert before
        emit.reset_mock()
        for action in ("reply", "read", "mute"):
            await request("POST", f"push/{action}", None, 401, json=reply)
            await request("POST", f"push/{action}", tb, 409 if action == "reply" else 403, json={**reply, "room": "private"})
        await request("POST", "push/reply", tb, 409, json={**reply, "key_version": "stale"})
        assert await unread() == before and not emit.called
        await request("POST", "push/reply", tb, json=reply)
        assert await unread() == 0
        assert emit.called and all(c.kwargs.get("to") for c in emit.await_args_list)  # Nothing goes to everybody
        last = (await history())[-1]
        assert (last["content"], last["sender_username"]) == ("answer", "bob"), last
        newer = await written()
        await request("POST", "push/read", tb, json=reply)
        assert await unread() == 1  # Only up to the message in the notification
        await request("POST", "push/read", tb, json={"room": dm, "message_id": newer})
        assert await unread() == 0
        for _ in range(2):  # Muting twice does not unmute
            assert (await request("POST", "push/mute", tb, json=reply))["muted"]
        assert not (await request("POST", f"rooms/{dm}/toggle-mute", tb))["muted"]


async def settings(main, request, register, password, ta, tb):
    """Profile, password, 2FA and feedback of bob. Alice becomes the administrator."""
    main.limiter.enabled = False
    try:
        async def bob():
            return next(u for u in await request("GET", "all-users-status", ta) if u["username"] == "bob")

        await request("PUT", "users/me", expected=401, json={"display_name": "x"})
        with patch.object(main.sio, "emit", new_callable=AsyncMock) as emit:
            await request("PUT", "users/me", tb, json={"display_name": "  Bobby  B ", "status": "dnd"})
            assert ((await bob())["display_name"], (await bob())["status"]) == ("Bobby B", "dnd")
            # Nobody can look like somebody else
            await request("PUT", "users/me", ta, 400, json={"display_name": "BOB"})
            await request("PUT", "users/me", ta, 400, json={"display_name": "bobby b"})
            await request("PUT", "users/me", ta, 400, json={"display_name": "\uff22ob"})
            await request("PUT", "users/me", ta, 400, json={"display_name": "bob\u200b"})
            await request("PUT", "users/me", ta, 400, json={"display_name": "x" * 51})
            await request("PUT", "users/me", ta, 422, json={"status": "invisible"})
            await request("PUT", "users/me", tb, json={"display_name": "Bobby"})
            await register("BOBBY", 400)
            await request("PUT", "users/me", tb, json={"display_name": "", "status": "available"})
            assert (await bob())["display_name"] == "bob"

        async def sign_in(secret, expected=200):
            return await request("POST", "token", expected=expected, data={"username": "bob", "password": secret})

        # A new password and "other devices" end the other sessions only
        other = (await sign_in(password))["_cookie"]
        new = secrets.token_urlsafe(16)
        await request("POST", "users/me/password", tb, 403, json={"password": "wrong password", "new_password": new})
        await request("POST", "users/me/password", tb, 400, json={"password": password, "new_password": "short"})
        await request("GET", "users/me", other)
        await request("POST", "users/me/password", tb, json={"password": password, "new_password": new})
        await request("GET", "users/me", other, 401)
        await request("GET", "users/me", tb)
        await sign_in(password, 401)
        other = (await sign_in(new))["_cookie"]
        await request("POST", "logout?other_devices=true", tb)
        await request("GET", "users/me", other, 401)
        await request("GET", "users/me", tb)

        # 2FA can be turned off and moved to another authenticator
        async def next_code():
            async with main.async_session_maker() as db:
                (await db.get(main.LoginChallenge, 2)).last_step -= 1
                await db.commit()
        old = (await request("POST", "users/me/totp/setup", tb))["secret"]
        tb = (await request("POST", "users/me/totp/enable", tb, json={"token": pyotp.TOTP(old).now()}))["_cookie"]
        await next_code()
        await request("POST", "users/me/totp/disable", tb, 403, json={"password": new})
        await request("POST", "users/me/totp/disable", tb, 403, json={"password": "wrong password", "otp": pyotp.TOTP(old).now()})
        await request("POST", "users/me/password", tb, 403, json={"password": new, "new_password": password})
        await request("POST", "users/me/totp/disable", tb, json={"password": new, "otp": pyotp.TOTP(old).now()})
        assert not (await request("GET", "users/me", tb))["totp_enabled"]
        moved = (await request("POST", "users/me/totp/setup", tb))["secret"]
        assert moved != old
        tb = (await request("POST", "users/me/totp/enable", tb, json={"token": pyotp.TOTP(moved).now()}))["_cookie"]
        await next_code()
        await request("POST", "users/me/totp/disable", tb, json={"password": new, "otp": pyotp.TOTP(moved).now()})
        await request("POST", "users/me/password", tb, json={"password": new, "new_password": password})

        # Feedback: the pictures are made anew, and only the administrator reads it
        from PIL import Image
        picture = io.BytesIO()
        exif = Image.Exif()
        exif[0x010F] = "SecretCamera"
        Image.new("RGB", (2400, 1200), "red").save(picture, "JPEG", exif=exif)
        def files(count, content=picture.getvalue()):
            return [("images", ("a.jpg", content, "image/jpeg"))] * count
        async def send(kind, text="It broke", expected=200, **kwargs):
            return await request("POST", "feedback", tb, expected, data={"kind": kind, "text": text}, **kwargs)
        await send("other", expected=422)
        await send("bug", text="  ", expected=400)
        await send("bug", files=files(4), expected=400)
        await send("bug", files=files(1, b"<svg/>"), expected=400)
        await send("bug", files=files(3))
        for _ in range(9):
            await send("bug")
        await send("bug", expected=429)
        await send("feature")
        await request("GET", "feedback", tb, 403)
        await request("GET", "feedback/1/images/0", tb, 403)
        await request("GET", "feedback", ta, 403)
        async with main.async_session_maker() as db:
            (await db.get(main.User, 1)).is_admin = True
            await db.commit()
        received = await request("GET", "feedback", ta)
        assert [entry["kind"] for entry in received] == ["feature"] + ["bug"] * 10
        assert received[-1]["images"] == 3 and received[-1]["username"] == "bob"
        # Only the administrator marks it, and what is still to do comes first
        latest = received[0]["id"]
        assert {entry["state"] for entry in received} == {"todo"}
        await request("PUT", f"feedback/{latest}", tb, 403, json={"state": "done"})
        await request("PUT", f"feedback/{latest}", ta, 422, json={"state": "other"})
        await request("PUT", "feedback/999", ta, 404, json={"state": "done"})
        await request("PUT", f"feedback/{latest}", ta, json={"state": "done"})
        marked = (await request("GET", "feedback", ta))[-1]
        assert (marked["id"], marked["state"]) == (latest, "done")
        path = f"/feedback/{received[-1]['id']}/images/"
        assert (await request("GET", path[1:] + "3", ta, 404))["detail"]
        async with main.async_session_maker() as db:
            stored = (await db.get(main.Feedback, received[-1]["id"])).images[2]
        assert Image.open(io.BytesIO(stored)).size == (1920, 960) and b"SecretCamera" not in stored
    finally:
        main.limiter.enabled = True
    return tb


async def management(main, request, register, connect, password, ta, tb):
    """Alice, the administrator, manages carol"""
    from cryptography.hazmat.primitives import hashes, serialization
    from cryptography.hazmat.primitives.asymmetric import padding, rsa
    main.limiter.enabled = False
    try:
        carol = await register("carol")
        tc, uid = carol["_cookie"], carol["user_id"]
        path = f"admin/users/{uid}"

        async def act(action, expected=200, token=ta, target=path, secret=password):
            return await request("POST", target, token, expected, json={"action": action, "password": secret})

        async def sign_in(expected=200, secret=password):
            return await request("POST", "token", expected=expected, data={"username": "carol", "password": secret})

        async def account():
            return next(u for u in (await request("GET", "admin/users", ta))["users"] if u["id"] == uid)

        async def next_code(user_id):
            async with main.async_session_maker() as db:
                (await db.get(main.LoginChallenge, user_id)).last_step -= 1
                await db.commit()

        # Only for administrators
        await request("GET", "admin/users", expected=401)
        await request("GET", "admin/users", tb, 403)
        await request("GET", "admin/stats", tb, 403)
        await request("POST", "admin/invitations", tb, 403, json={"email": "x@test.invalid"})
        await request("DELETE", "admin/invitations/x", tb, 403)
        for action in ("sign_out", "ban", "reset_account", "make_admin"):
            await act(action, 403, tc)
        assert not (await account())["is_admin"]

        # Invitations
        await request("POST", "admin/invitations", ta, 400, json={"email": "Carol@test.invalid"})
        await request("POST", "admin/invitations", ta, 400, json={"email": "nobody"})
        code = (await request("POST", "admin/invitations", ta, json={"email": "Dave@test.invalid"}))["code"]
        [invited] = [i for i in (await request("GET", "admin/users", ta))["invitations"] if i["email"] == "dave@test.invalid"]
        assert code not in str(invited)
        await request("DELETE", "admin/invitations/" + invited["id"], ta)
        await request("POST", "register", expected=403, json=dict(
            username="dave", email="dave@test.invalid", password=password, invitation=code))

        # Rights over others need the password, and nobody can act on themselves or on an administrator
        await act("make_admin", 403, secret="wrong password")
        await act("ban", 400, target="admin/users/1")
        await act("remove_admin", 400, target="admin/users/1")
        await act("ban", 404, target="admin/users/999")
        await act("make_admin")
        await act("remove_admin", token=tc, target="admin/users/1")
        await act("ban", 403)
        await act("make_admin", token=tc, target="admin/users/1")
        for action in ("ban", "soft_ban", "sign_out", "reset_password", "reset_account"):
            await act(action, 400)
        await act("remove_admin")
        await request("GET", "admin/users", tc, 403)

        with patch.object(main.sio, "emit", new_callable=AsyncMock) as emit, \
             patch.multiple(main.sio, enter_room=AsyncMock(), leave_room=AsyncMock()), \
             patch.object(main.sio, "disconnect", new_callable=AsyncMock) as disconnect:
            assert await connect("c", tc, uid) and await connect("a1", ta) and await connect("b1", tb, 2)
            # A soft ban leaves only reading, also on devices that are already connected
            await request("POST", "rooms", ta, json=dict(name="banned", room_type="group", member_ids=[uid]))
            await main.join_call("c", {"roomName": "banned"})
            await main.call_user("b1", {"target_username": "carol"})
            assert main.active_calls["banned"] and main.direct_calls == {"b1": {"c"}}
            await act("soft_ban")
            assert not main.active_calls and not main.direct_calls
            assert {"soft_ban", "call_revoked", "call_ended"} <= {
                c.args[0] for c in emit.await_args_list if c.kwargs.get("to") == "c"}
            with patch.object(main, "require_member", side_effect=AssertionError("Not refused")):
                for event in (main.send_message, main.typing, main.poll_vote, main.join_call, main.call_user):
                    assert await event("c", {"room": "banned", "roomName": "banned", "target_username": "bob"}) is False
            await main.call_user("b1", {"target_username": "carol"})
            assert not main.direct_calls
            await request("GET", "messages?room=banned", tc)
            await request("PUT", "rooms/banned/background", tc, json={"background": "sea"})
            await request("POST", "rooms", tc, 403, json=dict(name="other", room_type="group", member_ids=[]))
            await request("POST", "rooms/dm", tc, 403, json={"target_user_id": 1})
            await request("PUT", "users/me", tc, 403, json={"display_name": "x"})
            await request("PUT", "messages/1", tc, 403, json={"new_content": "x", "key_version": "x"})
            await request("POST", "messages/1/reactions/x", tc, 403)
            await request("DELETE", "messages/1", tc, 403)
            files = {"file": ("a.webm", b"x", "audio/webm")}
            await request("POST", "upload-voice-memo?room=banned", tc, 403, files=files)
            await act("lift_ban")
            assert await main.join_call("c", {"roomName": "banned"})
            await main.leave_call("c", {"roomName": "banned"})

            # A full ban ends every session, and only someone who knows the password learns about it
            await act("ban")
            disconnect.assert_awaited_once_with("c")
            await request("GET", "users/me", tc, 401)
            assert "banned" in (await sign_in(403))["detail"]
            await sign_in(401, "wrong password")
            await act("lift_ban")
            tc = (await sign_in())["_cookie"]
            await act("sign_out")
            await request("GET", "users/me", tc, 401)
            for sid in ("c", "a1", "b1"):
                await main.disconnect(sid)

        async def start(code, expected=200):
            return await request("POST", "password-reset/start", expected=expected, json={"code": code})

        async def finish(code, proof="", expected=200, new="a new password"):
            return await request("POST", "password-reset", expected=expected,
                                 json={"code": code, "new_password": new, "proof": proof})

        # A new password needs the recovery phrase, which opens the private key
        tc = (await sign_in())["_cookie"]
        private = rsa.generate_private_key(65537, 2048)
        public = base64.b64encode(private.public_key().public_bytes(
            serialization.Encoding.DER, serialization.PublicFormat.SubjectPublicKeyInfo)).decode()
        await request("POST", "users/me/public-key", tc, json={"public_key": public})
        await act("reset_password", 400)  # Nothing to confirm it with
        await request("POST", "users/me/encrypted-private-key", tc, json={"encrypted_private_key": "sealed"})
        await act("reset_password", 403, secret="wrong password")
        await request("GET", "users/me", tc)
        stale = (await act("reset_password"))["code"]
        code = (await act("reset_password"))["code"]
        await request("GET", "users/me", tc, 401)
        await sign_in(401)
        assert (await account())["reset_pending"] and code not in str(await account())
        await start(stale, 403)
        await finish(code, expected=403)
        started = await start(code)
        assert started["username"] == "carol" and started["encrypted_private_key"] == "sealed"
        await finish(code, "wrong", 403)
        proof = private.decrypt(base64.b64decode(started["challenge"]), padding.OAEP(
            padding.MGF1(hashes.SHA256()), hashes.SHA256(), None)).decode()
        await finish(code, proof, 400, new="short")
        await act("ban")
        assert "banned" in (await finish(code, proof, 403))["detail"]
        await act("lift_ban")
        await finish(code, proof, 403)  # The ban also ended the reset that was under way
        proof = private.decrypt(base64.b64decode((await start(code))["challenge"]), padding.OAEP(
            padding.MGF1(hashes.SHA256()), hashes.SHA256(), None)).decode()
        tc = (await finish(code, proof))["_cookie"]
        await request("GET", "users/me", tc)
        await start(code, 403)
        password_now = "a new password"
        await sign_in(secret=password_now)

        # With two-factor authentication, it needs a code from the authenticator
        seed = pyotp.TOTP((await request("POST", "users/me/totp/setup", tc))["secret"])
        await request("POST", "users/me/totp/enable", tc, json={"token": seed.now()})
        code = (await act("reset_password"))["code"]
        assert await start(code) == {"username": "carol", "proof": "otp"}
        await finish(code, "", 403)
        await finish(code, seed.now(), 403)  # Used already
        await next_code(uid)
        await request("GET", "users/me", (await finish(code, seed.now()))["_cookie"])

        # A full reset starts again without 2FA and keys. An old code does not work.
        code = (await act("reset_account"))["code"]
        async with main.async_session_maker() as db:
            user = await db.get(main.User, uid)
            assert not any((user.totp_enabled, user.totp_secret, user.public_key, user.encrypted_private_key))
            user.reset_token_expires -= main.timedelta(hours=25)
            await db.commit()
        await start(code, 403)
        code = (await act("reset_account"))["code"]
        assert (await start(code))["proof"] is None
        tc = (await finish(code))["_cookie"]
        assert not (await request("GET", "users/me", tc))["has_key"]
        await request("POST", "users/me/public-key", tc, json={"public_key": public})
        await request("DELETE", "rooms/banned", ta)
    finally:
        main.limiter.enabled = True


async def exercise():
    import main
    from database import init_db, engine
    await init_db()
    async with httpx.AsyncClient(transport=httpx.ASGITransport(app=main.socket_app),
                                 base_url="http://localhost/api/") as api:
        api.headers.update({"Origin": "http://localhost", "X-Chat-Request": "1"})
        def headers(token):
            return {"Cookie": f"{main.SESSION_COOKIE}={token or ''}"}

        async def connect(sid, token, uid=1, origin="http://localhost"):
            return await main.connect(sid, {"HTTP_ORIGIN": origin, "HTTP_COOKIE": headers(token)["Cookie"]},
                                      {"userId": uid})

        async def request(method, path, token=None, expected=200, **kwargs):
            api.cookies.clear()
            res = await api.request(method, path, headers=headers(token), **kwargs)
            assert res.status_code == expected, (path, res.status_code, res.text[:150])
            result = res.json()
            if res.cookies.get(main.SESSION_COOKIE):
                assert "access_token" not in result
                assert "HttpOnly" in res.headers["set-cookie"]
                assert "samesite=strict" in res.headers["set-cookie"].lower()
                result["_cookie"] = res.cookies.get(main.SESSION_COOKIE)
            return result

        health = await api.get("health")
        assert health.headers["X-Content-Type-Options"] == "nosniff"
        assert "frame-ancestors 'none'" in health.headers["Content-Security-Policy"]
        assert "no-store" in health.headers["Cache-Control"]
        page = str(health.url.copy_with(path="/"))
        roadmap = await api.get(page + "system/roadmap.yaml")
        assert roadmap.headers["Cache-Control"] == "no-cache"
        if roadmap.status_code == 200:  # Only when the frontend is built
            again = await api.get(page + "system/roadmap.yaml", headers={"If-None-Match": roadmap.headers["ETag"]})
            assert again.status_code == 304 and again.headers["Cache-Control"] == "no-cache"
        assert "Cache-Control" not in (await api.get(page + "assets/index.js")).headers
        assert (await api.post("token", content=b"x" * 1048577)).status_code == 413
        async def chunks():
            yield b"x" * 1048576
            yield b"x"
        assert (await api.post("register", content=chunks())).status_code == 413
        async with main.async_session_maker() as db:
            code = await main.invitations.issue(db, "guest@test.invalid")
            assert not await main.invitations.consume(db, "other@test.invalid", code)
            assert await main.invitations.consume(db, "guest@test.invalid", code)
            await db.commit()
            assert not await main.invitations.consume(db, "guest@test.invalid", code)
            expired = await main.invitations.issue(db, "guest@test.invalid", -1)
            assert not await main.invitations.consume(db, "guest@test.invalid", expired)
        password = secrets.token_urlsafe(16)
        async def register(name, expected=200):
            async with main.async_session_maker() as db:
                invite = await main.invitations.issue(db, name+"@test.invalid")
            return await request("POST", "register", expected=expected,
                                 json=dict(username=name, email=name+"@test.invalid", password=password, invitation=invite))

        assert (await api.post("logout",headers={"Origin":"https://other.invalid"})).status_code == 403
        assert (await api.post("logout",headers={"X-Chat-Request":""})).status_code == 403
        await register("closed", 403)
        os.environ["ALLOW_REGISTRATION"] = "true"
        a, b = await register("alice"), await register("bob")
        ta, tb = a["_cookie"], b["_cookie"]
        await previews(request, ta)
        tb = await settings(main, request, register, password, ta, tb)
        await management(main, request, register, connect, password, ta, tb)
        await request("GET", "ice-servers", expected=401)
        assert await request("GET", "ice-servers", ta) == []
        with patch.dict(os.environ, TURN_SECRET="relay", TURN_URL="turn:relay.invalid:3478"):
            [relay] = await request("GET", "ice-servers", ta)
        assert relay["urls"] == "turn:relay.invalid:3478"
        expires, uid = relay["username"].split(":")
        assert uid == str(a["user_id"]) and 0 < int(expires) - time.time() <= 12 * 3600
        assert base64.b64decode(relay["credential"]) == hmac.new(
            b"relay", relay["username"].encode(), hashlib.sha1).digest()
        await request("POST", "users/me/encrypted-private-key", tb, json={"encrypted_private_key":"original"})
        await request("POST", "users/me/encrypted-private-key", tb, 403, json={"encrypted_private_key":"other"})
        await request("POST", "rooms", ta, json=dict(name="private", room_type="group", member_ids=[]))
        device = {"token": "test-registration-token-001", "sound": False}
        await request("PUT", "push/device", expected=401, json=device)
        await request("PUT", "push/device", ta, 503, json=device)
        with patch.dict(os.environ, SPINDLEY_FCM_CREDENTIALS="fixture-only"):
            await request("PUT", "push/device", ta, json=device)
            await request("PUT", "push/device", tb, json={**device, "token": "test-registration-token-002"})
            room = next(r for r in (await request("GET", "rooms", ta))["rooms"] if r["name"] == "private")
            async with main.async_session_maker() as db:
                assert not (await db.scalars(main.push.recipients(room["id"], 1))).all()
                [(target, unread)] = (await db.execute(main.push.recipients(room["id"], 2))).all()
                assert unread == 0
                message = {"sender": "Bob", "room": "private", "type": "text", "content": "ciphertext"}
                alert = main.push.payload(target, room["id"], message, 3)["message"]
                assert alert["token"] == device["token"]
                assert alert["data"] == {"route": room["push_route"]}
                assert alert["notification"] == {"title": "Spindley", "body": "New message"}
                assert alert["android"]["notification"]["channel_id"] == "messages_quiet"
                target.sound = True
                channels = [main.push.payload(target, room["id"], message, 3, quiet)["message"]["android"]["notification"]["channel_id"]
                            for quiet in (False, True)]
                assert channels == ["messages", "messages_quiet"]
                db.expunge(target)
            # An app that opens previews gets one that Google cannot read
            await request("PUT", "push/device", ta, json={**device, "previews": True})
            async with main.async_session_maker() as db:
                [target] = (await db.scalars(main.push.recipients(room["id"], 2))).all()
            for content in ("ciphertext", "x" * 5000):
                alert = main.push.payload(target, room["id"], {**message, "content": content}, 3)["message"]
                assert "notification" not in alert and "notification" not in alert["android"]
                assert set(alert["data"]) == {"route", "channel", "preview"} and len(json.dumps(alert["data"])) < 4096
                sealed = base64.b64decode(alert["data"]["preview"])
                opened = json.loads(AESGCM(base64.b64decode(room["push_key"])).decrypt(
                    sealed[:12], sealed[12:], room["push_route"].encode()))
                assert opened == {**message, "unread": 3, "content": content if content == "ciphertext" else None}
            assert room["push_key"] not in str(alert) and b"Bob" not in sealed
            await request("POST", "rooms/private/toggle-mute", ta)
            async with main.async_session_maker() as db:
                assert not (await db.scalars(main.push.recipients(room["id"], 2))).all()
            await request("POST", "rooms/private/toggle-mute", ta)
            await request("DELETE", "push/device", ta)
            await request("DELETE", "push/device", tb)
        await request("GET", "messages?room=private", tb, 403)
        await request("GET", "rooms/private/members", tb, 403)
        await request("POST", "rooms/private/keys", tb, 403, json={"encrypted_keys":{}})
        assert not await connect("bad", "invalid")
        assert not await connect("other", ta, 2)
        assert not await connect("wrong-origin", ta, origin="https://other.invalid")
        assert (await api.get("avatars/missing.jpg", headers=headers(None))).status_code == 401
        assert await connect("a", ta)
        assert await connect("b", tb, 2)
        with patch.object(main.sio, "emit", new_callable=AsyncMock) as emit:
            await main.user_connected("a", {"username":"bob","user_id":b["user_id"]})
            assert main.active_users["a"]["username"] == "alice"
            emit.reset_mock()
            await main.send_message("b", {"room":"private","content":"denied"})
            assert not emit.called
            await request("POST","rooms/private/keys",ta,json={"encrypted_keys":{"1":"test"}})
            key = (await request("GET","rooms/private/keys",ta))["key_version"]
            emit.reset_mock()
            await main.send_message("a", {"room":"private","content":"opaque","key_version":key})
            assert emit.await_args_list[0].kwargs["to"] == "a"
            history = await request("GET","messages?room=private",ta)
            assert len(history["messages"]) == 2
            message_id = history["messages"][-1]["id"]
            await request("GET", f"messages/{message_id}/receipts", tb, 403)
            await request("GET", f"messages/{message_id}/reactions", tb, 403)
            await request("PUT", f"messages/{message_id}", ta, 409,
                          json={"new_content":"updated","key_version":"stale"})
            await request("PUT", f"messages/{message_id}", ta,
                          json={"new_content":"updated","key_version":key})
            # A sent message reaches the other person's phone with its sender, text and unread count
            # Opening a direct chat has no effect for the other person until something is sent
            with patch.object(main.sio, "emit", new_callable=AsyncMock) as emitted:
                await request("POST", "rooms/dm", ta, json={"target_user_id": 2})
                emitted.assert_not_called()
            started = lambda rooms: [r["started"] for r in rooms["rooms"] if r["room_type"] == "dm"]
            dm = next(r["name"] for r in (await request("GET", "rooms", ta))["rooms"] if r["room_type"] == "dm")
            await request("POST", f"rooms/{dm}/keys", ta, json={"encrypted_keys": {"1": "test"}})
            dm_key = (await request("GET", f"rooms/{dm}/keys", ta))["key_version"]
            assert started(await request("GET", "rooms", tb)) == [False]  # The key alone does not count
            with (patch.dict(os.environ, SPINDLEY_FCM_CREDENTIALS="fixture-only"),
                  patch.object(main.push, "_authorize", return_value=("project", "access")),
                  patch.object(main.push, "_send", new_callable=AsyncMock) as sent):
                await request("PUT", "push/device", tb, json={**device, "previews": True})
                for unread in (1, 2):
                    await main.send_message("a", {"room": dm, "content": "opaque", "key_version": dm_key})
                    await asyncio.gather(*main.push._tasks)
                    [data] = [c.args[3]["message"]["data"] for c in sent.await_args_list[unread - 1:]]
                    [target] = [r for r in (await request("GET", "rooms", tb))["rooms"] if r["name"] == dm]
                    assert target["started"]
                    sealed = base64.b64decode(data["preview"])
                    opened = json.loads(AESGCM(base64.b64decode(target["push_key"])).decrypt(
                        sealed[:12], sealed[12:], target["push_route"].encode()))
                    assert opened.pop("id") == (await request("GET", f"messages?room={dm}", ta))["messages"][-1]["id"]
                    assert opened == {
                        "sender": "alice", "avatar": None, "room": None, "type": "text", "content": "opaque",
                        "thread": None, "key_version": dm_key, "unread": unread}
                await request("DELETE", "push/device", tb)
            await presence(main, request, ta, tb, dm, dm_key)
            await notification_buttons(main, request, ta, tb, dm, dm_key)
            await albums(main, request, ta, tb, dm, dm_key)
            # Stars are private to one person and go when the message is deleted
            star = f"messages/{message_id}/star"
            async def starred(token):
                saved = (await request("GET","messages?room=private&starred=true",token))["messages"]
                return [(m["id"], m["is_starred"]) for m in saved]
            await request("PUT", star, tb, 403)
            await request("PUT", f"messages/{history['messages'][0]['id']}/star", ta, 400)  # a system message
            assert await starred(ta) == []
            emit.reset_mock()
            for _ in range(2):
                await request("PUT", star, ta)
            assert {c.kwargs["to"] for c in emit.await_args_list} == {"a"}
            assert await starred(ta) == [(message_id, True)]
            await request("DELETE", star, ta)
            assert await starred(ta) == []
            assert await main.join_call("b", {"roomName":"private","userId":1}) is False
            assert not main.active_calls
            # A direct call rings on every device of the person. The first to answer gets it.
            def told(event):
                return {c.kwargs.get("to") or c.kwargs.get("room") for c in emit.await_args_list if c.args[0] == event}
            assert await connect("b2", tb, 2)
            async def ring():
                emit.reset_mock()
                await main.call_user("a", {"target_username":"bob","signal":"offer"})
                assert told("incoming_call") == {"b", "b2"}
            await ring()
            await main.answer_call("b2", {"target_sid":"a"})
            assert told("call_ended") == {"b"}
            for late in (main.accept_call, main.answer_call, main.call_declined, main.call_ended):
                await late("b", {"target_sid":"a"})
            await main.call_missed("b", {"from_sid":"a"})
            assert not told("call_accepted") | told("call_declined") | told("call_missed")
            await main.accept_call("b2", {"target_sid":"a","signal":"answer"})
            assert told("call_accepted") == {"a"}
            emit.reset_mock()
            await main.direct_signal("b", {"target_sid":"a","signal":"late"})
            assert not emit.called
            await main.direct_signal("a", {"signal":"route"})
            assert told("direct_signal") == {"b2"}
            await main.direct_signal("b2", {"target_sid":"a","signal":"route"})
            assert told("direct_signal") == {"a", "b2"}
            await main.call_ended("a", {"target_sid":"b2"})
            assert told("call_ended") == {"b2"} and not main.direct_calls
            ended = [c.args[1] for c in emit.await_args_list if c.args[0] == "new_message"][-1]
            assert ended["content"] == "Voice call ended · 0:00" and ended["room"]["name"] == "dm_1_2"
            await ring()
            await main.call_ended("a", {"target_sid":None})
            assert told("call_ended") == {"b", "b2"} and not main.direct_calls
            await ring()
            await main.call_declined("b", {"target_sid":"a"})
            assert told("call_ended") == {"b2"} and told("call_declined") == {"a"} and not main.direct_calls
            # Nothing arrives from someone who left the room call while it was checked
            async def leaves(*_):
                main.active_calls["dm_1_2"].pop(1, None)
            for check, expected in ((main.require_member, {"b"}), (leaves, set())):
                main.active_calls["dm_1_2"] = {1: {"sid": "a"}, 2: {"sid": "b"}}
                emit.reset_mock()
                with patch.object(main, "require_member", check):
                    await main.send_call_signal("a", {"targetUserId": 2, "signal": "route"})
                assert told("call_signal") == expected
            main.active_calls.clear()
            await ring()
            await main.disconnect("b2")
            assert not told("call_ended") and main.direct_calls == {"a": {"b"}}
            await main.call_ended("b", {"target_sid":"a"})
            assert told("call_ended") == {"a"} and not main.direct_calls
            # A phone rings while its app is closed, and the call waits for it to connect
            await main.disconnect("b")
            async def call_bob():
                emit.reset_mock()
                await main.call_user("a", {"target_username":"bob","signal":"offer"})
                await asyncio.gather(*main.push._tasks)
            await call_bob()
            assert told("call_failed") == {"a"} and not main.direct_calls and not main.ringing
            def missed():
                return [c.args[1]["content"] for c in emit.await_args_list if c.args[0] == "new_message"]
            assert missed() == ["📞 Missed call from alice"]
            with (patch.dict(os.environ, SPINDLEY_FCM_CREDENTIALS="fixture-only"),
                  patch.object(main.push, "_authorize", return_value=("project", "access")),
                  patch.object(main.push, "_send", new_callable=AsyncMock) as sent):
                await request("PUT", "push/device", tb, json={**device, "previews": True})
                def pushed():
                    data = [c.args[3]["message"]["data"] for c in sent.await_args_list]
                    sent.reset_mock()
                    return data
                await call_bob()
                [alert] = pushed()
                [target] = [r for r in (await request("GET", "rooms", tb))["rooms"] if r["name"] == dm]
                sealed = base64.b64decode(alert["caller"])
                assert "alice" not in str(alert) and json.loads(AESGCM(base64.b64decode(target["push_key"])).decrypt(
                    sealed[:12], sealed[12:], target["push_route"].encode()))["sender"] == "alice"
                await main.direct_signal("a", {"signal":"route"})
                assert await connect("b", tb, 2)
                await main.user_connected("b", {})
                assert told("incoming_call") == told("direct_signal") == {"b"}
                await main.disconnect("b")
                assert not told("call_ended") and main.direct_calls == {"a": set()}
                await request("POST", f"calls/{alert['call']}/decline", ta)
                assert main.ringing
                await request("POST", f"calls/{alert['call']}/decline", tb)
                await asyncio.gather(*main.push._tasks)
                assert told("call_declined") == {"a"} and not main.direct_calls and not main.ringing and not missed()
                assert pushed() == [{"call": alert["call"], "over": "1"}]
                # Hanging up before the answer, or waiting too long, leaves a missed call on the phone too
                await call_bob()
                await main.call_ended("a", {})
                await asyncio.gather(*main.push._tasks)
                assert missed() == ["📞 Missed call from alice"]
                assert [set(data) for data in pushed()] == [
                    {"call", "route", "caller"}, {"call", "over"}, {"route", "channel", "preview"}]
                with patch.object(main, "RING_SECONDS", 0):
                    await call_bob()
                    while not missed():  # Stopped by the time limit of this test when it never comes
                        await asyncio.sleep(0.01)
                assert told("call_missed") == {"a"} and len(missed()) == 1 and not main.direct_calls
                await asyncio.gather(*main.push._tasks)
                # Do Not Disturb stays quiet
                async with main.async_session_maker() as db:
                    await db.execute(main.update(main.User).where(main.User.id == 2).values(status="dnd"))
                    await db.commit()
                    assert not await main.push.phones(db, 2)
                    await db.execute(main.update(main.User).where(main.User.id == 2).values(status="available"))
                    await db.commit()
                await request("DELETE", "push/device", tb)
            assert await connect("b", tb, 2)
            with tempfile.TemporaryDirectory() as folder, patch.object(main, "VOICE_MEMOS_DIR", Path(folder)):
                files = {"file": ("voice.webm", b"ciphertext", "audio/webm")}
                await request("POST","upload-voice-memo?room=private",tb,403,files=files)
                with patch.object(main, "USER_STORAGE_BYTES", 2):
                    await request("POST","upload-voice-memo?room=private",ta,413,files=files)
                assert not list(Path(folder).iterdir())
                uploaded = await request("POST","upload-voice-memo?room=private",ta,files=files)
                url = uploaded["url"]
                await main.send_message("a", {"room":"private","content":"voice","key_version":key,
                                             "message_type":"voice_memo","voice_memo_url":url})
                assert (await api.get("http://localhost"+url)).status_code == 401
                assert (await api.get("http://localhost"+url,headers=headers(tb))).status_code == 404
                assert (await api.get("http://localhost"+url,headers=headers(ta))).content == b"ciphertext"
                saved = await request("GET","messages?room=private",ta)
                voice_id = saved["messages"][-1]["id"]
                await request("PUT",f"messages/{voice_id}/star",ta)
                await request("DELETE",f"messages/{voice_id}",ta)
                assert await starred(ta) == []
                await request("PUT",f"messages/{voice_id}/star",ta,400)
                assert not list(Path(folder).iterdir())
            # Names of files arrive encrypted and are passed on as they are
            sent = {"room":"private","content":"document","key_version":key,"message_type":"document"}
            for invalid in (5, "x" * 2001):
                assert not await main.send_message("a", {**sent, "encrypted_filename": invalid})
            await main.send_message("a", {**sent, "encrypted_filename": "sealed name"})
            named = (await request("GET","messages?room=private",ta))["messages"][-1]
            assert (named["encrypted_filename"], named["media_filename"]) == ("sealed name", None)
            await request("DELETE",f"messages/{named['id']}",ta)
            async with main.async_session_maker() as db:
                assert await db.scalar(select(main.func.count()).where(main.Message.encrypted_filename.is_not(None))) == 0
            async def during_send(sid, token, version, path, **kwargs):
                """Make a request while a voice memo from the same user is being sent, holding the room lock."""
                with tempfile.TemporaryDirectory() as folder, patch.object(main, "VOICE_MEMOS_DIR", Path(folder)):
                    url = (await request("POST","upload-voice-memo?room=private",token,files=files))["url"]
                    async with main.async_session_maker() as db, asyncio.timeout(20):
                        async def blocked(count, task):
                            waiting = text("SELECT count(*) FROM pg_locks WHERE NOT granted")
                            while not task.done() and await db.scalar(waiting) < count:
                                await asyncio.sleep(0.01)
                        await db.get(main.Attachment, url, with_for_update=True)  # Pauses the send
                        send = asyncio.create_task(main.send_message(sid, {
                            "room":"private","content":"voice","key_version":version,
                            "message_type":"voice_memo","voice_memo_url":url}))
                        await blocked(1, send)
                        assert not send.done()
                        other = asyncio.create_task(request("POST",path,token,**kwargs))
                        await blocked(2, other)
                        await db.rollback()
                        await asyncio.gather(send, other)
                        assert await db.scalar(select(main.Message.id).where(main.Message.voice_memo_url == url))
            await during_send("a", ta, key, "upload-voice-memo?room=private", files=files)
            payload = {"room_name":"private","username":"bob"}
            await request("PUT", "rooms/private/background", tb, 404, json={"background": "sea"})
            await request("POST","rooms/members/add",ta,json=payload)
            # Everyone has their own background
            await request("PUT", "rooms/private/background", ta, json={"background": "sea"})
            await request("PUT", "rooms/private/background", tb, json={"background": "orbit"})
            await request("PUT", "rooms/private/background", ta, 422, json={"background": "url(x)"})
            for token, own in ((ta, "sea"), (tb, "orbit")):
                rooms = (await request("GET", "rooms", token))["rooms"]
                assert next(r for r in rooms if r["name"] == "private")["background"] == own
            await request("PUT", "rooms/private/background", ta, json={"background": None})
            await request("PUT", star, ta)
            assert await starred(tb) == [] and await starred(ta) == [(message_id, True)]
            await request("GET","messages?room=private",tb)
            # Bob has not set up encryption yet. The room works without him until he does.
            await request("POST","rooms/private/keys",ta,json={"encrypted_keys":{"1":"before bob"}})
            before = (await request("GET","rooms/private/keys",ta))["key_version"]
            emit.reset_mock()
            await during_send("b", tb, before, "users/me/public-key", json={"public_key":"bob"})
            main.limiter.reset()  # The key limit is checked later on
            assert "a" in told("room_key_rotation_needed"), told("room_key_rotation_needed")
            assert (await request("GET","rooms/private/keys",ta))["needs_setup"]
            await request("POST","rooms/private/keys",ta,409,json={"encrypted_keys":{"1":"incomplete"}})
            await request("POST","rooms/private/keys",ta,json={"encrypted_keys":{"1":"a","2":"b"}})
            await request("POST","rooms/members/remove",ta,json=payload)
            await request("GET","messages?room=private",tb,403)
            await request("POST","rooms/private/keys",ta,json={"encrypted_keys":{"1":"new"}})
            assert await main.send_message("a", {"room":"private","content":"stale","key_version":key}) is False
            stats = await request("GET", "admin/stats", ta)
            async with main.async_session_maker() as db:
                kinds = [m.message_type for m in await db.scalars(select(main.Message))]
            assert "deleted" in kinds and "system.member_added" in kinds
            types = {kind: kinds.count(kind) for kind in ("text", "voice_memo", "image")}
            total = sum(types.values())
            assert stats["messages"] == {"total": total, "week": total, "types": types}, stats
            assert stats["users"] == {"total": 3, "online": 2, "active": 3, "with_2fa": 0}, stats
            assert stats["rooms"]["groups"] == 1 and stats["storage"]["database"] > 0, stats
            with tempfile.TemporaryDirectory() as folder, patch.object(main, "MEDIA_DIR", Path(folder)):
                (Path(folder) / "photo").write_bytes(b"x" * 1500)
                assert (await request("GET", "admin/stats", ta))["storage"]["media"] == 1500
            await main.disconnect("a")
            await main.disconnect("b")

        secret = (await request("POST","users/me/totp/setup",ta))["secret"]
        async with main.async_session_maker() as db:
            user = await db.get(main.User, 1)
            assert secret not in user.totp_secret
            user.totp_secret = secret  # Simulate a legacy row, then rerun the migration.
            await db.execute(text("ALTER TABLE messages DROP COLUMN encrypted_filename, DROP COLUMN album_id"))
            await db.execute(text("ALTER TABLE feedback DROP COLUMN state"))
            await db.commit()
        await init_db()
        await init_db()
        async with main.async_session_maker() as db:
            await db.execute(select(main.Message.encrypted_filename, main.Message.album_id))
            assert set(await db.scalars(select(main.Feedback.state))) == {"todo"}
            stored = (await db.get(main.User, 1)).totp_secret
            assert stored.startswith("v1.") and main.unseal(1, stored) == secret
        otp = pyotp.TOTP(secret)
        enabled = await request("POST","users/me/totp/enable",ta,json={"token":otp.now()})
        await request("GET","users/me",ta,401)
        await request("POST","users/me/totp/setup",enabled["_cookie"],409)
        pending = await request("POST","token",data={"username":"alice","password":password})
        challenge = pending["_cookie"]
        assert pending["requires_totp"]
        await request("GET","users/me",challenge,401)
        assert not await connect("pending", challenge)
        # Simulate the next authenticator interval without sleeping.
        async with main.async_session_maker() as db:
            state = await db.get(main.LoginChallenge,a["user_id"])
            state.last_step -= 1
            await db.commit()
        code = {"token":otp.now()}
        full = await request("POST","users/me/totp/verify",challenge,json=code)
        await request("GET","users/me",full["_cookie"])
        await request("POST","users/me/totp/verify",challenge,401,json=code)
        await request("POST","users/me/public-key",full["_cookie"],json={"public_key":"original"})
        await request("POST","users/me/public-key",full["_cookie"],403,json={"public_key":"replacement"})
        await request("POST","users/me/public-key",full["_cookie"],403,
                      json={"public_key":"replacement","password":password})
        await request("POST","logout",full["_cookie"])
        await request("GET","users/me",full["_cookie"],401)
        assert not await connect("revoked", full["_cookie"])
        second = await request("POST","token",data={"username":"bob","password":password})
        await request("POST","logout",tb)
        await request("GET","users/me",tb,401)
        await request("GET","users/me",second["_cookie"])
    await engine.dispose()
    print("Security checks passed")


def run(check=exercise):
    with tempfile.TemporaryDirectory() as folder:
        root = Path(folder)
        data = str(root / "cluster")
        password = secrets.token_urlsafe(32)
        pw = root / "password"
        pw.write_text(password)
        with socket.socket() as sock:
            sock.bind(("127.0.0.1",0))
            port = sock.getsockname()[1]
        subprocess.run(["initdb","-D",data,"-U","tester","-A","scram-sha-256",
                        "--pwfile="+str(pw),"--no-sync","--locale=C","-E","UTF8"],
                        stdout=subprocess.DEVNULL, check=True)
        pw.unlink()
        subprocess.run(["pg_ctl","-D",data,"-l",str(root/"db.log"),"-o",
                        f"-h 127.0.0.1 -p {port} -c unix_socket_directories=","-w","start"],check=True)
        try:
            with patch.dict(os.environ, dict(
                DATABASE_URL=f"postgresql+asyncpg://tester:{password}@127.0.0.1:{port}/postgres",
                TOTP_ENCRYPTION_KEY=Fernet.generate_key().decode(), SECRET_KEY=secrets.token_urlsafe(48), CHAT_ENV="", DEV_MODE="true", ENABLE_ENCRYPTION="false",
                ALLOW_REGISTRATION="false", AUTO_CREATE_SCHEMA="true", ALLOWED_HOSTS="localhost", VERBOSE_LOGGING="false",
                ALLOWED_ORIGINS="http://localhost", LOG_LEVEL="WARNING", PYTHON_DOTENV_DISABLED="1"
            )):
                asyncio.run(check())
        finally:
            subprocess.run(["pg_ctl","-D",data,"-m","fast","-w","stop"],check=True)


if __name__ == "__main__":
    run()
