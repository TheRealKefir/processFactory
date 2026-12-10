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
    throw 'Docker CLI was not found. Install Docker Desktop, then retry.'
}

try {
    foreach ($required in @($EnvFile, $ComposeFile)) {
        if (-not (Test-Path -LiteralPath $required -PathType Leaf)) {
            throw "Required project file is missing: $required. See README.md."
        }
    }
    $Docker = Find-Docker
    $env:PATH = (Split-Path -Parent $Docker) + [IO.Path]::PathSeparator + $env:PATH
    $composeArgs = @('compose', '-p', 'processfactory', '--project-directory', $ProjectRoot,
        '--env-file', $EnvFile, '-f', $ComposeFile)
    & $Docker @composeArgs stop
    if ($LASTEXITCODE -ne 0) { throw 'Docker Compose stop failed. See the output above.' }
    Write-Host 'Process Factory containers stopped. Database volume was preserved.'
} catch {
    Write-Host $_.Exception.Message -ForegroundColor Red
    exit 1
}
