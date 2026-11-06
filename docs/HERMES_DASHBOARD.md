# Dashboard operativo VTEX–HERMES–SAT

## Configuración

Todas las credenciales son server-side. Copiar las variables documentadas en `.env.example` a `.env.local`; no versionar valores reales.

HERMES debe exponer `Dashboard__ApiKey` y el dashboard debe usar el mismo valor en `HERMES_DASHBOARD_API_KEY`.

## Contrato SQL de solo lectura

El código no asume que TheLine, TecnoBuy y Salty/AndPac comparten estructura. Cada perfil puede configurar:

- `HERMES_SAT_ORDER_VIEW_{BANNER}`
- `HERMES_DYNAMICS_ORDER_VIEW_{BANNER}`
- `HERMES_FULFILLMENT_ORDER_VIEW_{BANNER}`

### Modo `builtin` (recomendado en TheLine sin tocar Gestion)

Si el valor es `builtin` (también acepta `gestion` / `Ges_EcoOrders`), el dashboard lee solo tablas ya existentes:

| Etapa | Fuente | Cruce |
| --- | --- | --- |
| SAT | `Ges_EcoOrders` + `Ges_EcoOrder_Product` | `Id_Pedido_Origen` / `buy_order` / `Id_Pedido_Externo` |
| Dynamics | `Ges_EcoOrders.Id_Boleta` → `Ges_EstadoEnvioDynamics` | documento de boleta |
| EIT / tienda | campos de `Ges_EcoOrders` (+ `Ges_Tiendas`) | `FechaEntregaEIT` / `Id_Delivery` / tienda |

No crea ni altera objetos en Gestion; solo `SELECT ... WITH (NOLOCK)`.

### Modo vista personalizada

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

Si una fuente no está configurada o falla, la etapa se informa como `unavailable`, no como pedido faltante.

## Cierre obligatorio del descubrimiento SAT

Antes de habilitar cada banner en QA:

1. Abrir el job SQL Agent `Gestión - Ecommerce 1 - Captura pedidos Moddo` en la instancia correspondiente.
2. Registrar sus pasos, SP/ejecutable/HTTP, base y tablas de salida.
3. Identificar la relación con `Ges_EstadoEnvioDynamics` y la evidencia de EIT o tienda.
4. Construir las tres vistas normalizadas sobre esas fuentes, sin modificar los SP productivos.
5. Verificar un pedido completo y uno detenido.
6. Validar TheLine primero con `1656801060222-01`; habilitar luego AndPac e HIT.

### Banners adicionales

| Banner UI | Instancia Gestion | HermesDb BannerCode | IdSite real (JSON `$.idSite`) |
| --- | --- | --- | --- |
| THELINE | default | THELINE | **1134** (columna tabla suele ser 1130 hub) |
| HIT | default (srv-ventas) | HIT | **1141** |
| ANDPAC | andpac | **SALTY** (no existe `ANDPAC` en HermesDb) | **1151** (cuenta VTEX `andpaccl`) |

> Nota: `moddo_orders.IdSite` en columna casi siempre es `1130`. El dashboard filtra por `JSON_VALUE(RawPayloadJson,'$.idSite')`.
> Pedidos AndPac usan IdSite 1151; catálogo/ejecuciones usan `HERMES_ANDPAC_HERMES_BANNER=SALTY`.

## Reglas operativas

- Cohorte por creación VTEX en `America/Santiago`, 7 días por defecto y máximo 30.
- Tolerancia de monto: CLP 1.
- Gracia de faltantes: 60 minutos, configurable.
- Cancelados y pendientes de pago no generan faltantes downstream.
- Las consultas no se persisten; `Volver a consultar` repite la lectura.
- Los JSON se entregan con `Cache-Control: no-store`, no se guardan en `localStorage` ni se escriben en logs.

## Pickeo de tienda

Ruta `/integraciones/hermes/pickeo`. Lee en solo lectura `Ges_EcoOrders`, `Ges_EcoOrder_Product`, `Ges_Tiendas`, `Ges_Empresas` y `Ges_Parametros` (tipo `ET`).

| Banner | Instancia | Empresa de la tienda de preparación |
| --- | --- | --- |
| The Line | default | International |
| HIT | default | HIT SA |
| Comercializadora | default | Comercializadora |
| AndPac | andpac | descripción que contiene `SALTY` |

- Aceptar: `FechaHoraAsignacion - FechaHoraCarga` en pedidos `Estadopedido = A`, ignorando fechas `1900`.
- Pendiente de retiro: `FechaHoraRetiroOperador - FechaHoraPreparacion`. Pendiente Retiro Ultima Milla no trae esa hora y solo aparece en el conteo de estados.
- Rechazo total: `Estadopedido = R`. Hoy no guarda hora; la demora aparece cuando `FechaHoraAsignacion` venga con una fecha real.
- Rechazo parcial: pedido aceptado con líneas `Cantidad_Rechazo > 0` o `EstadoProducto = R`. El motivo sale de `Ges_Parametros`.

Cohorte por `FechaHoraCarga` en horario de Chile, 7 días por defecto y máximo 30. Si AndPac no tiene alguna columna, ese banner queda como no disponible y el resto se muestra igual.
