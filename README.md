# Panel Metates — panel de la dueña (Fase 1)

- **PARA QUIÉN ES:** Miguel (revisión) y, ya configurado, la dueña de Taquería Los Metates en la computadora central del negocio (y en su celular, instalable).
- **QUIÉN LO ENTREGA:** autosocio, 12 de diciembre de 2026.
- **QUÉ SIGUE:** crear las cuentas (dueña y meseras), subir el panel a su repo y hacer la prueba en vivo de extremo a extremo.
- **ESTADO:** código completo y verificado (sintaxis JS con `node --check`, manifiesto JSON válido). La base ya existe (el `schema.sql` corrió en Supabase) y `config.js` ya trae la URL y la anon key del proyecto ConectaX. **Falta publicar el repo y crear las cuentas.**

App estática (HTML/CSS/JS sin build), espejo de la app de la mesera, pensada para el repo GitHub Pages **`panel-metates`** → `autosociomx.github.io/panel-metates`. Instalable en pantalla principal (PWA: nombre «Panel Metates», ícono propio, service worker que guarda solo la cáscara, nunca datos de Supabase). **Despliegue separado del de la mesera, siempre**: la seguridad vive en la separación y en el rol de la base (RLS).

## Qué hace (Fase 1)

- **Login con usuario y contraseña** (Supabase Auth): la dueña entra con SU usuario y contraseña, **sin correo visible**. Sin PIN de 4 dígitos. La app arma sola el identificador interno que Supabase pide: lo que ella escribe, en minúsculas y sin espacios, con `@metates.app` agregado si no trae `@` (ej. `duena` → `duena@metates.app`); si escribe el identificador completo con @, también entra. Las cuentas las crea la dueña en Supabase con ese identificador interno (`<usuario>@metates.app`).
- **El rol manda en la base, no en la pantalla:** lee su fila de `mt_perfiles`. Si la cuenta no está registrada, está desactivada o es de **mesera**, el panel no la deja pasar (la mesera tiene su propio despliegue). Aquí la dueña **sí ve el dinero**: totales, corte y pagos son su pantalla.
- **Flujo unificado en vivo:** comandas del local y pedidos de la página **juntos** en una sola lista (vista `mt_v_panel_flujo`), cada uno etiquetado por origen (🏠 Local / 🌐 Página web), con folio, mesa o cliente, mesera, estado, estado de pago y total. Se actualiza solo con Realtime (y hay botón ↻ Actualizar).
- **Pedido web: NO se imprime solo.** Llega con la marca «⏳ Esperando tu confirmación» y una alerta arriba del panel. En el detalle, el botón **«✓ Confirmar e imprimir»** registra la confirmación de la dueña en la base y recién ahí la comanda entra al flujo de impresión. Sin confirmación, ningún pedido en línea se imprime — sin excepciones.
- **Turno y sesiones:** la dueña **abre y cierra el turno** desde el panel; ve quiénes tienen sesión activa (nombre, su estación de burrero y desde qué hora), tal como se armó el turno de piso.
- **Corte del turno (solo lectura):** total del turno, desglose local / web, ya cobrado, por cobrar, número de comandas y ventas por mesera — todo **calculado de las comandas reales del turno**, sin contar canceladas. Ningún número se captura a mano y no hay datos de ejemplo en ninguna parte.
- **Detalle de comanda:** partidas con sus elecciones resumidas desde la gramática canónica, «¿para quién es?», notas, datos del cliente web, impresión por estación, pagos registrados, y las acciones de la dueña: confirmar (web), imprimir la cuenta, cobrar y cerrar, cancelar.
- **Pagos (solo mostrar):** el estado de pago de cada comanda se lee de `mt_pagos` (la vista ya trae el vigente). El panel **no cobra nada**: el pago CoDi es fase posterior y el dinero siempre va a la cuenta del negocio.
- **Bitácora:** confirmaciones web, impresiones de cuenta, cobros, cancelaciones y cambios de estaciones quedan anotados en `mt_bitacora` con la dueña como actor.

## La impresión — la distinción importante de esta fase

| | Cuenta en Caja | Estaciones de cocina (Tortillera, Burrero 1 y 2, Suministros, Cocina) |
|---|---|---|
| **Cómo sale** | **Impresión REAL desde la computadora central, desde la Fase 1** | Solo registro en la base |
| **Mecanismo** | El botón «Imprimir cuenta en Caja» arma el **ticket de 80 mm** con los datos reales de la comanda (negocio, folio, mesa o entrega, partidas, cantidades, total) y dispara el **diálogo de impresión del navegador** (`window.print`, `@page` de 80 mm): sale en **cualquier impresora que la PC tenga conectada** (USB o Bluetooth emparejada a nivel sistema) | El panel crea el renglón en `mt_impresiones` por estación destino de cada partida |
| **Estado que se guarda** | `impresa` (renglón `es_cuenta` en Caja, con conteo de veces) | `simulada` mientras la estación esté en modo simulado, y así se muestra: marca **SIMULADO** visible |
| **Cuándo pasa a real** | Ya es real | Cuando la impresora de esa estación se conecte a la PC y la dueña la pase a **Real** desde este panel (Estaciones → Modo de impresión). Sus impresiones nuevas quedan «pendientes» para el puente de impresión de esa fase |

- **Estaciones desde el panel:** encender/apagar cada estación (con su desvío: si Burrero 2 se apaga, sus burros se van a Burrero 1, como marca el esquema) y cambiar su modo Simulado/Real. El esquema sí lo soporta vía `mt_configuracion` (`modos_simulados`) y `mt_estaciones.activa`, con RLS solo para la dueña — por eso los interruptores **sí escriben** en la base, no son de adorno.

## Cómo resuelve el esquema la confirmación y la impresión (para el técnico)

- **Confirmación de la dueña:** en `mt_comandas` — el panel hace `update` con `estado='confirmada'`, `confirmada_por = <uuid de la dueña>` y `confirmada_en = now()`, solo sobre pedidos `origen='web'` con `confirmada_en` nulo. La base lo respalda con un `check`: un pedido web con `confirmada_en` exige `confirmada_por`. La app de la mesera **no puede** hacer esto (su política RLS no le da update sobre comandas web).
- **Impresión por estación:** renglones en `mt_impresiones` (`comanda_id`, `estacion`, `es_cuenta=false`, únicos por combinación). Los crea **el panel** (la mesera no tiene política de inserción ahí; solo ve el estado de las suyas). Se crean cuando la comanda ya puede imprimirse: las del local al aparecer, las web **solo después de la confirmación**.
- **Impresión de la cuenta:** renglón `es_cuenta=true` en la estación `caja`, más el ticket físico por `window.print()` descrito arriba.
- **Alcance del turno en la vista:** `mt_v_panel_flujo` no trae `turno_id`; el panel filtra por `creada_en >= apertura` del turno abierto (ninguna comanda del turno puede nacer antes de que se abra). Sin turno abierto, muestra las comandas del día.

## Qué NO hace todavía (fuera por diseño)

- **No imprime comandas de cocina en papel**: las estaciones van simuladas hasta conectar cada impresora y pasarla a real (ver la tabla de arriba). Solo la cuenta en Caja sale en papel, vía la PC.
- **No cobra**: nada de CoDi/QR ni registro manual de pagos desde el panel; `mt_pagos` se muestra, no se escribe. La CLABE (`mt_negocio_privado`) **jamás se lee desde el panel** — esa tabla no tiene políticas para ningún rol de las apps; solo el intermediario con `service_role` la toca.
- **No captura pedidos web a mano**: los pedidos de la página entran por la función intermediaria (Fase 1.5 de `DESPLIEGUE.md`); mientras tanto, el panel muestra los que existan en la base con `origen='web'`.
- **No edita el menú ni los precios**: el menú canónico vive en la base; este panel lo lee para resumir elecciones, no lo modifica.
- **No funciona sin internet** para operar (el service worker solo acelera la apertura; todo dato es en vivo).

## Archivos

| Archivo | Qué es |
|---|---|
| `index.html` | Pantallas: login, avisos de rol, flujo, estaciones, corte, detalle de comanda y el ticket imprimible de 80 mm |
| `styles.css` | Misma paleta que la mesera + la hoja de impresión del ticket (`@media print`, `@page` 80 mm) |
| `app.js` | Toda la lógica (auth y rol, turno/sesiones, flujo en vivo, confirmación web, impresiones, cuenta, corte, realtime) |
| `config.js` | URL de Supabase y la anon key del proyecto ConectaX (pública por diseño; la seguridad es RLS). La `service_role` jamás va aquí |
| `manifest.webmanifest` + `icons/` | PWA «Panel Metates» (ícono generado por código: círculo negro, aro rojo, P amarilla — el estilo de la mesera) |
| `sw.js` | Service worker básico de la cáscara |

## Pendientes para la prueba en vivo (en este orden)

1. **Crear la cuenta de la dueña** — Supabase → Authentication → Users → Add user, con su identificador interno (`<usuario>@metates.app`, ej. `duena@metates.app`) y su contraseña; copiar su UUID y registrar su perfil:
   ```sql
   insert into public.mt_perfiles(id, rol, nombre)
   values ('<UUID-de-la-duena>', 'duena', '<nombre>');
   ```
   Y las cuentas de las meseras con su equipo (`rol='mesera'`, `equipo='burrero1'|'burrero2'`), igual que marca el README de la mesera.
2. **Publicar el panel** en el repo `panel-metates` (GitHub Pages, rama `main`, raíz) y abrirlo en la computadora central; instalarlo como acceso directo si se quiere.
3. **Conectar una impresora a la PC central** (USB o Bluetooth a nivel sistema) y dejarla como impresora usable por el navegador — es la que imprime la cuenta en la prueba.
4. **Prueba de extremo a extremo** (la misma de `../DESPLIEGUE.md` §5): la dueña abre el turno → una mesera entra con SU usuario en SU celular e inicia su sesión → levanta la comanda de prueba → el panel la recibe al instante con sus impresiones de estación en SIMULADO → la dueña imprime **la cuenta en la impresora real de Caja** desde el panel → cobra y cierra → el corte del turno refleja la prueba.
5. **Pruebas de rol:** con la cuenta de la mesera se intenta abrir el panel — debe rebotar con el aviso de rol. Y en la app de la mesera, confirmar que no se ve ningún total.
