"""Link previews. The server reaches only public internet addresses, so a link cannot reach the home network."""
import asyncio
import base64
import ipaddress
import socket
from html.parser import HTMLParser
from urllib.parse import urljoin, urlsplit

import httpx

PORTS = {"http": 80, "https": 443}
PAGE_BYTES = 2 * 1024 * 1024  # YouTube puts its title 0.8 MB in
IMAGE_BYTES = 1024 * 1024
IMAGE_TYPES = {"image/jpeg", "image/png", "image/webp", "image/gif"}
HEADERS = {"User-Agent": "Mozilla/5.0 (compatible; Spindley link preview; +https://github.com/EfthymisB/spindley)", "Accept-Language": "en"}
cache = {}


def allowed(ip):
    return ip.is_global and not ip.is_multicast


async def fetch(url, limit, accept):
    """Returns the final URL, the response and up to limit + 1 bytes of its body."""
    async with httpx.AsyncClient(timeout=5, trust_env=False) as client:
        for _ in range(4):
            parts = urlsplit(url)
            port = PORTS.get(parts.scheme)
            if not port or not parts.hostname or parts.username or (parts.port or port) != port:
                raise ValueError("Unsupported address")
            infos = await asyncio.get_running_loop().getaddrinfo(parts.hostname, port, type=socket.SOCK_STREAM)
            ips = {ipaddress.ip_address(info[4][0].split("%")[0]) for info in infos}
            if not ips or not all(allowed(ip) for ip in ips):
                raise ValueError("Not a public address")
            # Connect to the address just checked, so a second DNS answer cannot point elsewhere
            ip = min(ips, key=lambda address: address.version)
            target = parts._replace(netloc=f"[{ip}]:{port}" if ip.version == 6 else f"{ip}:{port}").geturl()
            headers = {**HEADERS, "Accept": accept, "Host": parts.hostname}
            async with client.stream("GET", target, headers=headers, extensions={"sni_hostname": parts.hostname}) as response:
                if response.is_redirect:
                    url = urljoin(url, response.headers.get("location", ""))
                    continue
                response.raise_for_status()
                body = bytearray()
                async for chunk in response.aiter_bytes():
                    body += chunk
                    if len(body) > limit:
                        break
                return url, response, bytes(body[:limit + 1])
    raise ValueError("Too many redirects")


class Page(HTMLParser):
    def __init__(self):
        super().__init__()
        self.meta, self.title, self.in_title = {}, "", False

    def handle_starttag(self, tag, attrs):
        attrs = dict(attrs)
        key = (attrs.get("property") or attrs.get("name") or "").lower()
        if tag == "meta" and key and attrs.get("content"):
            self.meta.setdefault(key, attrs["content"])
        self.in_title = tag == "title"

    def handle_endtag(self, tag):
        self.in_title = False

    def handle_data(self, data):
        if self.in_title:
            self.title += data


def text(value, length):
    return " ".join((value or "").split())[:length]


async def preview(url):
    url, response, body = await fetch(url, PAGE_BYTES, "text/html")
    if "html" not in response.headers.get("content-type", ""):
        raise ValueError("Not a web page")
    try:
        html = body[:PAGE_BYTES].decode(response.charset_encoding or "utf-8", "replace")
    except LookupError:
        html = body[:PAGE_BYTES].decode("utf-8", "replace")
    page = Page()
    page.feed(html)
    meta = page.meta
    title = text(meta.get("og:title") or meta.get("twitter:title") or page.title, 200)
    if not title:
        raise ValueError("No title")
    result = {
        "title": title,
        "description": text(meta.get("og:description") or meta.get("twitter:description") or meta.get("description"), 300),
        "siteName": text(meta.get("og:site_name") or urlsplit(url).hostname, 100),
        "image": None,
    }
    image = meta.get("og:image") or meta.get("twitter:image") or meta.get("twitter:image:src")
    if image:
        # Sent inline, so members' devices never contact the site
        try:
            _, response, data = await fetch(urljoin(url, image.strip()), IMAGE_BYTES, "image/*")
            kind = response.headers.get("content-type", "").split(";")[0].strip().lower()
            if kind in IMAGE_TYPES and len(data) <= IMAGE_BYTES:
                result["image"] = f"data:{kind};base64,{base64.b64encode(data).decode()}"
        except (httpx.HTTPError, ValueError, OSError):
            pass
    return result


async def cached_preview(url):
    if url not in cache:
        # shortcut: forgets everything when full, fine for a household server; use an LRU if it gets busy
        if len(cache) >= 300:
            cache.clear()
        try:
            cache[url] = await asyncio.wait_for(preview(url), 12)
        except (httpx.HTTPError, ValueError, OSError, asyncio.TimeoutError, UnicodeError):
            return None
    return cache[url]
