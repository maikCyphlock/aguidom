# Notas de implementación: pagos con Binance

Leer antes de retomar este trabajo. El repositorio es público: aquí no van claves, correos ni datos de familias.

Rama `feat/pago-binance`, que sale de `feat/crm-interesados` (lo que está en el entorno de prueba).

## Lo acordado con Maikol

- Binance es un método de pago más, a 15 USDT por el plan de $15 (1 USDT = $1).
- La conciliación debe ser automática. La primera versión, con aprobación a mano, no le bastó.
- Tiene que ser gratis y servir a gente que odia la tecnología.

## Donde me aparté de lo acordado

1. **Se piden 15,07 USDT y no 15.** Cada familia tiene unos céntimos propios (de 1 a 99).
   Por qué: Binance no entrega la nota del pago, y según su foro el número de orden es distinto para quien paga y para quien cobra. Con 15 exactos no se sabe de quién es el dinero.
   Opción segura: si alguien manda 15 exactos no se aprueba solo; manda la captura y lo revisa Maikol.
2. **La consulta a Binance no sale del servidor del portal, sino de una función en São Paulo (Vercel).**
   Por qué: probado el 27-dic-2026, Binance responde 451 a servidores de EE. UU., donde está el portal, y 200 desde São Paulo.
   Opción segura: la clave de Binance es de solo lectura y vive únicamente en esa función, que exige una contraseña y devuelve solo pagos recibidos en USDT o USDC.

3. **El puente quedó publicado, pero sin claves.** Es el proyecto `aguidom-puente-binance` en el Vercel de Maikol. Sin claves responde 503 y no hace nada; las pone Maikol.
4. **El portal no se desplegó.** Hay una migración nueva y eso se hace desde la computadora de Maikol, con su permiso.

## Decisiones

- Sin conexión con Binance, todo sigue como antes: 15 USDT, captura y aprobación a mano.

- Se aprueba solo si hay una única respuesta posible. Con cualquier duda queda para revisar a mano.
- Cada pago recibido se usa una sola vez. Si Maikol reabre un pago conciliado, no se vuelve a aprobar solo.
- La cuenta puede ser personal: en la base solo se guarda lo que se parece a una mensualidad.
- Se miran los últimos 7 días. Los pagos anteriores a conectar Binance pueden entrar si coinciden al céntimo.
- No hay tarea programada: se consulta al abrir el portal o el panel y al tocar "Ya pagué", como máximo cada 5 segundos.
- El método se reconoce porque su nombre en Ajustes contiene "Binance".

## Cambio de rumbo (27-dic-2026)

- Maikol dijo que cree que dejará AWS y pasará todo a Cloudflare. Se detuvo la subida a Amplify: no se desplegó nada ni se aplicó la migración de Binance.
- Cloudflare no ofrece Postgres propio (solo D1, que es SQLite), y las reglas de pago viven en Postgres. Propuesta: web en Cloudflare y base en Neon. Falta que Maikol decida.
- Por seguridad no se borra nada en AWS hasta que lo nuevo funcione.
- Binance no tiene ambiente de pruebas para la consulta de pagos recibidos: su red de prueba no incluye las rutas `/sapi`. La prueba será con un pago real pequeño desde otra cuenta.

## Para retomar

- Código: `migrations/20261227230000_binance.sql` (reglas), `src/app/api/binance` (consulta), `puente-binance/` (función en São Paulo), `Portal.tsx` y `Payments.tsx` (pantallas).
- Pruebas: `tests/db/run.sh` y `npx vitest run src/components puente-binance`.

## Pendiente

- Probar con una clave real y un pago real: hasta ahora todo es con datos inventados. El aviso de Binance en el panel solo pasó la revisión de tipos; no se miró en pantalla.
- La especificación TLA+ (rama `feat/especificacion-tla`) no incluye esta conciliación.
