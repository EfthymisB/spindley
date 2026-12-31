@echo off
rem Build this checkout and update the server through the "spindley" SSH alias.
cd /d "%~dp0"
rem The app shows the version that GitHub tagged after the merge
git fetch -q --tags
backend\venv\Scripts\python.exe deploy\package.py && scp -q dev\chat-vm.tar.gz spindley: && ssh spindley "sudo rm -rf /root/chat-vm && sudo tar --no-same-owner -xzf chat-vm.tar.gz -C /root && sudo bash /root/chat-vm/update.sh"
if errorlevel 1 (echo Update FAILED. See the messages above.) else (echo Spindley is up to date.)
pause
