param(
    [string]$BaseUrl = "http://127.0.0.1:3000",
    [string]$TaskPrefix = "GestionDynamicsMeli",
    [ValidateRange(5, 1440)]
    [int]$IntervalMinutes = 60,
    [switch]$EnableReconcile
)

$ErrorActionPreference = "Stop"
$appDir = Split-Path -Parent $PSScriptRoot
$runner = Join-Path $PSScriptRoot "invoke-meli-sync.ps1"
$powerShell = (Get-Command powershell.exe).Source

if (-not (Test-Path -LiteralPath $runner)) {
    throw "No se encontro $runner"
}

$principal = New-ScheduledTaskPrincipal -UserId "SYSTEM" -LogonType ServiceAccount -RunLevel Highest
$settings = New-ScheduledTaskSettingsSet -MultipleInstances IgnoreNew -StartWhenAvailable -ExecutionTimeLimit (New-TimeSpan -Minutes 20)

$incrementalAction = New-ScheduledTaskAction -Execute $powerShell -WorkingDirectory $appDir -Argument "-NoProfile -NonInteractive -ExecutionPolicy Bypass -File `"$runner`" -Mode incremental -BaseUrl `"$BaseUrl`""
$incrementalTrigger = New-ScheduledTaskTrigger -Once -At (Get-Date).AddMinutes(1) -RepetitionInterval (New-TimeSpan -Minutes $IntervalMinutes)
Register-ScheduledTask -TaskName "$TaskPrefix-Incremental" -Action $incrementalAction -Trigger $incrementalTrigger -Principal $principal -Settings $settings -Description "Sincroniza devoluciones Mercado Libre cada $IntervalMinutes minutos." -Force | Out-Null

if ($EnableReconcile) {
    $reconcileAction = New-ScheduledTaskAction -Execute $powerShell -WorkingDirectory $appDir -Argument "-NoProfile -NonInteractive -ExecutionPolicy Bypass -File `"$runner`" -Mode reconcile -BaseUrl `"$BaseUrl`""
    $reconcileTrigger = New-ScheduledTaskTrigger -Daily -At "02:30"
    Register-ScheduledTask -TaskName "$TaskPrefix-Reconcile" -Action $reconcileAction -Trigger $reconcileTrigger -Principal $principal -Settings $settings -Description "Reconcilia 15 dias de devoluciones Mercado Libre." -Force | Out-Null
} else {
    $reconcileTask = Get-ScheduledTask -TaskName "$TaskPrefix-Reconcile" -ErrorAction SilentlyContinue
    if ($reconcileTask) {
        Disable-ScheduledTask -TaskName "$TaskPrefix-Reconcile" | Out-Null
    }
}

Write-Host "Tarea incremental configurada cada $IntervalMinutes minutos: $TaskPrefix-Incremental"
Write-Host $(if ($EnableReconcile) { "Reconciliacion habilitada: $TaskPrefix-Reconcile" } else { "Reconciliacion deshabilitada." })
