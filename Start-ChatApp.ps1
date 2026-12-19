param(
    [ValidateSet('dev', 'prod', 'stop')]
    [string]$Mode = 'dev',
    [switch]$Tunnel,
    [ValidateSet('backend', 'frontend', 'tunnel')]
    [string]$Worker
)

$ErrorActionPreference = 'Stop'
Set-Location -LiteralPath $PSScriptRoot

# Each process gets its own configuration. Never overwrite the active .env.
if ($Worker) {
    switch ($Worker) {
        'backend' {
            $env:CHAT_ENV = if ($Mode -eq 'prod') { 'production' } else { 'development' }
            $env:PYTHONIOENCODING = 'utf-8'
            Set-Location -LiteralPath (Join-Path $PSScriptRoot 'backend')
            $options = @('main:socket_app', '--host', '127.0.0.1', '--port', '8000')
            if ($Mode -eq 'dev') { $options += '--reload' }
            & .\venv\Scripts\python.exe -m uvicorn @options
        }
        'frontend' {
            Set-Location -LiteralPath (Join-Path $PSScriptRoot 'frontend')
            & npm.cmd start
        }
        'tunnel' {
            if ($Mode -ne 'prod' -or -not $Tunnel) { throw 'Tunnel requires -Mode prod -Tunnel' }
            & cloudflared.exe tunnel run chat-app
        }
    }
    exit $LASTEXITCODE
}

function Stop-ChatWorkers {
    # A wrapper is identified by its full script path and explicit worker argument.
    $scriptName = [regex]::Escape($PSCommandPath)
    $pattern = '-File\s+"' + $scriptName + '"\s+-Mode (dev|prod) -Worker (backend|frontend|tunnel)( -Tunnel)?$'
    $workers = Get-CimInstance Win32_Process -Filter "Name = 'powershell.exe'" |
        Where-Object { $_.CommandLine -match $pattern }
    foreach ($process in $workers) {
        & taskkill.exe /PID $process.ProcessId /T /F | Out-Null
        if ($LASTEXITCODE -ne 0) { throw "Unable to stop chat worker $($process.ProcessId)" }
    }
}

function Start-ChatWorker([string]$Name) {
    $arguments = '-NoProfile -ExecutionPolicy Bypass -File "' + $PSCommandPath + '" -Mode ' + $Mode + ' -Worker ' + $Name
    if ($Name -eq 'tunnel') { $arguments += ' -Tunnel' }
    $log = Join-Path $PSScriptRoot "chat-$Name"
    Start-Process -FilePath powershell.exe -ArgumentList $arguments -WindowStyle Hidden `
        -RedirectStandardOutput "$log.log" -RedirectStandardError "$log.error.log" -PassThru
}

if ($Tunnel -and $Mode -ne 'prod') { throw 'Use -Tunnel only with -Mode prod.' }
Stop-ChatWorkers
if ($Mode -eq 'stop') { return }

if ($Mode -eq 'prod') {
    Push-Location frontend
    try {
        & npm.cmd run build
        if ($LASTEXITCODE -ne 0) { throw 'Production build failed' }
    } finally {
        Pop-Location
    }
}
if (Get-NetTCPConnection -LocalPort 8000 -State Listen -ErrorAction SilentlyContinue) {
    throw 'Port 8000 is already in use. No tunnel started.'
}

$backend = Start-ChatWorker 'backend'
$ready = $false
for ($attempt = 0; $attempt -lt 30; $attempt++) {
    Start-Sleep -Seconds 1
    if ($backend.HasExited) { break }
    try {
        $health = Invoke-RestMethod -Uri 'http://127.0.0.1:8000/api/health' -TimeoutSec 2
        if ($health.status -eq 'ok') {
            $ready = $true
            break
        }
    } catch { continue }
}
if (-not $ready) {
    Stop-ChatWorkers
    throw 'Backend unavailable. Check chat-backend.error.log and ALLOWED_HOSTS for 127.0.0.1.'
}
if ($Mode -eq 'dev') {
    Start-ChatWorker 'frontend' | Out-Null
    Write-Host 'Chat development server starting at http://localhost:3000'
} else {
    Write-Host 'Chat running at http://127.0.0.1:8000'
    if ($Tunnel) { Start-ChatWorker 'tunnel' | Out-Null }
}
