# Sets up Race n Chase on Windows: installs WSL and Docker Desktop if they are
# missing, then builds and starts the game. Start it with setup.bat. Safe to
# run again, for example after pulling a new version.
$ErrorActionPreference = 'Stop'
Set-Location -LiteralPath $PSScriptRoot

function Say($Text) { Write-Host "`n==> $Text" }

function Stop-Setup($Text) {
    Write-Host "`nSetup stopped: $Text" -ForegroundColor Red
    exit 1
}

# Runs a program quietly and tells whether it worked. Windows PowerShell would
# otherwise treat anything the program writes to its error output as a failure.
function Test-Program([scriptblock] $Program) {
    $ErrorActionPreference = 'Continue'
    try { & $Program *> $null } catch { return $false }
    return $LASTEXITCODE -eq 0
}

# Tells whether Docker answers. While Docker Desktop starts, or when it is
# stuck, the question itself can hang, so it gets ten seconds.
function Test-Docker {
    $info = New-Object System.Diagnostics.ProcessStartInfo 'docker', 'info --format {{.ServerVersion}}'
    $info.UseShellExecute = $false
    $info.CreateNoWindow = $true
    $info.RedirectStandardOutput = $true
    $info.RedirectStandardError = $true
    try { $process = [System.Diagnostics.Process]::Start($info) } catch { return $false }
    if ($process.WaitForExit(10000)) { return $process.ExitCode -eq 0 }
    try { $process.Kill() } catch { }
    return $false
}

function Find-DockerDesktop {
    $places = @(
        (Join-Path $env:ProgramFiles 'Docker\Docker'),
        (Join-Path $env:LOCALAPPDATA 'Programs\DockerDesktop')
    )
    foreach ($place in $places) {
        $program = Join-Path $place 'Docker Desktop.exe'
        if (Test-Path -LiteralPath $program) { return $program }
    }
}

function Add-DockerToPath {
    if (Get-Command docker -ErrorAction SilentlyContinue) { return }
    $desktop = Find-DockerDesktop
    if ($desktop) { $env:Path += ';' + (Join-Path (Split-Path $desktop) 'resources\bin') }
}

function Install-Docker {
    Say 'Docker is missing. Checking what it needs'
    if (-not (Test-Program { wsl.exe --status })) {
        Say 'Installing WSL, which Docker needs. Windows asks for permission.'
        try {
            $wsl = Start-Process wsl.exe -ArgumentList '--install', '--no-distribution' -Verb RunAs -Wait -PassThru
        } catch {
            Stop-Setup 'WSL was not installed, because the permission was refused.'
        }
        if ($wsl.ExitCode -ne 0) { Stop-Setup 'WSL could not be installed. Run "wsl --install --no-distribution" as administrator to see why.' }
        Write-Host "`nWSL is installed. Restart Windows, then run setup.bat again."
        exit 0
    }
    if (-not (Get-Command winget -ErrorAction SilentlyContinue)) {
        Stop-Setup 'Install Docker Desktop from https://docs.docker.com/desktop/setup/install/windows-install/, then run setup.bat again.'
    }
    Say 'Installing Docker Desktop'
    winget install --exact --id Docker.DockerDesktop --source winget
    if (-not (Find-DockerDesktop)) { Stop-Setup 'Docker Desktop was not installed. The message above says why.' }
}

function Start-Docker {
    Say 'Checking that Docker is running'
    if (Test-Docker) { return }
    $desktop = Find-DockerDesktop
    if (-not $desktop) { Stop-Setup 'Docker is installed but not running. Start it, then run setup.bat again.' }
    Say 'Starting Docker Desktop. This can take a few minutes. Accept its terms if a window asks for it.'
    Start-Process -FilePath $desktop
    $watch = [System.Diagnostics.Stopwatch]::StartNew()
    while ($watch.Elapsed.TotalMinutes -lt 5) {
        Start-Sleep -Seconds 3
        if (Test-Docker) { return }
        Write-Host ('  Waiting for Docker Desktop, {0} seconds so far' -f [int] $watch.Elapsed.TotalSeconds)
    }
    Stop-Setup 'Docker Desktop is not ready yet. Finish its setup window, then run setup.bat again. If it asks for a restart, do that first.'
}

Add-DockerToPath
if (-not (Get-Command docker -ErrorAction SilentlyContinue)) {
    Install-Docker
    Add-DockerToPath
}
Start-Docker

Say 'Building and starting the game. The first time takes a few minutes.'
# Docker reports its progress on the error output, which must not stop the script.
$ErrorActionPreference = 'Continue'
$version = $null
if (Get-Command git -ErrorAction SilentlyContinue) { $version = git describe --tags --always 2>$null }
docker compose build --build-arg "VERSION=$version"
if ($LASTEXITCODE -eq 0) { docker compose up -d --wait }
if ($LASTEXITCODE -ne 0) { Stop-Setup 'The game did not start. The message above says why.' }

$port = (@(docker compose port game 3000)[0] -split ':')[-1]
$address = $null
if (Get-Command Get-NetIPConfiguration -ErrorAction SilentlyContinue) {
    $address = Get-NetIPConfiguration |
        Where-Object { $_.IPv4DefaultGateway -and $_.NetAdapter.Status -eq 'Up' } |
        ForEach-Object { $_.IPv4Address.IPAddress } |
        Select-Object -First 1
}
Say 'Race n Chase is running'
Write-Host "  On this machine:  http://localhost:$port"
if ($address) { Write-Host "  On your network:  http://${address}:$port" }
Write-Host '  To stop it, run "docker compose down" in this folder. Saved races are kept.'
exit 0
