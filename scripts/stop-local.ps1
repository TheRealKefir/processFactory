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

function Stop-OwnedProcess([string]$Kind) {
    $pidFile = Join-Path $Runtime "$Kind.pid"
    if (-not (Test-Path -LiteralPath $pidFile)) { return }
    $savedId = 0
    if (-not [int]::TryParse((Get-Content -LiteralPath $pidFile -Raw).Trim(), [ref]$savedId)) {
        throw "Invalid PID file: $pidFile"
    }
    $processInfo = Get-CimInstance Win32_Process -Filter "ProcessId = $savedId" -ErrorAction Stop
    if ($processInfo) {
        $owned = $false
        if ($processInfo.CommandLine) {
            if ($Kind -eq 'api') {
                $owned = ($processInfo.CommandLine.IndexOf($Python, [StringComparison]::OrdinalIgnoreCase) -ge 0 -and
                    $processInfo.CommandLine -match '\s-m\s+uvicorn\s+app\.main:app(?:\s|$)')
            } else {
                $owned = ($processInfo.CommandLine.IndexOf($Vite, [StringComparison]::OrdinalIgnoreCase) -ge 0 -and
                    $processInfo.CommandLine -match '\spreview(?:\s|$)')
            }
        }
        if (-not $owned) { throw "PID $savedId is not this project's $Kind. Nothing was stopped." }
        Stop-Process -Id $savedId -ErrorAction Stop
        Write-Host "$Kind stopped."
    }
    Remove-Item -LiteralPath $pidFile
}

try {
    if ((Test-Path -LiteralPath $PgCtl) -and (Test-Path -LiteralPath (Join-Path $PgData 'postmaster.pid'))) {
        $postgresId = 0
        $firstLine = Get-Content -LiteralPath (Join-Path $PgData 'postmaster.pid') -TotalCount 1
        if (-not [int]::TryParse($firstLine, [ref]$postgresId)) { throw 'Invalid PostgreSQL PID file.' }
        $processInfo = Get-CimInstance Win32_Process -Filter "ProcessId = $postgresId" -ErrorAction Stop
        if ($processInfo) {
            $executableOwned = $false
            $dataOwned = $false
            foreach ($root in @($Runtime, $PgRoot)) {
                $expectedExecutable = (Join-Path $root 'pgsql\bin\postgres.exe').Replace('/', '\')
                if ($processInfo.ExecutablePath -and [string]::Equals(
                    $processInfo.ExecutablePath.Replace('/', '\'), $expectedExecutable, [StringComparison]::OrdinalIgnoreCase)) {
                    $executableOwned = $true
                }
                $expectedData = (Join-Path $root 'pgdata').Replace('/', '\').TrimEnd('\')
                $dataPattern = [regex]::Escape($expectedData) + '(?=["\s]|$)'
                if ($processInfo.CommandLine -and $processInfo.CommandLine.Replace('/', '\') -match $dataPattern) {
                    $dataOwned = $true
                }
            }
            if (-not $executableOwned -or -not $dataOwned) {
                throw 'PostgreSQL PID does not belong to this runtime. Nothing was stopped.'
            }
            & $PgCtl -D $PgData -w -m fast stop
            if ($LASTEXITCODE -ne 0) { throw 'PostgreSQL shutdown failed; see .runtime\postgres.log.' }
        }
    }
    Stop-OwnedProcess 'web'
    Stop-OwnedProcess 'api'
    Write-Host 'Local stack stopped. Database files were preserved.'
} catch {
    Write-Host $_.Exception.Message -ForegroundColor Red
    exit 1
}
