# Dashboard operativo VTEX–HERMES–SAT

## Configuración

Todas las credenciales son server-side. Copiar las variables documentadas en `.env.example` a `.env.local`; no versionar valores reales.

HERMES debe exponer `Dashboard__ApiKey` y el dashboard debe usar el mismo valor en `HERMES_DASHBOARD_API_KEY`.

## Contrato SQL de solo lectura

El código no asume que TheLine, TecnoBuy y Salty/AndPac comparten estructura. Cada perfil puede configurar vistas distintas:

- `HERMES_SAT_ORDER_VIEW_{BANNER}`
- `HERMES_DYNAMICS_ORDER_VIEW_{BANNER}`
- `HERMES_FULFILLMENT_ORDER_VIEW_{BANNER}`

El nombre debe ser `schema.vista` y la vista debe exponer estas columnas normalizadas:

| Columna | Uso |
| --- | --- |
| `OrderId` | Número original de la orden VTEX |
| `OrderGroup` | Número general o equivalencia de suborden |
| `CreatedAt` | Fecha de recepción en la etapa |
| `Status` | Estado de la etapa |
| `TotalGross` | Monto bruto CLP |
| `DestinationType` | `eit`, `store` o `unknown` |
| `DestinationCode` | Código de EIT, bodega o tienda |

La consulta usa únicamente `SELECT ... WITH (NOLOCK)` y parámetros. Si una vista no está configurada o la fuente falla, la etapa se informa como `unavailable`, no como pedido faltante.

## Cierre obligatorio del descubrimiento SAT

Antes de habilitar cada banner en QA:

1. Abrir el job SQL Agent `Gestión - Ecommerce 1 - Captura pedidos Moddo` en la instancia correspondiente.
2. Registrar sus pasos, SP/ejecutable/HTTP, base y tablas de salida.
3. Identificar la relación con `Ges_EstadoEnvioDynamics` y la evidencia de EIT o tienda.
4. Construir las tres vistas normalizadas sobre esas fuentes, sin modificar los SP productivos.
5. Verificar un pedido completo y uno detenido.
6. Validar TheLine primero con `1656801060222-01`; habilitar luego TecnoBuy y Salty/AndPac.

## Reglas operativas

- Cohorte por creación VTEX en `America/Santiago`, 7 días por defecto y máximo 30.
- Tolerancia de monto: CLP 1.
- Gracia de faltantes: 60 minutos, configurable.
- Cancelados y pendientes de pago no generan faltantes downstream.
- Las consultas no se persisten; `Volver a consultar` repite la lectura.
- Los JSON se entregan con `Cache-Control: no-store`, no se guardan en `localStorage` ni se escriben en logs.
