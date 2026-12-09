# Diagnostico Dynamics - TheLineGroup

Landing de consulta de documentos (BLE, FCV, NCV) para revisar estado en SII, envio a Dynamics 365 y errores registrados.

## Requisitos

- Node.js 18+
- SQL Server (Gestion) accesible con credenciales configuradas.

## Configuracion

1. Copia el archivo de ejemplo y completa credenciales SQL:

   ```bash
   cp .env.example .env.local
   ```

2. Edita `.env.local`:

   ```env
   SQL_SERVER=192.30.1.26
   SQL_DATABASE=Gestion
   SQL_USER=tu_usuario
   SQL_PASSWORD=tu_password
   ```

3. Configura autenticacion (usuarios y roles en SQL Server, BD `Gestion`):

   ```env
   AUTH_PROVIDER=local
   AUTH_SESSION_SECRET=un_secreto_largo_y_unico
   ```

   Crea las tablas y usuarios con:

   ```bash
   node scripts/seed-dashboard-auth.cjs
   ```

   Quedan `Yohani95`, `marcia2026` y `raul2026` como ADMIN, e `ignacio` solo con Hermes.
   En el header, el icono de cuenta sirve para cambiar la clave; un admin tambien gestiona usuarios y permisos.

   Compatibilidad futura con Windows/IIS: el usuario de dominio debe existir en `Ges_DashUsuario` con su rol.

No subas `.env.local` al control de versiones.

## Desarrollo

```bash
npm install
npm run dev
```

Abre [http://localhost:3000](http://localhost:3000), ingresa un numero de documento y revisa el diagnostico.

## Produccion

```bash
npm run build
npm start
```

## Modulo Avanzados

Incluye:

- Control de SQL Agent Jobs (`/advanced/jobs`).
- Monitoreo de SP activos (`/advanced/sps`).
- Pestaña de ayuda en Jobs.

En el dashboard principal, el bloque de Jobs se muestra en una seccion aparte para no saturar las cards operativas.

Documentacion detallada: `docs/ADVANCED-MODULE.md`.

## Trazabilidad de stock por pedido

En **Integraciones > Hermes > Pedidos**, ingresa un ID ERP, un pedido MODDO o VTEX y pulsa **Trazabilidad Excel**. La misma acción está disponible en las filas de la lista. No cambia stock ni estados.

La vista y la descarga muestran las mismas nueve columnas de trazabilidad, en el mismo orden y con una fila por producto, sin campos vacíos ni productos duplicados. El Excel incluye `Kardex MODDO` y `Historial VTEX` como respaldo. `Ticket / guía` recupera el ticket EIT y las guías de transporte de cabecera/detalle sin duplicarlas, indicando su origen. La preparación se obtiene del detalle por producto; el destino de retiro se muestra aparte. Una guía de transporte no se usa como prueba de envío a EIT.

`Stock EIT / MODDO` prioriza el stock disponible del último corte EIT anterior a la compra (`Gestion2.dbo.respaldo_productos_eit` y `Gestion2.dbo.Producto`, conexión principal, ENEA/CD01; propietarios LIN/HIT/STY por banner). La fecha de corte es `fecha_actualizacion`; `fecha_respaldo` indica cuándo se archivó al día siguiente. Si falta EIT, se utiliza MODDO como referencia estimada de la bodega consultada. `Stock Hermes` muestra primero el último payload recibido HTTP 2xx anterior a la compra y su fecha; si falta, utiliza MODDO como referencia. La fuente y fecha se muestran en pantalla y Excel. Un corte ENEA no representa stock de una tienda ni prueba stock exacto al comprar.

Los stocks y sus horas se seleccionan por EAN y bodega, usando el último registro anterior a la compra; la carga MODDO se distingue del descuento por venta. Las referencias de talla diferentes se conservan. Los registros posteriores quedan visibles en el detalle, pero no se usan como stock previo. Los faltantes y las fuentes sin conexión se muestran explícitamente, sin asumir stock cero.

La bodega MODDO se resuelve desde las líneas del pedido y VTEX automáticamente solo cuando existe una bodega activa. Para investigar EIT o una asignación anterior, indica sus códigos en la vista. Opcionalmente configura `HERMES_<BANNER>_TRACE_WAREHOUSE` y `VTEX_<BANNER>_TRACE_WAREHOUSE` (por ejemplo, `49` y `1_1` para el caso EIT revisado). No se asumen esos códigos para otros banners.

Reutiliza las credenciales del servidor `HERMES_CORE_*` y `VTEX_<BANNER>_*`. El kardex usa la consulta autenticada del portal MODDO y el historial VTEX usa `productHistory` con la sesión de la API. Las credenciales y cookies nunca se entregan al navegador. La ruta `GET /api/hermes/orders/{orderId}/trace?banner=THELINE` queda protegida por el permiso Hermes del middleware. Los payloads enviados pueden haber sido eliminados por retención; una respuesta HTTP 2xx no confirma la publicación final. El historial VTEX no reconstruye reservas históricas.

Validación reproducible: `npm run test:hermes`, `npx tsc --noEmit`, `npm run build`.

