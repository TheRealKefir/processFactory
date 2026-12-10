param([switch]$Build)

$ErrorActionPreference = 'Stop'
$ProjectRoot = Split-Path -Parent $PSScriptRoot
$Runtime = Join-Path $ProjectRoot '.runtime'
$PgRoot = $Runtime
$PgRootFile = Join-Path $Runtime 'postgres-root.txt'
if (Test-Path -LiteralPath $PgRootFile) {
    $PgRoot = (Get-Content -LiteralPath $PgRootFile -Raw -Encoding UTF8).Trim()
    if (-not $PgRoot -or -not [IO.Path]::IsPathRooted($PgRoot)) {
        throw 'postgres-root.txt must contain an absolute path to the PostgreSQL runtime alias.'
    }
    $PgRoot = [IO.Path]::GetFullPath($PgRoot)
}
$PgCtl = Join-Path $PgRoot 'pgsql\bin\pg_ctl.exe'
$PgData = Join-Path $PgRoot 'pgdata'
$Python = Join-Path $ProjectRoot 'backend\.venv-windows\Scripts\python.exe'
$Vite = Join-Path $ProjectRoot 'frontend\node_modules\vite\bin\vite.js'
$EnvFile = Join-Path $Runtime 'local-env.json'
$SavedEnvironment = @{}

function Test-Http([string]$Url) {
    try {
        $response = Invoke-WebRequest -Uri $Url -UseBasicParsing -TimeoutSec 2
        return ($response.StatusCode -eq 200)
    } catch { return $false }
}

function Get-ListenerIds([int]$Port) {
    @(Get-NetTCPConnection -State Listen -LocalPort $Port -ErrorAction SilentlyContinue |
        Select-Object -ExpandProperty OwningProcess -Unique)
}

function Test-OwnedProcess([int]$ProcessId, [string]$Kind) {
    $processInfo = Get-CimInstance Win32_Process -Filter "ProcessId = $ProcessId" -ErrorAction Stop
    if (-not $processInfo -or -not $processInfo.CommandLine) { return $false }
    if ($Kind -eq 'api') {
        return ($processInfo.CommandLine.IndexOf($Python, [StringComparison]::OrdinalIgnoreCase) -ge 0 -and
            $processInfo.CommandLine -match '\s-m\s+uvicorn\s+app\.main:app(?:\s|$)')
    }
    return ($processInfo.CommandLine.IndexOf($Vite, [StringComparison]::OrdinalIgnoreCase) -ge 0 -and
        $processInfo.CommandLine -match '\spreview(?:\s|$)')
}

function Wait-Http([string]$Url, [int]$ProcessId, [string]$Kind, [int]$Port) {
    $deadline = (Get-Date).AddSeconds(45)
    do {
        $listeners = @(Get-ListenerIds $Port)
        if ($listeners.Count -gt 0) {
            if ($listeners.Count -ne 1 -or -not (Test-OwnedProcess $listeners[0] $Kind)) {
                throw "Port $Port is occupied by another process. Nothing was stopped."
            }
            # Windows venv python.exe launches a child; persist the actual server PID.
            Set-Content -LiteralPath (Join-Path $Runtime "$Kind.pid") -Value $listeners[0] -Encoding ASCII
            if (Test-Http $Url) { return [int]$listeners[0] }
        } elseif (-not (Test-OwnedProcess $ProcessId $Kind)) {
            throw "$Kind exited. See $Runtime\$Kind.err.log and $Runtime\$Kind.log"
        }
        Start-Sleep -Milliseconds 500
    } while ((Get-Date) -lt $deadline)
    throw "$Kind did not become ready at $Url. See logs in $Runtime"
}

function Start-ServiceProcess([string]$Kind, [int]$Port, [string]$Url,
    [string]$Executable, [string]$Arguments, [string]$Directory) {
    $pidFile = Join-Path $Runtime "$Kind.pid"
    $listeners = @(Get-ListenerIds $Port)
    if ($listeners.Count -gt 0) {
        if ($listeners.Count -ne 1 -or -not (Test-OwnedProcess $listeners[0] $Kind)) {
            throw "Port $Port is occupied by another process. Nothing was stopped."
        }
        Set-Content -LiteralPath $pidFile -Value $listeners[0] -Encoding ASCII
        $null = Wait-Http $Url $listeners[0] $Kind $Port
        Write-Host "$Kind already running."
        return
    }
    if (Test-Path -LiteralPath $pidFile) {
        $savedId = 0
        if ([int]::TryParse((Get-Content -LiteralPath $pidFile -Raw).Trim(), [ref]$savedId) -and
            (Test-OwnedProcess $savedId $Kind)) {
            $null = Wait-Http $Url $savedId $Kind $Port
            Write-Host "$Kind already running."
            return
        }
    }
    $child = Start-Process -FilePath $Executable -ArgumentList $Arguments -WorkingDirectory $Directory `
        -WindowStyle Hidden -RedirectStandardOutput (Join-Path $Runtime "$Kind.log") `
        -RedirectStandardError (Join-Path $Runtime "$Kind.err.log") -PassThru
    Set-Content -LiteralPath $pidFile -Value $child.Id -Encoding ASCII
    $null = Wait-Http $Url $child.Id $Kind $Port
    Write-Host "$Kind started."
}

try {
    foreach ($required in @($PgCtl, (Join-Path $PgData 'PG_VERSION'), $Python, $Vite, $EnvFile)) {
        if (-not (Test-Path -LiteralPath $required -PathType Leaf)) {
            throw "Missing prepared runtime file: $required. See the Windows section in README.md."
        }
    }
    $Node = (Get-Command node.exe -ErrorAction Stop).Source
    $localEnvironment = Get-Content -LiteralPath $EnvFile -Raw | ConvertFrom-Json
    foreach ($name in @('DATABASE_URL', 'JWT_SECRET_KEY', 'AUTH_MODE', 'COOKIE_SECURE', 'DEMO_SEED_PASSWORD')) {
        if (-not $localEnvironment.PSObject.Properties[$name]) { throw "Missing $name in $EnvFile" }
        $SavedEnvironment[$name] = [Environment]::GetEnvironmentVariable($name, 'Process')
        [Environment]::SetEnvironmentVariable($name, [string]$localEnvironment.$name, 'Process')
    }
    foreach ($name in @('TEMP', 'TMP')) {
        $SavedEnvironment[$name] = [Environment]::GetEnvironmentVariable($name, 'Process')
        [Environment]::SetEnvironmentVariable($name, (Join-Path $Runtime 'tmp'), 'Process')
    }
    New-Item -ItemType Directory -Path (Join-Path $Runtime 'tmp') -Force | Out-Null

    if ($Build) {
        Push-Location (Join-Path $ProjectRoot 'frontend')
        try {
            & npm.cmd run build
            if ($LASTEXITCODE -ne 0) { throw 'Frontend build failed.' }
        } finally { Pop-Location }
    }
    if (-not (Test-Path -LiteralPath (Join-Path $ProjectRoot 'frontend\dist\index.html'))) {
        throw 'Frontend build is missing. Run start-local.cmd -Build.'
    }

    & $PgCtl -D $PgData status *> $null
    if ($LASTEXITCODE -ne 0) {
        if (@(Get-ListenerIds 55441).Count -gt 0) {
            throw 'Port 55441 is occupied by another database. Nothing was stopped.'
        }
        & $PgCtl -D $PgData -l (Join-Path $PgRoot 'postgres.log') -o '-h 127.0.0.1 -p 55441' -w start
        if ($LASTEXITCODE -ne 0) { throw "PostgreSQL failed to start. See $PgRoot\postgres.log" }
    }

    Start-ServiceProcess 'api' 8000 'http://127.0.0.1:8000/api/health/ready' $Python `
        '-m uvicorn app.main:app --host 127.0.0.1 --port 8000 --loop app.core.event_loop:selector_loop_factory' (Join-Path $ProjectRoot 'backend')
    Start-ServiceProcess 'web' 3000 'http://127.0.0.1:3000/' $Node `
        ('"' + $Vite + '" preview --host 127.0.0.1 --port 3000 --strictPort') (Join-Path $ProjectRoot 'frontend')
    if (-not (Test-Http 'http://127.0.0.1:3000/api/health/ready')) {
        throw 'Frontend is reachable, but the API proxy is not ready. See runtime logs.'
    }
    Write-Host 'Application: http://localhost:3000'
    Write-Host 'API docs:    http://localhost:3000/api/docs'
    Write-Host 'Stop:        stop-local.cmd'
} catch {
    Write-Host $_.Exception.Message -ForegroundColor Red
    exit 1
} finally {
    foreach ($name in $SavedEnvironment.Keys) {
        [Environment]::SetEnvironmentVariable($name, $SavedEnvironment[$name], 'Process')
    }
}
