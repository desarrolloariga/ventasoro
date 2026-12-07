# Joyería ARIGA - Registro de ventas (Supabase)

Réplica de la aplicación de Apps Script "Aplicación Ariga", usando Supabase
(esquema `tiendaariga`) en lugar de la hoja "Registro de ventas 2do".

## Estructura

| Archivo | Qué es |
|---|---|
| `index.html`, `css/estilos.css`, `js/app.js` | La aplicación web (equivale a `Index.html` + `CSS.html` + `Código.gs`) |
| `js/config.js` | URL de Supabase, clave publicable y esquema |
| `supabase/01_esquema.sql` | Tablas, vistas, funciones y seguridad |
| `supabase/02_datos_*.sql` | Datos del Excel (generados) |
| `scripts/generar_datos_sql.py` | Regenera `02_datos_*.sql` desde el Excel |

## Pestañas

Venta, Buscar Pedido, Pagos, Clientes, Histórico, Cartera, Inventario, Maestros
y, solo para administradores, Usuarios y Datos.

- **Clientes**: cada cliente tiene un **código** automático (consecutivo único,
  `clientes.id`). Ficha con DPI, NIT, teléfonos, correo, dirección y
  departamento. Al crearlo se puede indicar un **saldo pendiente inicial**, que
  queda como una venta "SALDO INICIAL" (envío `SI-<código>`).
- **Venta / Pagos / Estado de cuenta**: buscador de clientes por código,
  nombre, DPI, NIT o teléfono (muestra la lista si hay varios).
- **Buscar Pedido**: por envío, Id de pedido, nombre o código del cliente; la
  lista muestra la fecha de venta. Al abrir un pedido se ve su fecha.
- **Pagos**: el pago es un **abono al total del cliente** (opcionalmente
  aplicado a un envío). Muestra cuánto debe y cómo queda tras el pago.
  **Pagos Recibidos**: filtro por fechas, método, usuario y cliente, con totales
  por método de pago y por usuario (para saber cuánto hay que liquidar).
- **Cartera**: Saldos por Cliente, Estado de Cuenta (compras, pagos y saldo
  acumulado) y Por Envío.
- **Histórico**: incluye el código del cliente y se puede filtrar por él.
- **Inteligencia**: cartera por cobrar, gramos disponibles en todas las bodegas
  (por tipo y por bodega, más los que están en tránsito) y precio promedio del
  gramo vendido (general y por tipo, con periodo), con su evolución mensual.
- **Inventario → Traslados**: la bodega origen envía (sale de su inventario) y la
  destino recibe (entra al suyo); aviso de traslados por recibir; se pueden
  anular o rechazar mientras están en tránsito.
- **Maestros**: tiendas, bodegas, vendedores, métodos de pago, tipos y
  departamentos (agregar, activar/desactivar, eliminar si no están en uso).
- Todas las listas desplegables de los formularios terminan con **+ Crear
  nuevo…**.
- Histórico, Cartera, Pagos Recibidos, Clientes, Inventario y Datos tienen
  **Exportar a Excel** (exporta lo filtrado en pantalla).

## Inventario

- **Referencias**: la tabla `productos` es el catálogo de referencias (nombre,
  código, tipo, unidad, controla inventario, activa). Solo las activas aparecen
  al vender. El nombre no se puede cambiar porque las ventas lo guardan.
- **Cargar inventario**: entradas (compras, inventario inicial, traslados) y
  salidas/ajustes por tienda y referencia (tabla `ingresos_inventario`).
- **Saldos** (vista `inventario`): entradas − (ventas + salidas + devoluciones a
  oficina), por tienda y referencia o total por referencia.
- **Movimientos** (vista `inventario_movimientos`): kardex con saldo acumulado.
- Cada tienda/referencia descuenta ventas desde su **fecha de inicio**: la de la
  hoja original (`inventario_items`) o, si no tiene, la de su primera carga.
- Al registrar una venta nueva, si no hay saldo suficiente la app avisa y pide
  confirmación (no bloquea).

## Hojas → tablas

| Hoja | En Supabase |
|---|---|
| Maestros | `tiendas`, `tipos`, `vendedores`, `productos`, `metodos_pago` |
| Clientes | `clientes` |
| Ventas | `ventas` |
| Pagos | `pagos` |
| Devoluciones | `devoluciones` |
| Ingresos de inventario | `ingresos_inventario` |
| Devolución a oficina | `devoluciones_oficina` |
| Coordenadas | `coordenadas` |
| Cartera 1 | vista `cartera_detalle` (por envío) |
| Cartera 2 | vistas `cartera_clientes` y `estado_cuenta` (por cliente) |
| Inventario | tabla `inventario_items` (tienda, producto y fecha de corte) + vista `inventario` |

Funciones: `buscar_clientes`, `crear_cliente`, `registrar_venta` (genera el Id
`yyyyMMdd-NNN`), `actualizar_venta`, `eliminar_pedido`, `buscar_pedidos`,
`lineas_pedido`, `vincular_clientes`, `admin_agregar_usuario` y `hacer_admin`.
Usuarios: tabla `perfiles`. Pagos recibidos: vista `pagos_detalle`.

## Instalación

1. **Crear o actualizar la base**: en Supabase → *SQL Editor*, ejecutar
   `supabase/01_esquema.sql`. Se puede repetir sin perder datos.
2. **Cargar datos del Excel** (solo la primera vez): ejecutar en orden
   `02_datos_1.sql` … `02_datos_7.sql`. El primero vacía las tablas. El último
   vincula ventas y pagos importados con su cliente (`vincular_clientes()`).
3. **Exponer el esquema**: *Project Settings → Data API → Exposed schemas* debe
   incluir `tiendaariga`.
4. **Actualizaciones**: ejecutar en orden los scripts `03_…`, `04_…` de
   `supabase/` (ver *Actualizaciones de la base*).
5. **Administrador inicial**: lo crea `03_usuarios_y_pedidos.sql`:
   usuario **admin**, contraseña **admin123**. Cámbiela al entrar (botón
   *Contraseña* de la barra superior). Los vendedores se crean desde la pestaña
   **Usuarios** con usuario y contraseña; no se necesitan correos ni configurar
   el envío de correos de Supabase.
6. **Publicar la web**: ver *Despliegue en Vercel*. Para probar en local:
   `npx serve .` y abrir http://localhost:3000.

## Actualizaciones de la base

`01_esquema.sql` es la base inicial. Cada cambio posterior va en **un script
propio y numerado**, que se ejecuta una vez en el SQL Editor, en orden, y se
puede repetir sin dañar datos:
(si se vuelve a ejecutar uno anterior, hay que volver a ejecutar también los
siguientes, porque algunos reemplazan funciones de los anteriores)


| Script | Qué hace |
|---|---|
| `03_usuarios_y_pedidos.sql` | Usuarios con nombre de usuario (sin correo), administrador inicial `admin` / `admin123`, creación de vendedores y cambio de contraseñas por el admin, búsqueda de pedidos por cliente, código de cliente, número de pedido o envío. |
| `04_usuario_tienda.sql` | Vincula cada usuario a una tienda o bodega. Las ventas y cargas de inventario de un vendedor vinculado se guardan siempre con su tienda (lo impone la base). |
| `05_inteligencia_y_traslados.sql` | Traslados entre bodegas (el origen envía, el destino recibe; se puede anular o rechazar en tránsito) e indicadores de Inteligencia Comercial: cartera por cobrar, gramos disponibles por bodega y precio promedio del gramo vendido. |
| `06_rangos_codigo_cliente.sql` | Rango de códigos de cliente por usuario (ej. Pablo 1-5000, Carlos 5001-10000): cada uno numera a sus clientes en orden dentro de su rango; sin rango se usa la numeración general, que salta los rangos asignados. |
| `07_consecutivo_tipo_cliente_bodega.sql` | Consecutivo interno de clientes por vendedor (1, 2, 3…; con rango 1001-2000 el código general es 1001, 1002…), el admin crea clientes para un vendedor con el consecutivo de ese vendedor, tipo de cliente minorista/mayorista (solo el admin crea mayoristas) e Inteligencia Comercial filtrable por bodega. |
| `08_limpiar_datos.sql` | **Borra** ventas, pagos, devoluciones, clientes, cargas de inventario y traslados para empezar de cero; conserva usuarios, bodegas, vendedores, referencias y demás maestros. Tiene un seguro: solo actúa si se cambia `'NO'` por `'BORRAR'`. No se puede deshacer. |
| `09_reasignar_cliente_al_rango.sql` | Al asignar un cliente a un vendedor con rango, el cliente pasa a un código del rango de ese vendedor (sus ventas y pagos lo siguen). Repara los clientes ya reasignados que quedaron fuera del rango, numerándolos en el orden en que se crearon. |
| `10_cartera_vendedor.sql` | La cartera (por cliente y por envío) incluye el vendedor dueño del cliente y el código del cliente. |
| `11_renombrar_maestros.sql` | Permite al administrador cambiar el nombre de tiendas/bodegas, vendedores, métodos de pago, tipos y departamentos desde Maestros; el nombre nuevo se aplica a todo el histórico (ventas, pagos, inventario, traslados, clientes y usuarios). |
| `12_tipo_de_referencia.sql` | *(Reemplazado por el 13; no es necesario ejecutarlo.)* Cada referencia pertenece a un tipo (material): las ventas toman el tipo de su referencia (también al cambiar el tipo de la referencia) y se alinean las ventas existentes. Al final lista las referencias que aún no tienen tipo. |
| `13_tipo_reemplaza_referencia.sql` | **El tipo (material) reemplaza a la referencia**: ventas, cargas, traslados y saldos se manejan por tipo; cada tipo tiene unidad (gramos/unidades) y si lleva inventario. Convierte los datos existentes al tipo de su referencia (las referencias sin tipo pasan a ser un tipo) y deja anotado el nombre anterior. Ejecutarlo **antes** de publicar esta versión de la app. |
| `14_admin_editar_historial.sql` | Historial del administrador: funciones para editar o eliminar cualquier registro (ventas, pagos, devoluciones, cargas, traslados, clientes) sin las restricciones normales. Solo el admin puede usarlas. |
| `15_pagos_por_envio.sql` | **Pagos aplicados a envíos**: cada pago se aplica a uno o varios envíos del cliente (puede quedar parcial); el saldo del cliente es la suma de sus envíos. Una venta sin envío se identifica por su pedido. Reparte los abonos antiguos sin envío a los envíos con saldo, del más antiguo al más reciente (lo que sobre queda como saldo a favor). Ejecutarlo **antes** de publicar esta versión. |
| `16_corregir_pagos_envio.sql` | Corrige pagos registrados con un envío equivocado (número de pedido en vez de envío; pagos de CELESTE DE LEÓN al envío de otra clienta) y hace que la cartera por envío solo cuente los pagos del mismo cliente. |
| `17_supervisores.sql` | **Supervisores y jerarquías**: rol supervisor, vendedores a cargo de un supervisor (`perfiles.supervisor_id`) y permisos de solo lectura para que el supervisor vea clientes, ventas, pagos, devoluciones y traslados de su equipo. Inteligencia comercial filtrable por vendedor. |
| `18_editar_saldo_inicial.sql` | Permite editar el saldo pendiente inicial de un cliente (valor, fecha, tienda, vendedor) desde la ficha del cliente; no puede quedar por debajo de lo ya abonado. Lo hace el dueño del cliente o el admin. |
| `19_mover_pago_envio.sql` | Función para mover un pago (completo o una parte) a otro envío del mismo cliente, desde la pantalla de Pagos. Corrige los abonos repartidos automáticamente cuyo valor coincide exacto con un envío (DAILI HERRERA, DORIS ELISABETH). |
| `20_caja_menor.sql` | **Ventas en efectivo y caja menor**: la venta puede ser a crédito o en efectivo (registra sola su pago y una entrada a la caja menor de quien la registra; al editar o eliminar la venta se ajustan). Tabla `caja_menor` con entradas y salidas manuales por usuario; cada uno ve y mueve su caja, el supervisor ve las de su equipo y el admin todas. |
| `21_cuadre_tiendas.sql` | **Cuadre de tiendas**: % de comisión y meta mensual por vendedor (Maestros > Vendedores, solo admin) y función `cuadre_tiendas` con la foto al cierre de cada mes (cartera por cobrar, inventario en gramos, ventas en gramos y Q, comisiones y meta) por tienda y por vendedor. Solo para el admin. |
| `22_cuadre_caja.sql` | Agrega al cuadre de tiendas la **caja menor al cierre** de cada mes (y sus entradas y salidas del mes), por tienda y por usuario. |
| `23_cuadre_recaudo.sql` | Agrega al cuadre de tiendas el **recaudo del mes** (pagos recibidos, incluidos los de ventas en efectivo) por tienda del envío pagado y por método de pago. Incluye lo del 22. |
| `24_esquemas_comision.sql` | **Esquemas de comisión por cumplimiento**: tabla `esquemas_comision` (tramos de % según cumplimiento de meta, individual o grupal, y % de mayoreo), con los esquemas "EJECUTIVA DE VENTA" y "SUPERVISORA RS" ya cargados. Cada vendedor tiene esquema y supervisor(a). El cuadre calcula la comisión de cada persona con su esquema. |
| `25_mis_comisiones.sql` | **Cada vendedor ve su comisión**: `perfiles.vendedor` vincula el usuario con su vendedor de Maestros (si se deja vacío, por coincidencia de nombre) y `mis_comisiones` devuelve su comisión mes a mes. El cálculo del cuadre pasa a `cuadre_calculo` (interna). |
| `26_varios_esquemas.sql` | **Varios esquemas por vendedor** (tabla `vendedor_esquemas`): la comisión es la suma de cada esquema (p. ej. supervisora que también vende). Meta individual y meta grupal separadas. El cuadre y `mis_comisiones` traen el detalle por esquema. Pasa lo ya asignado en el 24 a la tabla nueva. |
| `27_verificacion_pagos.sql` | **Verificación de pagos**: comprobante adjunto (almacenamiento privado `comprobantes`), recibo que agrupa las partes de un pago y estado PENDIENTE/VALIDADO/RECHAZADO con quién, cuándo y nota. Solo el admin verifica (`verificar_pagos`). |
| `28_cobros_efectivo_caja.sql` | Los **cobros con método EFECTIVO** registrados en Pagos entran solos a la caja menor de quien los registró (origen PAGO) y se ajustan si el pago cambia o se elimina. Carga los cobros en efectivo desde el 18-oct-2026. |
| `29_devoluciones_clientes.sql` | **Devoluciones de clientes** desde el pedido: `registrar_devolucion` (total o parcial, sin pasar de lo vendido) reduce la cuenta por cobrar del envío y regresa la cantidad al inventario de la tienda de la venta; `eliminar_devolucion` revierte ambas cosas. |
| `30_listado_pedidos_devoluciones.sql` | **Listado de pedidos y módulo de Devoluciones**: `listar_pedidos` (todos los pedidos/facturas, paginado de a 1000, filtro por texto, factura y fechas, con lo ya devuelto; cada vendedor ve solo lo suyo) y `listar_devoluciones`. |
| `31_inventario_fisico.sql` | **Inventario físico** (solo administrador): conteo pieza por pieza por bodega y producto en gramos; al cerrar guarda el saldo del sistema y la diferencia; al aprobar registra el ajuste (entrada si sobra, salida si falta). Estados EN_CONTEO → CERRADO → APROBADO / ANULADO. |
| `32_resumen_admin_y_cuadre_caja.sql` | **Resumen del administrador y cuadre de caja**: `abonos_periodo` (abonos recibidos, con permisos), `resumen_admin` (por vendedor: ventas Q/gramos, cobrado, comisión, meta, caja; cuadre de inventario en gramos inicial + ingresos ± traslados − ventas − otras salidas = final; arqueo de cajas) y `cuadrar_caja` / `anular_cuadre_caja` (arqueo: registra entrega y faltante/sobrante; la caja queda en cero). |
| `33_pagos_siguen_al_envio.sql` | **Los pagos siguen al envío**: al editar un pedido y ponerle o cambiarle el envío, sus pagos y devoluciones pasan al número nuevo (`mover_clave_pedido`). Corrige los pagos que habían quedado apuntando al N° de pedido o a un envío mal digitado, y lista los que quedan para revisar. |
| `34_mi_resumen_vendedor.sql` | **Inteligencia para vendedores**: `mi_resumen` devuelve solo lo vendido (Q y gramos), lo cobrado (abonos a sus envíos, por método) y la comisión (con detalle por esquema) del vendedor vinculado al usuario que consulta. |
| `35_comision_sobre_cobrado.sql` | **Comisión sobre lo cobrado**: `cuadre_calculo` usa como base lo cobrado en el mes (abonos a los envíos de las ventas de cada vendedor) para el cumplimiento de meta, el tramo y la comisión; mayoreo y esquemas grupales igual, con lo cobrado. `mis_comisiones` devuelve el cobrado. |
| `36_plan_comision_vendedor.sql` | **Plan de comisión individual**: tabla `planes_comision` (vendedor, vigente desde un mes, meta sobre lo cobrado y rangos cumplimiento → %). El plan vigente reemplaza el % fijo y los esquemas individuales (los grupales se suman). `guardar_plan_comision` / `eliminar_plan_comision` solo admin; `cuadre_calculo` lo aplica mes a mes. |
| `37_comision_precio_gramo.sql` | **Comisión por precio promedio del gramo**: el plan individual tiene tipo CUMPLIMIENTO (rangos por % de la meta) o PRECIO_GRAMO (rangos por precio promedio del gramo de oro vendido en el mes); en ambos el % se paga sobre lo cobrado. `cuadre_calculo`, `cuadre_tiendas`, `mis_comisiones` y `mi_resumen` devuelven el precio por gramo. |
| `38_comision_precio_por_venta.sql` | **Precio del gramo venta por venta**: en el plan por precio, cada venta se clasifica por su propio precio por gramo en un renglón con nombre (p. ej. Mayoreo 1.5 %, Especial 2.5 %, Detalle 3.5 %); lo cobrado de esa venta paga el % de su renglón y la comisión es la suma (gran total). |
| `39_comision_supervisor_y_departamentos.sql` | **Comisión de supervisor y ventas por departamento**: plan tipo SUPERVISOR (convive con el plan individual): % sobre lo cobrado por su equipo (Jerarquías y Maestros) por rangos de monto. `ventas_por_departamento` para el mapa de Inteligencia (une Mazatenango → Suchitepéquez y Cobán → Alta Verapaz). |
| `40_devolucion_saldo_inicial.sql` | **Devoluciones sobre saldos iniciales** (solo admin): `registrar_devolucion_saldo` permite elegir producto, cantidad y valor en pedidos de SALDO INICIAL; la cantidad entra al inventario de la tienda y el valor baja la cuenta del cliente (sin pasar del saldo). Marca `de_saldo_inicial`. |
| `41_ajustes_comisiones_inteligencia.sql` | **Ajustes de comisiones e Inteligencia**: escala por monto cobrado dentro de un renglón del plan por precio; supervisor por % de la meta general del equipo y bono si todo el equipo llega al 100 %; tasas preferenciales (precio mínimo por gramo por vendedor); filtro por equipo (`usuarios_alcance`, parámetro `p_equipo`); `ranking_vendedores` (top 5). |
| `42_caja_aprobacion.sql` | **Caja menor con aprobación**: los movimientos manuales de los vendedores van a `caja_solicitudes` y solo afectan la caja cuando el administrador los aprueba (`revisar_movimiento_caja`); lo que registra el admin entra directo. |
| `43_cobros_efectivo_aprobacion.sql` | **Cobros en efectivo con aprobación**: los cobros nuevos con método EFECTIVO registrados por vendedores entran a su caja solo cuando se aprueban (VALIDADO en la verificación de pagos); los de administradores entran directo; los cobros anteriores no cambian (`pagos.caja_aprobacion`). |
| `44_nuevas_rangos_jerarquia.sql` | **Asesoras nuevas, rangos de negociación, jerarquía y Top**: `vendedores.fecha_ingreso` (nueva 0–6 meses) y `plan_nuevas` (plan general para nuevas sin plan propio); escala de renglón por lo vendido; `rangos_negociacion` (precio mín./máx. del gramo por día, lo ven los vendedores con `ver_rangos`, en tiempo real); `resumen_usuario` (ficha del organigrama); `ranking_gamificado` (top 5 sin montos vs. mes anterior); `perfiles.foto` y bucket `fotos`. |
| `45_cambio_banco_pagos.sql` | **Cambio de banco de un pago (auditado)**: `cambiar_banco_pago` (solo admin, motivo obligatorio, todas las partes del recibo) desde Verificación de pagos; bitácora `pagos_cambios_banco` (banco anterior y nuevo, motivo, usuario, fecha y hora de Guatemala) llenada por trigger para cualquier cambio de `metodo_pago`; si entra o sale de EFECTIVO la caja menor se ajusta sola. |
| `46_gestion_clientes.sql` | **Gestión de clientes (admin)**: `gestion_clientes()` (pedidos, pagos, devoluciones, saldo y última actividad por cliente); `eliminar_cliente` (solo sin movimientos, con motivo); `unir_clientes` (pasa ventas, pagos y devoluciones del duplicado al cliente correcto y lo borra, con motivo); bitácora `clientes_eliminados` con copia de los datos, usuario y hora de Guatemala. |

## Despliegue en Vercel

Es un sitio estático; el único paso de build genera `js/config.js` desde las variables de entorno.

1. Subir el repositorio a GitHub (privado).
2. En https://vercel.com/new → *Import Git Repository* → elegir el repositorio.
3. En *Environment Variables*, pegar:
   ```
   SUPABASE_URL=https://aijexrcfmakphpqihkig.supabase.co
   SUPABASE_KEY=sb_publishable_ipr6oXXU484KmKMPigiM5g_dwBiJm_b
   SUPABASE_SCHEMA=tiendaariga
   ZONA_HORARIA=America/Guatemala
   ```
   El resto de la configuración (build, carpeta `dist/`) ya viene en `vercel.json`.
   Si falta una variable se usa el valor de `js/config.js`. El build falla a
   propósito si `SUPABASE_KEY` es una clave secreta.
4. *Deploy*. Cada `git push` a `main` vuelve a publicar automáticamente, y cada
   rama o pull request genera una URL de vista previa.

`vercel.json` agrega encabezados de seguridad (incluida una Content-Security-Policy
que solo permite jsDelivr, Google Fonts, imgur y proyectos *.supabase.co). Si se
agrega otro CDN, hay que actualizarla.
`.vercelignore` evita publicar `supabase/` y este README; solo se sirve la carpeta `dist/` que genera el build.

## Datos de clientes y git

`supabase/02_datos_*.sql` contiene DPI, nombres y teléfonos de clientes, por eso
está en `.gitignore` y nunca se sube. Para recrearlos en otra máquina:
`python scripts/generar_datos_sql.py "ruta/al/Registro de ventas 2do.xlsx"`.

## Seguridad

- Hay que **iniciar sesión** con usuario y contraseña (Supabase Auth; el
  usuario `maria` se guarda internamente como `maria@ariga.local`). Un usuario de Auth solo entra a
  ARIGA si tiene un perfil activo en `tiendaariga.perfiles`; sin sesión (clave
  publicable sola) no se puede leer ni escribir nada.
- **Roles**: *admin* ve y edita todo; *vendedor* ve solo los clientes que creó,
  con sus ventas y pagos. El administrador puede reasignar un cliente a otro
  usuario desde su ficha.
- Maestros, referencias e inventario son compartidos entre usuarios activos. Los
  saldos de inventario se calculan con todas las ventas (sin mostrar clientes
  ajenos).
- Los clientes y ventas importados del Excel no tienen dueño: solo los ve el
  administrador, que puede asignarlos.
- Todo está aplicado con RLS en la base, no solo en la app.

## Pagos antiguos

En la hoja, muchos abonos se registraron con el **nombre del cliente** en la
columna ENVÍO. Al cargar los datos se vinculan con su cliente cuando el nombre
coincide con un solo cliente (quedan marcados en `nota_importacion`). Los
restantes se asignan a mano: *Pagos → Pagos Recibidos → "Solo pagos antiguos
sin cliente asignado" → Asignar cliente* (administradores).

## Diferencias con la versión de Apps Script

- Al **actualizar** una venta se conservan la fecha de venta y el vencimiento
  originales (antes se reemplazaban por la fecha del día).
- Si en una actualización se cambia el número de envío, se actualiza el pedido
  correcto (antes buscaba por el envío nuevo y fallaba).
- El formulario de cliente nuevo guarda también la fecha de nacimiento, el
  departamento y el teléfono.
- En Pagos se muestran también el total pagado y el saldo del envío.
- Cartera e Inventario se calculan en vivo. Los nombres se comparan sin
  espacios sobrantes, por eso el inventario puede diferir del Excel (en el Excel,
  las ventas con `"BODEGA PABLO ARIAS "` con espacio no se descontaban).
- La cartera agrupa por envío, tienda y cliente. La hoja agrupaba además por
  fecha, lo que duplicaba los pagos de envíos vendidos en fechas distintas.
- El inventario también descuenta la columna *Salida* de Ingresos y la hoja
  *Devolución a oficina* (hoy ambas están vacías).
- La zona horaria de las fechas es America/Guatemala (antes GMT-5).

## Datos que no se pudieron convertir

Las fechas o montos escritos a mano (por ejemplo `31/04/2025`, `#VALUE!` o
`1,705.5/1,645.07`) quedaron en NULL y el texto original quedó en la columna
`nota_importacion`. Los años mal digitados (`0205`, `1015`) se corrigieron a 2025.
Para revisarlos:

```sql
select 'ventas' tabla, id, nota_importacion from tiendaariga.ventas where nota_importacion is not null
union all
select 'pagos', id, nota_importacion from tiendaariga.pagos where nota_importacion is not null
union all
select 'clientes', id, nota_importacion from tiendaariga.clientes where nota_importacion is not null;
```
