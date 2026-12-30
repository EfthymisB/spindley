"""HTTP protections for REST, static assets and the Socket.IO polling transport."""
import os
from starlette.datastructures import Headers, MutableHeaders
from starlette.exceptions import HTTPException
from starlette.responses import JSONResponse

MIB = 1024 * 1024
GIPHY = os.getenv("ENABLE_GIPHY") == "true"
POLICY = "; ".join([
    "default-src 'self'",
    "script-src 'self'",
    "object-src 'none'",
    "base-uri 'none'",
    "form-action 'self'",
    "frame-ancestors 'none'",
    "connect-src 'self'" + (" https://api.giphy.com" if GIPHY else ""),
    "style-src 'self' 'unsafe-inline'",
    "font-src 'self'",
    "img-src 'self' data: blob:" + (" https://*.giphy.com" if GIPHY else ""),
    "media-src 'self' blob:",
    "worker-src 'self' blob:",
])


class HttpSecurity:
    def __init__(self, app, file_limit):
        self.app = app
        self.file_limit = file_limit

    async def __call__(self, scope, receive, send):
        if scope["type"] != "http":
            return await self.app(scope, receive, send)

        path = scope["path"].rstrip("/")
        limit = MIB
        if path in ("/api/upload-media", "/api/upload-voice-memo"):
            limit = self.file_limit + 3 * MIB  # thumbnail and multipart framing
        elif path == "/api/upload-avatar" or path.endswith("/avatar"):
            limit = 3 * MIB
        elif path == "/api/feedback":
            limit = 16 * MIB  # three pictures
        received = 0

        async def limited_receive():
            nonlocal received
            message = await receive()
            received += len(message.get("body", b""))
            if received > limit:
                raise HTTPException(413, "Request too large")
            return message

        async def secured_send(message):
            if message["type"] == "http.response.start":
                headers = MutableHeaders(scope=message)
                headers["X-Content-Type-Options"] = "nosniff"
                headers["X-Frame-Options"] = "DENY"
                headers["Referrer-Policy"] = "no-referrer"
                headers["Permissions-Policy"] = "camera=(self), microphone=(self), geolocation=()"
                headers["Content-Security-Policy"] = POLICY
                if path.startswith("/api/") or path == "/socket.io":
                    headers["Cache-Control"] = "private, no-store"
                elif not path.startswith("/assets/"):  # Those get a new name when they change
                    headers["Cache-Control"] = "no-cache"  # Kept, but checked before each use
                if scope["scheme"] == "https":
                    headers["Strict-Transport-Security"] = "max-age=31536000"
            await send(message)

        try:
            size = int(Headers(scope=scope).get("content-length", "0"))
        except ValueError:
            size = -1
        if size < 0 or size > limit:
            error = JSONResponse({"detail": "Invalid request size"}, status_code=413)
            return await error(scope, receive, secured_send)
        try:
            await self.app(scope, limited_receive, secured_send)
        except HTTPException as exc:
            if exc.status_code != 413:
                raise
            await JSONResponse({"detail": "Request too large"}, status_code=413)(
                scope, receive, secured_send
            )
