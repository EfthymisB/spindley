# Fresh private chat VM

> **Tested on 20 December 2026.** For a new install, change these parts of the guide below:
>
> - Run `deploy/package.py` first. An archive already in `dev/` may be older than the code.
> - Give the VM the `isolated` Proxmox firewall group and turn off IPv6 inside it, because that group blocks IPv6 and downloads then stall.
> - Allow SSH by key only, and only from the home LAN, because the VM's Tailscale address is shared with chat users.
> - Install `unattended-upgrades` and disable Tailscale key expiry for the VM.
> - 2 GB RAM and a 32 GB disk are enough to start with.
> - The installer also sets up the call relay, see section 9.

This guide assumes an x86-64 Proxmox host, a dedicated Debian 13 VM, and Tailscale on each client device. Windows remains the development machine. No old users, chats, uploaded files or keys are imported. The installer is for a fresh VM only.

## 1. Create the VM in Proxmox

1. Get the [Debian 13 amd64 netinst image](https://www.debian.org/releases/trixie/debian-installer/). Verify the download against Debian's published checksums. In Proxmox select the node, an ISO-capable storage such as local, then ISO Images and Upload.
2. Select Create VM. Pick a free ID and name it chat. Select the Debian ISO and Linux guest type. Use VirtIO SCSI single, enable QEMU Guest Agent, and create a 64 GiB SCSI disk on your VM storage. Use one socket, two cores, 4096 MiB RAM. These are starting sizes. Increase disk space with usage.
3. Use a VirtIO NIC connected to your guest bridge and appropriate VLAN. Apply your VM firewall rules. Allow outbound DNS, time sync, software downloads and Tailscale. Block direct access to hypervisor management from the guest. Keep inbound SSH limited to your admin devices. Enable Start at boot in VM Options.
4. Start the VM, open Console, choose Install. Set hostname chat, leave domain blank unless you manage one, and leave the Debian root password blank so the first user gets sudo. Create chatadmin with a strong password. Use guided partitioning on the new virtual disk. Select SSH server and standard system utilities, deselect desktops. Install GRUB to the VM disk, eject the ISO and reboot.
5. From now on, run Linux commands inside this guest. Leave the Proxmox host unchanged.

## 2. Connect the guest

In the guest console as chatadmin run

```bash
sudo apt update
sudo apt full-upgrade -y
sudo apt install -y curl ca-certificates python3 qemu-guest-agent openssh-server
sudo systemctl enable --now ssh
sudo systemctl start qemu-guest-agent
curl -fsSL https://tailscale.com/install.sh -o /tmp/install-tailscale.sh
sudo sh /tmp/install-tailscale.sh
sudo tailscale up
tailscale ip -4
sudo ssh-keygen -lf /etc/ssh/ssh_host_ed25519_key.pub
```

Follow the login link, approve the VM if required, and record its Tailscale IPv4 address and SSH fingerprint. Reboot after kernel upgrades. Check your Tailscale policy [grants](https://tailscale.com/docs/features/access-control/grants). Restrict TCP 22 to administrators and TCP 443 to intended chat users. Check for broader existing grants. Access to this VM should convey no access to Proxmox. Enable MagicDNS and HTTPS certificates. Machine names in certificates are public in certificate transparency logs. Pick a neutral name. [Tailscale Linux installation](https://tailscale.com/docs/install/linux) and [Serve](https://tailscale.com/docs/features/tailscale-serve).

## 3. Copy the release from Windows

A release has already been built under dev. To rebuild after code changes, run `.\backend\venv\Scripts\python.exe deploy\package.py` from the repository with the frontend dependencies installed. In Windows PowerShell run

```powershell
Set-Location D:\chat-app
$vm = Read-Host 'VM Tailscale IPv4 address'
Get-FileHash .\dev\chat-vm.tar.gz -Algorithm SHA256
scp .\dev\chat-vm.tar.gz "chatadmin@${vm}:~/"
ssh "chatadmin@$vm"
```

Check the SSH host fingerprint against the console before accepting it. In the SSH session run `sha256sum ~/chat-vm.tar.gz`. Compare all digits with Windows before continuing. Take a clean VM snapshot first if your storage supports it.

## 4. Install in the guest

```bash
sudo tar --no-same-owner -xzf ~/chat-vm.tar.gz -C /root
sudo bash /root/chat-vm/install.sh
sudo systemctl status chatapp --no-pager
```

Installation uses local PostgreSQL [peer authentication](https://www.postgresql.org/docs/current/auth-peer.html) on Debian's default cluster. It generates new keys in /opt/chatapp/backend/.env.production and creates a database owner and a restricted runtime account. The app runs under systemd on loopback. There is no need to install Node on the server. Keep the Tailscale DNS name stable. If installation fails, inspect the error before making changes. The installer refuses to overwrite existing services or data. To upgrade a running VM, see section 8.

## 5. Enable private HTTPS

After reviewing access rules, run

```bash
sudo tailscale serve --bg http://127.0.0.1:8000
sudo tailscale serve status
```

Follow the approval link if prompted. Open the displayed https://?ts.net address on a connected device. Check /api/health at that address as well. Use the exact DNS name for secure sessions. No router forwarding or Funnel is needed. [Serve command reference](https://tailscale.com/docs/reference/tailscale-cli/serve).

## 6. Create the first account

```bash
sudo sed -i 's/^ALLOW_REGISTRATION=false$/ALLOW_REGISTRATION=true/' /opt/chatapp/backend/.env.production
sudo systemctl restart chatapp
sudo /usr/local/sbin/chat-invite you@example.com
```

Substitute your email. Reload the site and register with that address and the printed code. Each code expires after 24 hours and works once. The app does not send email. Store the new recovery phrase offline and enable two-factor authentication. Issue another code per recipient, delivered privately. Close registration when finished.

```bash
sudo sed -i 's/^ALLOW_REGISTRATION=true$/ALLOW_REGISTRATION=false/' /opt/chatapp/backend/.env.production
sudo systemctl restart chatapp
```

Make your own account the administrator. The You tab then has Manage users (invite, ban, reset, add other administrators) and Received feedback. From then on you can invite people in the app, while registration is open. Use your username:

```bash
echo "UPDATE users SET is_admin = true WHERE username = 'YOUR_USERNAME'" | sudo -u postgres psql chat_app
```

## 7. Verify and protect the VM

- Confirm a permitted device can sign in, exchange messages, reconnect, recover, upload and call. Test an unauthorized device separately. Check access after reboot.
- Check `sudo journalctl -u chatapp -n 60 --no-pager`, `sudo tailscale serve status`, `df -h` and `sudo ss -lntp`. Keep ports 8000 and 5432 local only. To pause chat, run `sudo systemctl stop chatapp`.
- Before inviting others, schedule encrypted Proxmox guest backups to separate storage, set retention, and rehearse restoring to an isolated network. A powered-off backup provides a simple consistent baseline. Keep all guest disks included. Preserve PostgreSQL, /opt/chatapp/backend/.env.production and the media, avatars and voice_memos directories together. Guest backups contain sensitive keys and the VM's Tailscale identity. Never connect a restored clone alongside the original with the same identity. Keep client recovery and historical key backups separately.

## 8. Update a running server

From the repository root on the Windows PC run `.\update.bat`. It builds what is in your working folder, including uncommitted changes, copies it through the `spindley` SSH alias and runs `deploy/update.sh` there.

- The app is offline for a few seconds. Accounts, messages, uploads, `.env.production` and its keys stay.
- If the new version does not start, the old code and Python packages are put back automatically.
- The database is copied to `/var/backups/chatapp` first. The last five copies are kept. They are not restored automatically: the database step runs in one transaction, so a failed one changes nothing.
- New tables need their grants added to `backend/runtime_permissions.sql`. New settings have to be added to `.env.production` on the server by hand, before updating.
- New backend files have to be added to the list in `deploy/package.py`.

## 9. Call relay

Calls connect directly when they can. Otherwise they go through coturn on this VM, which listens on UDP 3478 of the Tailscale address only. Nothing is opened on the router and no outside service is used. Audio and video stay encrypted between the callers.

`install.sh` sets it up on a new server. On a server installed before the relay existed, update it as in section 8, then run this once:

```powershell
ssh spindley "sudo bash /root/chat-vm/setup-calls.sh"
```

- It installs coturn, adds `TURN_URL` and `TURN_SECRET` to `.env.production`, and restarts the app. Running it again is safe. Run it again if the VM's Tailscale address changes.
- Signed-in users get a relay login that lasts 12 hours. The relay refuses every address except its own, so it cannot be used to reach your home network.
- Everyone who calls needs Tailscale access to UDP 3478 on this VM. If you limit ports in the Tailscale access rules, allow that one too.
- `sudo journalctl -u coturn` shows relay problems.
