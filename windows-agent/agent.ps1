# Windows Compliance Agent (ISO 27001)
# Collects compliance metrics, saves/retries on connection failures, and posts to Next.js API

param (
    [switch]$Loop,
    [string]$ConfigPath = "C:\ProgramData\WindowsComplianceAgent\agent.config.json"
)

# Default configuration settings
$DefaultConfig = @{
    api_url = "http://localhost:3000/api/agent/collect"
    api_key = "your-secret-api-key-here"
    interval_minutes = 5
    backup_status_file = "C:\ProgramData\WindowsComplianceAgent\backup_status.json"
}

# Directories and files
$BaseDir = "C:\ProgramData\WindowsComplianceAgent"
$LogFile = Join-Path $BaseDir "agent.log"
$CacheDir = Join-Path $BaseDir "cache"

# Ensure directories exist
if (-not (Test-Path $BaseDir)) { New-Item -ItemType Directory -Path $BaseDir -Force | Out-Null }
if (-not (Test-Path $CacheDir)) { New-Item -ItemType Directory -Path $CacheDir -Force | Out-Null }

# Logging function
function Write-Log {
    param(
        [string]$Message,
        [string]$Level = "INFO"
    )
    $timestamp = (Get-Date).ToString("yyyy-MM-dd HH:mm:ss")
    $logLine = "[$timestamp] [$Level] $Message"
    Write-Output $logLine
    try {
        Add-Content -Path $LogFile -Value $logLine -Force
    } catch {
        Write-Warning "Could not write to log file: $_"
    }
}

# Load configuration
function Load-Config {
    if (Test-Path $ConfigPath) {
        try {
            $content = Get-Content -Path $ConfigPath -Raw -ErrorAction Stop
            $json = ConvertFrom-Json $content -ErrorAction Stop
            Write-Log "Configuration loaded successfully from $ConfigPath"
            return $json
        } catch {
            Write-Log "Failed to load config from $ConfigPath, using defaults. Error: $_" "WARN"
        }
    } else {
        Write-Log "Config file not found at $ConfigPath. Creating default config..."
        try {
            $DefaultConfig | ConvertTo-Json -Depth 4 | Out-File -FilePath $ConfigPath -Force -Encoding utf8
        } catch {
            Write-Log "Failed to write default config file: $_" "WARN"
        }
    }
    return [PSCustomObject]$DefaultConfig
}

# --- COMPLIANCE CHECK FUNCTIONS ---

# A.9.2.1: Local Inactive Users > 90 Days
function Get-InactiveUsers {
    Write-Log "Running Check A.9.2.1 (Local Inactive Users)"
    $inactiveUsers = @()
    $threshold = (Get-Date).AddDays(-90)
    
    try {
        $localUsers = Get-LocalUser -ErrorAction Stop
        foreach ($user in $localUsers) {
            if (-not $user.Enabled) { continue }
            
            # Exclude standard built-in accounts
            if ($user.Name -eq "Administrator" -or $user.Name -eq "Guest" -or $user.Name -eq "DefaultAccount" -or $user.Name -eq "WDAGUtilityAccount") {
                if ($null -eq $user.LastLogon) { continue }
            }
            
            $isInactive = $false
            $lastLogonStr = "Never"
            if ($user.LastLogon) {
                if ($user.LastLogon -lt $threshold) {
                    $isInactive = $true
                    $lastLogonStr = $user.LastLogon.ToString("yyyy-MM-dd HH:mm:ss")
                }
            } else {
                # Never logged in, check when password was last set as a backup indicator
                $passwordLastSet = $user.PasswordLastSet
                if ($passwordLastSet -and ($passwordLastSet -lt $threshold)) {
                    $isInactive = $true
                    $lastLogonStr = "Never (Password Last Set: $($passwordLastSet.ToString('yyyy-MM-dd')))"
                }
            }
            
            if ($isInactive) {
                $inactiveUsers += @{
                    Username = $user.Name
                    LastLogon = $lastLogonStr
                    Description = $user.Description
                }
            }
        }
    } catch {
        Write-Log "Get-LocalUser failed, falling back to ADSI. Error: $_" "WARN"
        try {
            $computer = [ADSI]"WinNT://$env:COMPUTERNAME"
            foreach ($child in $computer.Children) {
                if ($child.SchemaClassName -eq 'User') {
                    $username = $child.Name
                    $userFlags = $child.UserFlags.Value
                    $disabled = ($userFlags -band 2) -eq 2
                    if ($disabled) { continue }
                    
                    if ($username -eq "Administrator" -or $username -eq "Guest" -or $username -eq "DefaultAccount" -or $username -eq "WDAGUtilityAccount") {
                        continue
                    }
                    
                    $lastLogin = $null
                    try { $lastLogin = $child.LastLogin.Value } catch {}
                    
                    if ($null -ne $lastLogin) {
                        if ($lastLogin -lt $threshold) {
                            $inactiveUsers += @{
                                Username = $username
                                LastLogon = $lastLogin.ToString("yyyy-MM-dd HH:mm:ss")
                                Description = ""
                            }
                        }
                    }
                }
            }
        } catch {
            Write-Log "ADSI fallback failed: $_" "ERROR"
        }
    }
    
    $status = if ($inactiveUsers.Count -gt 0) { "FAIL" } else { "PASS" }
    return [PSCustomObject]@{
        status = $status
        details = $inactiveUsers
    }
}

# A.12.6.1: Windows Update Pending > 30 Days
function Get-WindowsUpdateStatus {
    Write-Log "Running Check A.12.6.1 (Windows Update Status)"
    $pendingUpdates = @()
    $lastSuccessDate = $null
    $status = "PASS"
    
    try {
        # Get history of updates to check last success
        $updateSession = New-Object -ComObject Microsoft.Update.Session
        $updateSearcher = $updateSession.CreateUpdateSearcher()
        $historyCount = $updateSearcher.GetTotalHistoryCount()
        if ($historyCount -gt 0) {
            $history = $updateSearcher.QueryHistory(0, $historyCount)
            $lastSuccess = $history | Where-Object { $_.ResultCode -eq 2 } | Select-Object -First 1
            if ($lastSuccess) {
                $lastSuccessDate = $lastSuccess.Date
            }
        }
        
        # Search for missing software updates
        $searchResult = $updateSearcher.Search("IsInstalled=0 and Type='Software' and IsHidden=0")
        foreach ($update in $searchResult.Updates) {
            $kb = ""
            if ($update.KBArticleIDs) { $kb = $update.KBArticleIDs -join ", " }
            $pendingUpdates += @{
                Title = $update.Title
                KB = $kb
                MsrcSeverity = $update.MsrcSeverity
            }
        }
        
        # Logic: If pending updates exist AND last successful install was > 30 days ago, it's a FAIL.
        # If there are updates pending but last install was in the last 30 days, it's a WARN.
        $thirtyDaysAgo = (Get-Date).AddDays(-30)
        if ($pendingUpdates.Count -gt 0) {
            if ($null -eq $lastSuccessDate -or $lastSuccessDate -lt $thirtyDaysAgo) {
                $status = "FAIL"
            } else {
                $status = "WARN"
            }
        }
    } catch {
        Write-Log "Windows Update query failed: $_" "ERROR"
        $status = "FAIL"
        $pendingUpdates += @{ Error = $_.Exception.Message }
    }
    
    return [PSCustomObject]@{
        status = $status
        details = @{
            pending_count = $pendingUpdates.Count
            last_successful_update = if ($lastSuccessDate) { $lastSuccessDate.ToString("yyyy-MM-dd HH:mm:ss") } else { "Unknown" }
            pending_updates = $pendingUpdates
        }
    }
}

# A.12.2.1: Windows Defender Active + scan in last 7 days
function Get-AntivirusStatus {
    Write-Log "Running Check A.12.2.1 (Antivirus Status)"
    $status = "PASS"
    $details = @{}
    
    try {
        $defender = Get-MpComputerStatus -ErrorAction Stop
        
        $amEnabled = $defender.AMServiceEnabled
        $avEnabled = $defender.AntivirusEnabled
        $rtpEnabled = $defender.RealTimeProtectionEnabled
        $quickScanAge = $defender.QuickScanAge
        $fullScanAge = $defender.FullScanAge
        
        $details = @{
            am_service_enabled = $amEnabled
            antivirus_enabled = $avEnabled
            real_time_protection = $rtpEnabled
            quick_scan_age_days = $quickScanAge
            full_scan_age_days = $fullScanAge
            last_quick_scan = if ($defender.QuickScanEndTime) { $defender.QuickScanEndTime.ToString("yyyy-MM-dd HH:mm:ss") } else { "Never" }
            last_full_scan = if ($defender.FullScanEndTime) { $defender.FullScanEndTime.ToString("yyyy-MM-dd HH:mm:ss") } else { "Never" }
        }
        
        # If Defender or AM Service is disabled, FAIL.
        if (-not $amEnabled -or -not $avEnabled) {
            $status = "FAIL"
        }
        # If scans are > 7 days old, FAIL. (QuickScanAge and FullScanAge can be MaxValue if never run)
        elseif (($quickScanAge -gt 7 -or $quickScanAge -eq 4294967295) -and ($fullScanAge -gt 7 -or $fullScanAge -eq 4294967295)) {
            $status = "FAIL"
        }
        # If RealTimeProtection is disabled, WARN.
        elseif (-not $rtpEnabled) {
            $status = "WARN"
        }
    } catch {
        Write-Log "Antivirus Defender check failed: $_" "ERROR"
        $status = "FAIL"
        $details = @{ error = $_.Exception.Message }
    }
    
    return [PSCustomObject]@{
        status = $status
        details = $details
    }
}

# A.16.1.7: Critical Security Events in last 24h
function Get-SecurityEventsStatus {
    Write-Log "Running Check A.16.1.7 (Security Events Check)"
    $status = "PASS"
    $eventIds = @(4625, 4648, 4672, 4720)
    $startTime = (Get-Date).AddDays(-1)
    
    $counts = @{
        "4625" = 0
        "4648" = 0
        "4672" = 0
        "4720" = 0
    }
    
    $recentEvents = @()
    
    try {
        $rawEvents = Get-WinEvent -FilterHashtable @{LogName='Security'; Id=$eventIds; StartTime=$startTime} -ErrorAction SilentlyContinue
        
        if ($rawEvents) {
            foreach ($event in $rawEvents) {
                $id = $event.Id.ToString()
                $counts[$id] += 1
                
                if ($recentEvents.Count -lt 20) {
                    $msg = $event.Message
                    if ($msg.Length -gt 250) { $msg = $msg.Substring(0, 250) + "..." }
                    
                    $recentEvents += @{
                        id = $event.Id
                        time_created = $event.TimeCreated.ToString("yyyy-MM-dd HH:mm:ss")
                        message = $msg
                    }
                }
            }
            
            # Policy rules:
            # - If user creation occurs (4720), trigger WARN for auditor check.
            # - If special privilege logons (4672) is unusually high (> 50), trigger WARN.
            # - If login failures (4625) is high (> 20), trigger WARN.
            if ($counts["4720"] -gt 0) {
                $status = "WARN"
            } elseif ($counts["4625"] -gt 20) {
                $status = "WARN"
            } elseif ($counts["4672"] -gt 50) {
                $status = "WARN"
            }
        }
    } catch {
        Write-Log "Failed to query security events: $_" "ERROR"
        $status = "FAIL"
        $recentEvents += @{ Error = $_.Exception.Message }
    }
    
    return [PSCustomObject]@{
        status = $status
        details = @{
            counts = $counts
            recent = $recentEvents
        }
    }
}

# A.17.1.1: Backup Success Check
function Get-BackupStatus {
    param(
        [string]$backupFilePath
    )
    Write-Log "Running Check A.17.1.1 (Backup Success Check on $backupFilePath)"
    $status = "FAIL"
    $details = @{}
    
    if (-not (Test-Path $backupFilePath)) {
        $details = @{ error = "Backup status log file not found at '$backupFilePath'." }
        return [PSCustomObject]@{
            status = "FAIL"
            details = $details
        }
    }
    
    try {
        $content = Get-Content -Path $backupFilePath -Raw -ErrorAction Stop
        $backupLog = ConvertFrom-Json $content -ErrorAction Stop
        
        $lastBackupStr = $backupLog.last_backup
        $backupStatus = $backupLog.status
        
        $lastBackupDate = [DateTime]::Parse($lastBackupStr)
        $twentyFourHoursAgo = (Get-Date).AddDays(-1)
        
        $details = @{
            last_backup = $lastBackupStr
            backup_status = $backupStatus
            destination = $backupLog.destination
            size_bytes = $backupLog.size_bytes
        }
        
        if ($backupStatus -eq "success" -and $lastBackupDate -ge $twentyFourHoursAgo) {
            $status = "PASS"
        } else {
            $status = "FAIL"
        }
    } catch {
        Write-Log "Backup file parsing error: $_" "ERROR"
        $status = "FAIL"
        $details = @{ error = "Invalid backup file format or parsing error. $_" }
    }
    
    return [PSCustomObject]@{
        status = $status
        details = $details
    }
}

# --- METRICS SENDER & LOCAL CACHE RETRY ---

function Send-Payload {
    param(
        [object]$Payload,
        [object]$Config
    )
    
    $headers = @{
        "Content-Type" = "application/json"
        "X-API-Key"    = $Config.api_key
        "Authorization" = "Bearer $($Config.api_key)"
    }
    
    $bodyJson = ConvertTo-Json $Payload -Depth 10 -Compress
    
    try {
        Write-Log "Sending payload to $($Config.api_url)..."
        $response = Invoke-RestMethod -Uri $Config.api_url -Method Post -Body $bodyJson -Headers $headers -TimeoutSec 15
        Write-Log "Payload successfully sent. Server response: $response"
        return $true
    } catch {
        Write-Log "Failed to send payload: $_" "ERROR"
        return $false
    }
}

function Save-PayloadToCache {
    param(
        [object]$Payload
    )
    $timestamp = (Get-Date).ToString("yyyyMMdd_HHmmss")
    $cacheFile = Join-Path $CacheDir "metrics_$timestamp.json"
    try {
        $Payload | ConvertTo-Json -Depth 10 -Compress | Out-File -FilePath $cacheFile -Encoding utf8
        Write-Log "Metrics saved offline to cache: $cacheFile"
    } catch {
        Write-Log "Failed to save metrics to cache: $_" "ERROR"
    }
}

function Retry-CachedPayloads {
    param(
        [object]$Config
    )
    
    $cachedFiles = Get-ChildItem -Path $CacheDir -Filter "metrics_*.json" | Sort-Object CreationTime
    if ($cachedFiles.Count -eq 0) {
        return
    }
    
    Write-Log "Found $($cachedFiles.Count) cached offline payloads. Attempting resend..."
    
    foreach ($file in $cachedFiles) {
        try {
            $content = Get-Content -Path $file.FullName -Raw
            $payload = ConvertFrom-Json $content
            
            # Attempt to send
            $success = Send-Payload -Payload $payload -Config $Config
            if ($success) {
                Write-Log "Successfully sent cached payload $($file.Name). Deleting cache file."
                Remove-Item -Path $file.FullName -Force
            } else {
                Write-Log "API is still unreachable. Stopping cache resend queue." "WARN"
                break
            }
        } catch {
            Write-Log "Error processing cached file $($file.Name): $_. Deleting corrupt file." "ERROR"
            Remove-Item -Path $file.FullName -Force
        }
    }
}

# --- MAIN RUNNER ---

function Run-ComplianceCheck {
    param(
        [object]$Config
    )
    
    Write-Log "--------------------------------------------"
    Write-Log "Starting ISO 27001 Compliance Metrics Collection"
    
    # 1. Execute all checks
    $a921 = Get-InactiveUsers
    $a1261 = Get-WindowsUpdateStatus
    $a1221 = Get-AntivirusStatus
    $a1617 = Get-SecurityEventsStatus
    $a1711 = Get-BackupStatus -backupFilePath $Config.backup_status_file
    
    # 2. Determine Overall Status
    # FAIL if any checks FAIL. WARN if no FAIL but at least one WARN. PASS if all PASS.
    $statuses = @($a921.status, $a1261.status, $a1221.status, $a1617.status, $a1711.status)
    $overallStatus = "PASS"
    if ($statuses -contains "FAIL") {
        $overallStatus = "FAIL"
    } elseif ($statuses -contains "WARN") {
        $overallStatus = "WARN"
    }
    
    Write-Log "Checks completed. Overall Status: $overallStatus"
    
    # 3. Formulate Payload
    $ipAddresses = (Get-NetIPAddress -AddressFamily IPv4 | Where-Object { $_.IPAddress -notlike "127.*" -and $_.InterfaceAlias -notlike "*Loopback*" }).IPAddress
    $primaryIp = if ($ipAddresses) { $ipAddresses[0] } else { "127.0.0.1" }
    
    $osVersion = (Get-CimInstance Win32_OperatingSystem).Caption + " (" + (Get-CimInstance Win32_OperatingSystem).Version + ")"
    
    $payload = @{
        hostname = $env:COMPUTERNAME
        ipAddress = $primaryIp
        osVersion = $osVersion
        collectedAt = (Get-Date -Date (Get-Date).ToUniversalTime() -Format "yyyy-MM-ddTHH:mm:ssZ")
        metrics = @{
            a921 = $a921
            a1261 = $a1261
            a1221 = $a1221
            a1617 = $a1617
            a1711 = $a1711
            overallStatus = $overallStatus
        }
    }
    
    # 4. Send metrics or cache on failure
    $sent = Send-Payload -Payload $payload -Config $Config
    if ($sent) {
        # Trigger retry of any previous cached payloads
        Retry-CachedPayloads -Config $Config
    } else {
        Save-PayloadToCache -Payload $payload
    }
    
    Write-Log "ISO 27001 Compliance Check finished."
}

# --- EXECUTION LOOP ---

$Config = Load-Config

if ($Loop) {
    Write-Log "Agent running in continuous loop mode (Interval: $($Config.interval_minutes) minutes)."
    while ($true) {
        Run-ComplianceCheck -Config $Config
        Start-Sleep -Seconds ($Config.interval_minutes * 60)
    }
} else {
    Write-Log "Agent running in single-execution mode."
    Run-ComplianceCheck -Config $Config
}
