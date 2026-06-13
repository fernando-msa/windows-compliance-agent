# Windows Compliance Agent Installer
# Configures directories, sets secure permissions, writes configuration, and registers Scheduled Task

param(
    [string]$ApiUrl = "http://localhost:3000/api/agent/collect",
    [string]$ApiKey = "your-secret-api-key-here",
    [int]$IntervalMinutes = 5
)

$BaseDir = "C:\ProgramData\WindowsComplianceAgent"
$ConfigPath = Join-Path $BaseDir "agent.config.json"
$AgentDest = Join-Path $BaseDir "agent.ps1"
$BackupMockPath = Join-Path $BaseDir "backup_status.json"

Write-Host "=== Windows Compliance Agent Installer ===" -ForegroundColor Cyan

# 1. Check Administrator Privileges
$isAdmin = ([Security.Principal.WindowsPrincipal][Security.Principal.WindowsIdentity]::GetCurrent()).IsInRole([Security.Principal.WindowsBuiltInRole]::Administrator)
if (-not $isAdmin) {
    Write-Error "This installer must be run as an Administrator. Please restart PowerShell with administrator privileges."
    exit 1
}

# 2. Create Target Directory
Write-Host "[1/6] Creating directories..." -ForegroundColor White
if (-not (Test-Path $BaseDir)) {
    New-Item -ItemType Directory -Path $BaseDir -Force | Out-Null
}
$cacheDir = Join-Path $BaseDir "cache"
if (-not (Test-Path $cacheDir)) {
    New-Item -ItemType Directory -Path $cacheDir -Force | Out-Null
}

# 3. Harden Folder Permissions (Only SYSTEM and Administrators)
Write-Host "[2/6] Configuring folder permissions (ISO 27001 Access Control)..." -ForegroundColor White
try {
    $acl = Get-Acl $BaseDir
    $acl.SetAccessRuleProtection($true, $false) # Disable inheritance and remove existing permissions
    
    # SYSTEM Permissions
    $systemAccess = New-Object System.Security.AccessControl.FileSystemAccessRule(
        "NT AUTHORITY\SYSTEM", 
        "FullControl", 
        "ContainerInherit,ObjectInherit", 
        "None", 
        "Allow"
    )
    $acl.AddAccessRule($systemAccess)
    
    # Administrators Permissions
    $adminsAccess = New-Object System.Security.AccessControl.FileSystemAccessRule(
        "BUILTIN\Administrators", 
        "FullControl", 
        "ContainerInherit,ObjectInherit", 
        "None", 
        "Allow"
    )
    $acl.AddAccessRule($adminsAccess)
    
    Set-Acl $BaseDir $acl
    Write-Host "Folder permissions hardened successfully." -ForegroundColor Green
} catch {
    Write-Warning "Could not secure folder permissions: $_"
}

# 4. Copy Agent Script
Write-Host "[3/6] Copying agent script..." -ForegroundColor White
$currentScriptDir = Split-Path -Parent $MyInvocation.MyCommand.Path
$sourceAgent = Join-Path $currentScriptDir "agent.ps1"

if (Test-Path $sourceAgent) {
    Copy-Item -Path $sourceAgent -Destination $AgentDest -Force
    Write-Host "Agent script copied to $AgentDest" -ForegroundColor Green
} else {
    Write-Error "Source agent.ps1 not found in $currentScriptDir"
    exit 1
}

# 5. Create Configuration and Backup Template Files
Write-Host "[4/6] Writing configuration file..." -ForegroundColor White
$configPayload = @{
    api_url = $ApiUrl
    api_key = $ApiKey
    interval_minutes = $IntervalMinutes
    backup_status_file = $BackupMockPath
}

$configPayload | ConvertTo-Json -Depth 4 | Out-File -FilePath $ConfigPath -Force -Encoding utf8
Write-Host "Config written to $ConfigPath" -ForegroundColor Green

# Create template backup status log if it doesn't exist
if (-not (Test-Path $BackupMockPath)) {
    Write-Host "Creating mock backup status file..." -ForegroundColor White
    $mockBackup = @{
        last_backup = (Get-Date -Date (Get-Date).ToUniversalTime() -Format "yyyy-MM-ddTHH:mm:ssZ")
        status = "success"
        destination = "Local-Backup-Mock"
        size_bytes = 1073741824
    }
    $mockBackup | ConvertTo-Json -Depth 4 | Out-File -FilePath $BackupMockPath -Force -Encoding utf8
    Write-Host "Mock backup created at $BackupMockPath" -ForegroundColor Green
}

# 6. Test connection with the API by running the agent once
Write-Host "[5/6] Performing connection test with the API..." -ForegroundColor White
try {
    # Run the copied agent script once to test
    & $AgentDest
    
    # Read the log to verify success
    $logContent = Get-Content -Path (Join-Path $BaseDir "agent.log") -Tail 10
    if ($logContent -match "Payload successfully sent" -or $logContent -match "Payload sent successfully") {
        Write-Host "API Connection Test: SUCCESS!" -ForegroundColor Green
    } else {
        Write-Warning "API Connection Test: FAILED to send payload. Details are in the logs (C:\ProgramData\WindowsComplianceAgent\agent.log). Please verify API_URL and network connectivity."
    }
} catch {
    Write-Warning "Failed to execute agent.ps1 during test: $_"
}

# 7. Register Scheduled Task
Write-Host "[6/6] Registering Scheduled Task..." -ForegroundColor White
$taskName = "WindowsComplianceAgent"

# Clean up existing task if it exists
if (Get-ScheduledTask -TaskName $taskName -ErrorAction SilentlyContinue) {
    Write-Host "Removing existing scheduled task..."
    Unregister-ScheduledTask -TaskName $taskName -Confirm:$false | Out-Null
}

try {
    $action = New-ScheduledTaskAction -Execute "powershell.exe" -Argument "-ExecutionPolicy Bypass -File `"$AgentDest`""
    
    # Trigger: Runs daily, repeating every 5 minutes (or configurable interval)
    $repetitionSpan = New-TimeSpan -Minutes $IntervalMinutes
    $trigger = New-ScheduledTaskTrigger -Once -At (Get-Date).AddMinutes(1) -RepetitionInterval $repetitionSpan
    
    # Run as SYSTEM
    $principal = New-ScheduledTaskPrincipal -UserId "NT AUTHORITY\SYSTEM" -LogonType ServiceAccount -RunLevel Highest
    
    # Settings (Run when on battery, start when available if missed)
    $settings = New-ScheduledTaskSettingsSet -AllowStartIfOnBatteries -DontStopIfGoingOnBatteries -StartWhenAvailable
    
    Register-ScheduledTask -TaskName $taskName -Action $action -Trigger $trigger -Principal $principal -Settings $settings -Force | Out-Null
    
    Write-Host "Scheduled Task '$taskName' registered successfully!" -ForegroundColor Green
    Write-Host "The task will run automatically every $IntervalMinutes minutes under the SYSTEM account." -ForegroundColor Green
} catch {
    Write-Error "Failed to register Scheduled Task: $_"
    exit 1
}

Write-Host "`nInstallation Completed successfully!" -ForegroundColor Green
Write-Host "All agent operations logged to: C:\ProgramData\WindowsComplianceAgent\agent.log" -ForegroundColor Green
