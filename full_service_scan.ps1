# ==========================================
# Script:  full_service_scan.ps1
# Purpose: Deep scan of open ports, running processes, and binary locations on Windows.
#          Identifies "Purpose" based on a list of common applications.
# ==========================================

# 1. Configuration & Storage
# This script requires administrator privileges to access all process information.
#requires -RunAsAdministrator

$configFile = "$env:USERPROFILE\.project_host_target"
if (-not (Test-Path $configFile)) {
    Write-Error "ERROR: $configFile not found."
    exit 1
}
$projectRoot = Get-Content $configFile -Head 1
$scanFile = "$projectRoot\system_scan_$(Get-Date -Format 'yyyyMMdd_HHmmss').txt"

# Create the directory if it doesn't exist
$scanDir = Split-Path $scanFile -Parent
if (-not (Test-Path $scanDir)) {
    New-Item -ItemType Directory -Path $scanDir | Out-Null
}

$header = "INITIATING DEEP SYSTEM SCAN..."
$header | Tee-Object -FilePath $scanFile
"Target Host: $(hostname)" | Tee-Object -FilePath $scanFile -Append
"Output Log:  $scanFile" | Tee-Object -FilePath $scanFile -Append
"-----------------------------------------------------------------------------------------------------------------" | Tee-Object -FilePath $scanFile -Append
$tableHeader = "{0,-10} | {1,-20} | {2,-45} | {3,-30}" -f "PORT", "SERVICE", "BINARY PATH", "LIKELY PURPOSE"
$tableHeader | Tee-Object -FilePath $scanFile -Append
"-----------------------------------------------------------------------------------------------------------------" | Tee-Object -FilePath $scanFile -Append

# 2. Scanning Logic
# Get all TCP listeners and UDP endpoints, then find the owning process for each
$tcpListeners = Get-NetTCPConnection -State Listen -ErrorAction SilentlyContinue
$udpEndpoints = Get-NetUDPEndpoint -ErrorAction SilentlyContinue
$allConnections = @()
if ($tcpListeners) { $allConnections += $tcpListeners }
if ($udpEndpoints) { $allConnections += $udpEndpoints }

$results = foreach ($conn in $allConnections) {
    $port = $conn.LocalPort
    $pid = $conn.OwningProcess

    if ($pid -eq 0 -or $pid -eq 4) { continue } # Skip System Idle Process and System process for less noise

    $process = Get-Process -Id $pid -ErrorAction SilentlyContinue
    if (-not $process) { continue }

    # 5. Resolve Binary Path
    $processName = $process.ProcessName
    $exePath = $process.Path

    # 6. Determine Purpose
    $purpose = "Unknown Service"
    $commandLine = (Get-CimInstance -Query "SELECT CommandLine FROM Win32_Process WHERE ProcessId = $pid").CommandLine

    switch -Wildcard ($processName) {
        "lighttpd"      { $purpose = "Web Dashboard (Main HTTP)" }
        "sshd"          { $purpose = "SSH / VS Code Tunnel" }
        "readsb"        { $purpose = "ADS-B Decoder (SDR Data)" }
        "tar1090"       { $purpose = "Map Interface Backend" }
        "ttyd"          { $purpose = "Web Terminal Service" }
        "fr24feed"      { $purpose = "FlightRadar24 Feeder" }
        "piaware"       { $purpose = "FlightAware Management" }
        "python"        {
            if ($commandLine -match "antenna_lab" -or $commandLine -match "app.py") {
                $purpose = "Antenna Lab (Physics Engine)"
            }
            elseif ($commandLine -match "glances") {
                $purpose = "Glances Telemetry"
            }
            elseif ($commandLine -match "mlat-client") {
                $purpose = "MLAT Sync Client"
            }
            elseif ($commandLine -match "feed-adsbx") {
                $purpose = "ADS-B Exchange Feeder"
            }
        }
        "cloudflared"   { $purpose = "Cloudflare Tunnel (Remote)" }
        "RustDesk"      { $purpose = "Remote Desktop Service" }
        "mDNSResponder" { $purpose = "mDNS / Bonjour Service" }
        "svchost"       { $purpose = "Windows Service Host" }
        "Code"          { $purpose = "VS Code Editor" }
        "powershell"    { $purpose = "PowerShell Process" }
        "msedge"        { $purpose = "Microsoft Edge Browser" }
        "nginx"         { $purpose = "NGINX Web Server" }
        "httpd"         { $purpose = "Apache Web Server" }
        "caddy"         { $purpose = "Caddy Web Server" }
        "explorer"      { $purpose = "Windows Explorer Shell" }
        "lsass"         { $purpose = "Local Security Authority" }
        default         {
            if ($process.Description) {
                $purpose = $process.Description
            }
        }
    }

    # Truncate path if it's too long for the column
    $displayPath = if ($exePath.Length -gt 45) { "$($exePath.Substring(0, 42))..." } else { $exePath }

    # 7. Output Row Object
    [PSCustomObject]@{
        Port = $port
        ProcessName = $processName
        ExePath = $displayPath
        Purpose = $purpose
        OriginalExePath = $exePath # For full details if needed later
    }
}

# Sort results by Port number and remove duplicates
$sortedResults = $results | Sort-Object -Property Port -Unique

foreach ($r in $sortedResults) {
    $line = "{0,-10} | {1,-20} | {2,-45} | {3,-30}" -f $r.Port, $r.ProcessName, $r.ExePath, $r.Purpose
    $line | Tee-Object -FilePath $scanFile -Append
}


"-----------------------------------------------------------------------------------------------------------------" | Tee-Object -FilePath $scanFile -Append
"SCAN COMPLETE. Saved to: $scanFile" | Tee-Object -FilePath $scanFile -Append
