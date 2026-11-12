param(
    [ValidateSet("initial", "incremental", "reconcile")]
    [string]$Mode = "incremental",
    [ValidateSet("tl-puma", "latin-brands")]
    [string]$AppKey,
    [string]$BaseUrl = "http://127.0.0.1:3000"
)

$ErrorActionPreference = "Stop"
$appDir = Split-Path -Parent $PSScriptRoot
$envFile = Join-Path $appDir ".env.local"

if (-not (Test-Path -LiteralPath $envFile)) {
    throw ".env.local no encontrado en $appDir"
}

$secret = $null
foreach ($line in Get-Content -LiteralPath $envFile) {
    if ($line -match '^\s*MELI_INTERNAL_SYNC_SECRET\s*=\s*(.+?)\s*$') {
        $secret = $matches[1].Trim().Trim('"').Trim("'")
        break
    }
}

if ([string]::IsNullOrWhiteSpace($secret)) {
    throw "MELI_INTERNAL_SYNC_SECRET no configurado."
}

$timestamp = [DateTimeOffset]::UtcNow.ToUnixTimeMilliseconds().ToString()
$requestBody = @{ mode = $Mode }
if (-not [string]::IsNullOrWhiteSpace($AppKey)) {
    $requestBody.appKey = $AppKey
}
$body = $requestBody | ConvertTo-Json -Compress
$payload = "$timestamp.$body"
$hmac = [System.Security.Cryptography.HMACSHA256]::new([System.Text.Encoding]::UTF8.GetBytes($secret))
try {
    $signatureBytes = $hmac.ComputeHash([System.Text.Encoding]::UTF8.GetBytes($payload))
    $signature = -join ($signatureBytes | ForEach-Object { $_.ToString("x2") })
} finally {
    $hmac.Dispose()
}

$headers = @{
    "x-meli-timestamp" = $timestamp
    "x-meli-signature" = $signature
}

Invoke-RestMethod -Method Post -Uri "$($BaseUrl.TrimEnd('/'))/api/internal/meli/sync" -Headers $headers -ContentType "application/json" -Body $body
