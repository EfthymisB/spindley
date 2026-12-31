"""Build the Windows checkout and package only files required by the Linux VM."""
from pathlib import Path
import hashlib
import os
import subprocess
import tarfile

root = Path(__file__).resolve().parents[1]
os.chdir(root)
subprocess.run(["npm.cmd" if os.name == "nt" else "npm", "run", "build"],
               cwd="frontend", check=True)
files = [Path("backend", name) for name in (
    "auth.py", "database.py", "encryption.py", "http_security.py", "invitations.py", "link_preview.py",
    "logger.py", "main.py", "models.py", "push.py", "totp_storage.py", "runtime_permissions.sql",
    "requirements.txt"
)]
build = Path("frontend/build")
files.extend(build / name for name in (
    "index.html", "favicon.ico", "logo192.png", "logo512.png", "manifest.json",
    "robots.txt", "system/roadmap.yaml"
))
files.extend(sorted((build / "assets").glob("*")))
files.extend(sorted(build.rglob("*.mp3")))
deploy = [Path("deploy", name) for name in ("install.sh", "update.sh", "setup-calls.sh", "chatapp.service", "chat-invite")]
out = Path("dev/chat-vm.tar.gz")
out.parent.mkdir(exist_ok=True)
with tarfile.open(out, "w:gz") as tar:
    for path in files + deploy:
        if not path.is_file() or path.is_symlink() or path.resolve() != path.absolute():
            raise ValueError(path)
        if "assets" in path.parts and path.suffix not in (".js", ".mjs", ".css", ".webp"):
            raise ValueError(path)
        if path in deploy and b"\r" in path.read_bytes():
            raise ValueError(f"Convert {path} to LF first")
        name = path.name if path in deploy else path.as_posix()
        tar.add(path, arcname="chat-vm/" + name, recursive=False)
    # The Android app that phones download, when "npm run android:release" made one
    app = [Path("dev", name) for name in ("spindley.apk", "spindley.json")]
    if all(path.is_file() for path in app):
        for path in app:
            tar.add(path, arcname="chat-vm/frontend/build/android/" + path.name, recursive=False)
print(out, hashlib.sha256(out.read_bytes()).hexdigest())
