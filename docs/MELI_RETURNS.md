# Devoluciones Mercado Libre

Módulo de consulta para anticipar el contenido de paquetes devueltos. No realiza recepción, inspección, acciones sobre reclamos ni movimientos de inventario.

## Preparación

1. Ejecutar `scripts/sql/Ges_DashAuth.sql` para registrar permisos.
2. Ejecutar `scripts/sql/Ges_MeliReturns.sql` contra la base `Gestion`.
3. Configurar en `.env.local`:
   - `MELI_CLIENT_ID`
   - `MELI_CLIENT_SECRET`
   - `MELI_LATIN_BRANDS_CLIENT_ID`
   - `MELI_LATIN_BRANDS_CLIENT_SECRET`
   - `MELI_REDIRECT_URI`
   - `MELI_TOKEN_ENCRYPTION_KEY`
   - `MELI_INTERNAL_SYNC_SECRET`
4. Registrar exactamente, sin `/` final, esta URL en las aplicaciones TL Puma y Latin Brands:

   `https://gestion-desarrollo.theline.cl/api/meli/oauth/callback`
5. Reiniciar la aplicación y conectar la cuenta desde el dashboard con un usuario ADMIN.

Generar claves sin mostrarlas en consola compartida:

```powershell
$bytes = New-Object byte[] 32
$rng = [Security.Cryptography.RandomNumberGenerator]::Create()
$rng.GetBytes($bytes)
$rng.Dispose()
[Convert]::ToBase64String($bytes)
```

Usar claves diferentes para cifrado y firma interna.

## Sincronización

Prueba inicial manual desde el servidor:

```powershell
.\scripts\invoke-meli-sync.ps1 -Mode initial -BaseUrl http://127.0.0.1:3000
```

La primera carga de Latin Brands se ejecuta solo para esa aplicación:

```powershell
.\scripts\invoke-meli-sync.ps1 -Mode initial -AppKey latin-brands -BaseUrl http://127.0.0.1:3000
```

Instalar las tareas programadas como administrador:

```powershell
.\scripts\install-meli-sync-task.ps1 -BaseUrl http://127.0.0.1:3000
```

Por defecto se crea una tarea incremental cada 1 hora y la reconciliación queda deshabilitada. Esa única tarea procesa secuencialmente todas las aplicaciones conectadas. El intervalo se puede cambiar con `scripts/configurar-meli-sync.cmd`. La carga inicial consulta 15 días. Cada cuenta mantiene cursor y bloqueo independientes.

## Operación

- Lista: `/integraciones/mercadolibre/devoluciones`
- Escáner: `/integraciones/mercadolibre/devoluciones/escanear`
- Permiso de consulta: `menu.meli_returns`
- Permiso de conexión: `meli.manage_connection` (ADMIN lo recibe automáticamente)

Los logs nunca deben incluir códigos OAuth, tokens ni headers `Authorization`.

El rollback completo está disponible en `scripts/sql/Ges_MeliReturns.rollback.sql`. Elimina datos y debe reservarse para una retirada explícita del módulo.
