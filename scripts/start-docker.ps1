$ErrorActionPreference = 'Stop'
$ProjectRoot = Split-Path -Parent $PSScriptRoot
$EnvFile = Join-Path $ProjectRoot '.env'
$ComposeFile = Join-Path $ProjectRoot 'docker-compose.yml'

function Find-Docker {
    $command = Get-Command docker.exe -CommandType Application -ErrorAction SilentlyContinue | Select-Object -First 1
    if ($command) { return $command.Source }
    foreach ($candidate in @(
        (Join-Path $env:LOCALAPPDATA 'Programs\DockerDesktop\resources\bin\docker.exe'),
        (Join-Path $env:ProgramFiles 'Docker\Docker\resources\bin\docker.exe')
    )) {
        if (Test-Path -LiteralPath $candidate -PathType Leaf) { return $candidate }
    }
    throw 'Docker CLI was not found. Install Docker Desktop, then run start-docker.cmd again.'
}

function Test-DockerReady([string]$Docker, [int]$TimeoutMilliseconds = 5000) {
    $probe = New-Object System.Diagnostics.Process
    $probe.StartInfo.FileName = $Docker
    $probe.StartInfo.Arguments = 'info --format "{{.OSType}}"'
    $probe.StartInfo.UseShellExecute = $false
    $probe.StartInfo.CreateNoWindow = $true
    $probe.StartInfo.RedirectStandardOutput = $true
    $probe.StartInfo.RedirectStandardError = $true
    try {
        $null = $probe.Start()
        if (-not $probe.WaitForExit($TimeoutMilliseconds)) {
            $probe.Kill()
            return $false
        }
        return ($probe.ExitCode -eq 0 -and $probe.StandardOutput.ReadToEnd().Trim() -eq 'linux')
    } finally {
        $probe.Dispose()
    }
}

try {
    foreach ($required in @($EnvFile, $ComposeFile)) {
        if (-not (Test-Path -LiteralPath $required -PathType Leaf)) {
            throw "Required project file is missing: $required. See README.md."
        }
    }
    $Docker = Find-Docker
    $env:PATH = (Split-Path -Parent $Docker) + [IO.Path]::PathSeparator + $env:PATH
    if (-not (Test-DockerReady $Docker)) {
        $desktop = @(
            (Join-Path $env:LOCALAPPDATA 'Programs\DockerDesktop\Docker Desktop.exe'),
            (Join-Path $env:ProgramFiles 'Docker\Docker\Docker Desktop.exe')
        ) | Where-Object { Test-Path -LiteralPath $_ -PathType Leaf } | Select-Object -First 1
        if (-not $desktop) { throw 'Docker engine is unavailable and Docker Desktop was not found.' }
        Write-Host 'Starting Docker Desktop. Waiting for the Linux engine...'
        Start-Process -FilePath $desktop -WindowStyle Hidden | Out-Null
        $deadline = [DateTime]::UtcNow.AddSeconds(120)
        $ready = $false
        do {
            $remaining = [int][Math]::Max(1, ($deadline - [DateTime]::UtcNow).TotalMilliseconds)
            if (Test-DockerReady $Docker ([Math]::Min(5000, $remaining))) { $ready = $true; break }
            if ([DateTime]::UtcNow -lt $deadline) { Start-Sleep -Milliseconds 1000 }
        } while ([DateTime]::UtcNow -lt $deadline)
        if (-not $ready) {
            throw 'Docker Linux engine did not become ready within 120 seconds. Check Docker Desktop and WSL 2, then retry.'
        }
    }
    $composeArgs = @('compose', '-p', 'processfactory', '--project-directory', $ProjectRoot,
        '--env-file', $EnvFile, '-f', $ComposeFile)
    & $Docker @composeArgs up -d --build --wait --wait-timeout 180
    if ($LASTEXITCODE -ne 0) { throw 'Docker Compose startup failed. See the output above.' }
    Write-Host 'Application: http://localhost:3000'
    Write-Host 'API docs:    http://localhost:3000/api/docs'
    Write-Host 'Stop:        stop-docker.cmd (database volume is preserved)'
} catch {
    Write-Host $_.Exception.Message -ForegroundColor Red
    exit 1
}
