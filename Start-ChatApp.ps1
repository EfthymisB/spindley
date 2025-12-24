param(
    [Parameter(Mandatory = $false)]
    [ValidateSet('dev', 'prod', 'stop')]
    [string]$Mode = 'dev'
)

$ErrorActionPreference = "Stop"

function Stop-AllServices {
    Write-Host "Stopping all Chat App services..." -ForegroundColor Yellow
    
    Get-Process | Where-Object { $_.MainWindowTitle -like "Chat App*" } | Stop-Process -Force -ErrorAction SilentlyContinue
    Get-Process -Name node -ErrorAction SilentlyContinue | Stop-Process -Force
    Get-Process -Name cloudflared -ErrorAction SilentlyContinue | Stop-Process -Force
    Get-Process -Name python -ErrorAction SilentlyContinue | Stop-Process -Force
    
    Write-Host "All services stopped." -ForegroundColor Green
    Start-Sleep -Seconds 2
}

function Start-Development {
    Write-Host "========================================"
    Write-Host "Starting Development Environment"
    Write-Host "========================================"
    
    Copy-Item -Path "backend\.env.development" -Destination "backend\.env" -Force
    Write-Host "Loaded development config"
    
    Write-Host "Starting Backend..."
    $backendCmd = "cd backend; .\venv\Scripts\Activate.ps1; uvicorn main:socket_app --host 0.0.0.0 --port 8000 --reload"
    Start-Process powershell -ArgumentList "-NoExit", "-Command", $backendCmd
    
    Start-Sleep -Seconds 3
    
    Write-Host "Starting Frontend..."
    $frontendCmd = "cd frontend; npm start"
    Start-Process powershell -ArgumentList "-NoExit", "-Command", $frontendCmd
    
    Write-Host ""
    Write-Host "========================================"
    Write-Host "Development environment started!"
    Write-Host "Backend:  http://localhost:8000"
    Write-Host "Frontend: http://localhost:3000"
    Write-Host "========================================"
}

function Start-Production {
    Write-Host "========================================"
    Write-Host "Starting Production Environment"
    Write-Host "========================================"
    
    Copy-Item -Path "backend\.env.production" -Destination "backend\.env" -Force
    Write-Host "Loaded production config"
    
    Write-Host "Building frontend..."
    Push-Location frontend
    npm run build
    Pop-Location
    Write-Host "Frontend built"
    
    Write-Host "Starting Backend..."
    $backendCmd = "cd backend; .\venv\Scripts\Activate.ps1; uvicorn main:socket_app --host 0.0.0.0 --port 8000"
    Start-Process powershell -ArgumentList "-NoExit", "-Command", $backendCmd
    
    Start-Sleep -Seconds 3
    
    Write-Host "Starting Cloudflare Tunnel..."
    $tunnelCmd = "cloudflared tunnel run chat-app"
    Start-Process powershell -ArgumentList "-NoExit", "-Command", $tunnelCmd
    
    Write-Host ""
    Write-Host "========================================"
    Write-Host "Production environment started!"
    Write-Host "Local:  http://localhost:8000"
    Write-Host "Public: https://chatapp.yourdomain.com"
    Write-Host "========================================"
}

switch ($Mode) {
    'dev' {
        Stop-AllServices
        Start-Development
    }
    'prod' {
        Stop-AllServices
        Start-Production
    }
    'stop' {
        Stop-AllServices
    }
}

Write-Host ""
Write-Host "Press Enter to exit (services will keep running)..."
Read-Host