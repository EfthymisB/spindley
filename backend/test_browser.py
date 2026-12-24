"""Browser regression test for the production bundle, using a disposable database."""
import asyncio
import os
import socket
import tempfile
import secrets
import hashlib
import asyncpg
from sqlalchemy.ext.asyncio import create_async_engine
from pathlib import Path
import uvicorn
import threading
from http.server import ThreadingHTTPServer
from test_security import Site, run


async def prepare_runtime():
    from models import Base
    admin_url = os.environ["DATABASE_URL"]
    admin = create_async_engine(admin_url)
    async with admin.begin() as conn:
        await conn.run_sync(Base.metadata.create_all)
        await conn.exec_driver_sql("CREATE UNIQUE INDEX uq_rooms_name ON rooms(name)")
    await admin.dispose()
    admin_db = await asyncpg.connect(admin_url.replace("postgresql+asyncpg", "postgresql"))
    try:
        await admin_db.execute(Path(__file__).with_name("runtime_permissions.sql").read_text())
        assert not await admin_db.fetchval(
            "SELECT has_table_privilege('chat_runtime', 'invitations', 'INSERT')"
        )
        for name in ("alice", "bob", "carol"):
            code = secrets.token_urlsafe(32)
            os.environ["TEST_INVITE_" + name] = code
            await admin_db.execute(
                "INSERT INTO invitations(digest,email,expires) VALUES($1,$2,now()+interval '1 hour')",
                hashlib.sha256(code.encode()).hexdigest(), name + "@test.invalid")
        # The first account is the administrator, who reads feedback
        await admin_db.execute(
            "CREATE FUNCTION first_admin() RETURNS trigger LANGUAGE plpgsql AS "
            "$$ BEGIN NEW.is_admin := NEW.username = 'alice'; RETURN NEW; END $$; "
            "CREATE TRIGGER first_admin BEFORE INSERT ON users FOR EACH ROW EXECUTE FUNCTION first_admin()")
        password = secrets.token_hex(32)
        await admin_db.execute(f"ALTER ROLE chat_runtime PASSWORD '{password}'")
        assert not await admin_db.fetchval(
            "SELECT has_schema_privilege('chat_runtime', 'public', 'CREATE')"
        )
    finally:
        await admin_db.close()
    os.environ["DATABASE_URL"] = f"postgresql+asyncpg://chat_runtime:{password}@" + admin_url.split("@")[1]
    os.environ["AUTO_CREATE_SCHEMA"] = "false"


async def check(uploads):
    await prepare_runtime()
    with socket.socket() as listener:
        listener.bind(("127.0.0.1", 0))
        port = listener.getsockname()[1]
        origin = f"http://127.0.0.1:{port}"
        os.environ.update(ALLOWED_IMAGE_TYPES="image/jpeg,image/png,image/webp",
                          ALLOWED_VIDEO_TYPES="video/mp4,video/webm", ALLOWED_ORIGINS=origin, ALLOWED_HOSTS="127.0.0.1",
                          ALLOW_REGISTRATION="true", DEV_MODE="false")
        import main
        main.MEDIA_DIR = Path(uploads)
        main.limiter.enabled = False  # All test browsers share one address
        # A page to preview, on an address the preview fetcher is allowed to reach in this test only
        import link_preview
        site = ThreadingHTTPServer(("127.0.0.1", 0), Site)
        threading.Thread(target=site.serve_forever, daemon=True).start()
        os.environ["PREVIEW_PAGE"] = f"http://127.0.0.1:{site.server_port}"
        main.LINK_PREVIEWS = True
        link_preview.PORTS = {"http": site.server_port}
        link_preview.allowed = lambda ip: str(ip) == "127.0.0.1"
        from database import engine
        server = uvicorn.Server(uvicorn.Config(main.socket_app, log_level="warning",
                                               ws="wsproto", access_log=False))
        task = asyncio.create_task(server.serve(sockets=[listener]))
        try:
            while not server.started:
                if task.done():
                    raise RuntimeError("Test server failed to start")
                await asyncio.sleep(0.05)
            proc = await asyncio.create_subprocess_exec(
                "node", "tests/chat.mjs", origin, cwd=Path(__file__).resolve().parents[1] / "frontend",
                env={k: v for k, v in os.environ.items()
                     if k not in {"DATABASE_URL", "SECRET_KEY", "ENCRYPTION_KEY", "TOTP_ENCRYPTION_KEY", "LEGACY_ENCRYPTION_KEY"}})
            if await proc.wait():
                raise RuntimeError("Browser test failed")
        finally:
            server.should_exit = True
            site.shutdown()
            await task
            await engine.dispose()


if __name__ == "__main__":
    with tempfile.TemporaryDirectory() as uploads:
        run(lambda: check(uploads))
