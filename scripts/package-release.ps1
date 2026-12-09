param([switch]$SkipBuild, [switch]$SourceOnly)

$ErrorActionPreference = 'Stop'
$appRoot = [IO.Path]::GetFullPath((Split-Path -Parent $PSScriptRoot))
Push-Location $appRoot
try {
    if (-not $SkipBuild -and -not $SourceOnly) {
        & npm.cmd run build
        if ($LASTEXITCODE -ne 0) { throw 'Fallo la compilacion.' }
    }
    $buildIdFile = Join-Path $appRoot '.next\BUILD_ID'
    if (-not $SourceOnly -and -not (Test-Path -LiteralPath $buildIdFile)) { throw 'Falta una compilacion de produccion completa.' }
    $releaseTime = [TimeZoneInfo]::ConvertTimeBySystemTimeZoneId([DateTime]::UtcNow, 'Pacific SA Standard Time')
    $kind = if ($SourceOnly) { 'fuentes' } else { 'completo' }
    $releaseName = 'gestion-dynamics-dashboard-' + $kind + '-' + $releaseTime.ToString('yyyyMMdd-HHmmss')
    $artifactRoot = Join-Path $appRoot 'artifacts'
    $releaseDir = Join-Path $artifactRoot $releaseName
    $archive = Join-Path $artifactRoot ($releaseName + '.zip')
    if ((Test-Path -LiteralPath $releaseDir) -or (Test-Path -LiteralPath $archive)) { throw 'Ya existe este paquete.' }
    New-Item -ItemType Directory -Path $releaseDir -Force | Out-Null

    # Allowlist: current sources/configuration; no credentials, caches or root node_modules.
    if (-not $SourceOnly) {
    New-Item -ItemType Directory -Path (Join-Path $releaseDir '.next') -Force | Out-Null
    foreach ($name in @('server', 'static', 'node_modules')) {
        $source = Join-Path $appRoot ('.next\' + $name)
        if (Test-Path -LiteralPath $source) { Copy-Item -LiteralPath $source -Destination (Join-Path $releaseDir '.next') -Recurse }
    }
    Get-ChildItem -LiteralPath (Join-Path $appRoot '.next') -File -Force |
        Where-Object { $_.Extension -in @('.json', '.js') -or $_.Name -eq 'BUILD_ID' } |
        Copy-Item -Destination (Join-Path $releaseDir '.next')
    }
    foreach ($name in @('package.json', 'package-lock.json', 'next.config.ts', '.env.example', 'tsconfig.json', 'next-env.d.ts', 'middleware.ts', 'postcss.config.mjs', 'eslint.config.mjs', '.gitignore', 'README.md')) {
        Copy-Item -LiteralPath (Join-Path $appRoot $name) -Destination $releaseDir
    }
    $examplePath = Join-Path $releaseDir '.env.example'
    $example = [IO.File]::ReadAllText($examplePath)
    $example = [regex]::Replace($example, '(?im)^([A-Z0-9_]*(?:PASSWORD|TOKEN|SECRET|APP_KEY|USERNAME|SQL_USER|USERS_JSON_B64|CONNECTION_STRING|API_KEY)[A-Z0-9_]*\s*=)[^\r\n]*', '$1')
    [IO.File]::WriteAllText($examplePath, $example, (New-Object Text.UTF8Encoding($false)))
    foreach ($name in @('app', 'lib', 'public', 'scripts', 'docs', '.github')) {
        Copy-Item -LiteralPath (Join-Path $appRoot $name) -Destination $releaseDir -Recurse
    }
    $buildId = if ($SourceOnly) { $null } else { (Get-Content -LiteralPath $buildIdFile -Raw).Trim() }
    $manifest = @{
        name = $releaseName
        createdAtChile = $releaseTime.ToString('yyyy-MM-dd HH:mm:ss')
        buildId = $buildId
        includesSource = $true
        includesBuild = -not [bool]$SourceOnly
        gitCommit = ((& git rev-parse HEAD) | Out-String).Trim()
        includesWorkingTreeChanges = $true
        runtime = 'Node.js >= 20.9.0'
        start = 'npm run start -- -p 3000'
        dependencies = 'npm ci (antes de iniciar; no se incluye node_modules)'
    }
    $manifest | ConvertTo-Json | Set-Content -LiteralPath (Join-Path $releaseDir 'RELEASE.json') -Encoding UTF8
    @'
CODIGO ACTUALIZADO - GESTION DYNAMICS DASHBOARD

Incluye trazabilidad EIT/MODDO/Hermes/VTEX, selector de kardex y correccion de tiendas de pickeo.
Requisitos: Windows y Node.js >= 20.9.0 con npm.

ACTUALIZACION
1. Detener SOLO el servicio/proceso de esta aplicacion. Respaldar su carpeta actual.
2. Extraer el ZIP en una carpeta limpia. Conservar el .env.local del servidor y copiarlo a esa carpeta.
3. Abrir PowerShell en la carpeta extraida y ejecutar:
   npm ci
   npm run build
   npm run start -- -p 3000
   Usar el puerto de la instalacion existente si es distinto.
4. Si se usa NSSM/IIS, mantener la configuracion del puerto y del proxy.
   El servicio debe apuntar a la carpeta de esta version. Iniciarlo y verificar el acceso.

Este ZIP incluye app/, lib/, middleware y configuracion actualizados: recompilar genera la version nueva.
El paquete COMPLETO tambien contiene .next compilado y permite omitir npm run build.
El paquete FUENTES requiere npm run build antes de iniciar.
No mezclar la carpeta .next con otra version.
No se incluye .env.local ni credenciales. No ejecutar migraciones/recrear usuarios para esta actualizacion.
Pickeo utiliza horas corridas (24 horas), no horas laborales.
Para revertir: detener esta app, restaurar carpeta/configuracion anterior y volver a iniciarla.
'@ | Set-Content -LiteralPath (Join-Path $releaseDir 'LEEME-ACTUALIZACION.txt') -Encoding UTF8
    Add-Type -AssemblyName System.IO.Compression.FileSystem
    [IO.Compression.ZipFile]::CreateFromDirectory($releaseDir, $archive, [IO.Compression.CompressionLevel]::Optimal, $false)
    $hash = (Get-FileHash -LiteralPath $archive -Algorithm SHA256).Hash
    ($hash + '  ' + [IO.Path]::GetFileName($archive)) | Set-Content -LiteralPath ($archive + '.sha256') -Encoding ASCII
    [IO.Path]::GetFileName($archive) | Set-Content -LiteralPath (Join-Path $artifactRoot 'LATEST.txt') -Encoding ASCII
    Write-Output ($manifest | ConvertTo-Json -Compress)
    Write-Output ('ZIP: ' + $archive)
    Write-Output ('SHA256: ' + $hash)
} finally { Pop-Location }
