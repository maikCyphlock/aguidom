# Notas de implementación: portal en Cloudflare y pagos con Binance

Leer antes de retomar este trabajo. El repositorio es público: aquí no van claves, correos ni datos de familias.

Rama actual: `feat/cloudflare-d1`, que sale de `feat/pago-binance` (Binance sobre AWS, sin desplegar) y esta de `feat/crm-interesados` (lo que está en el entorno de prueba de AWS).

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

## Decisiones

- Sin conexión con Binance, todo sigue como antes: 15 USDT, captura y aprobación a mano.

- Se aprueba solo si hay una única respuesta posible. Con cualquier duda queda para revisar a mano.
- Cada pago recibido se usa una sola vez. Si Maikol reabre un pago conciliado, no se vuelve a aprobar solo.
- La cuenta puede ser personal: en la base solo se guarda lo que se parece a una mensualidad.
- Se miran los últimos 7 días. Los pagos anteriores a conectar Binance pueden entrar si coinciden al céntimo.
- No hay tarea programada: se consulta al abrir el portal o el panel y al tocar "Ya pagué", como máximo cada 5 segundos.
- El método se reconoce porque su nombre en Ajustes contiene "Binance".

## Paso a Cloudflare y D1 (27-dic-2026)

Maikol decidió dejar AWS, pasar todo a Cloudflare y usar D1. Se le había recomendado Neon para no reescribir las reglas; eligió D1. En AWS no se borra nada hasta que lo nuevo funcione.

Cómo quedó:

- `d1/migrations/`: tablas y lo que nunca puede ser cierto. `src/server/rules.ts` (pagos), `people.ts` (CRM), `billing.ts` (cálculos), `api.ts` (quién puede pedir qué).
- D1 no deja leer y escribir en una misma transacción. Cada cambio lee, calcula y guarda todo junto solo si nadie escribió entretanto (`change` en `src/server/d1.ts`, tabla `lock`); si alguien lo hizo, se repite.
- `worker.ts` atiende las páginas ya hechas y las rutas del portal sin pasar por Next, porque el plan gratis da 10 ms de procesador por visita.

Donde me aparté de como estaba:

1. **El panel se abre con una clave generada, no con correo y contraseña.** Comprobar bien una contraseña elegida por una persona exige un cálculo lento que no cabe en 10 ms. Opción segura: clave larga al azar, en la base solo su huella, sesión de 180 días por navegador. Se crea con `scripts/crear-clave.mjs`. Si se pierde, se crea otra.
2. **La base nueva empieza vacía.** Lo que hay en AWS es de prueba; los datos de pago se vuelven a escribir en Ajustes.
3. **Al tocar un enlace de la web, la página se abre completa** en vez de cambiar solo el contenido. Es para no gastar procesador.
4. `migrations/` y `tests/db/` (Postgres) se quedan en la rama hasta que D1 esté en uso. Ya no se usan.
5. El puente de Binance sigue en Vercel, São Paulo. No se comprobó si Cloudflare podría consultar a Binance directamente.

Medido en Cloudflare el 27-dic-2026 (114 visitas, base vacía): páginas de 0 a 1 ms, sesión hasta 2, portal hasta 6 y tasa hasta 9 (solo 2 muestras). Medido en local con 60 atletas y 200 pagos: portal menos de 1 ms, panel de 2 a 6. Falta medir en Cloudflare el panel con datos. La página "no encontrada" pasaba por Next y llegó a 183 ms; por eso ahora también está ya hecha, igual que los artículos del blog. Si una página nueva no queda hecha al compilar, `scripts/paginas.mjs` detiene la publicación.

Si algún día no cabe, el plan de pago cuesta $5 al mes.

Binance no tiene ambiente de pruebas para los pagos recibidos: su red de prueba no incluye `/sapi`. La prueba será con un pago real pequeño desde otra cuenta.

### Publicar

Publicado como prueba el 27-dic-2026 en https://aguidom.azdev.workers.dev, sin secretos (WhatsApp, Binance y correo apagados). Se publica desde `~/aguidom-cloudflare`, en la computadora de Maikol. Los pasos 1 y 2 ya están hechos.

1. `npx wrangler login` (lo hace Maikol).
2. `npx wrangler d1 create aguidom` y poner el `database_id` en `wrangler.jsonc`.
3. `bun run cloudflare:publicar`.
4. `node scripts/crear-clave.mjs "Maikol" --remote` (Maikol guarda la clave).
5. Secretos con `npx wrangler secret put NOMBRE`: los de `.env.example`, incluidos correo y WhatsApp.
6. En Meta, cambiar la dirección del webhook. Hasta entonces los mensajes siguen llegando a AWS.

## Para retomar

- Reglas y permisos: `npx vitest run` (usa una D1 local). Rutas de la web: `bun test src/lib src/app`.
- Probar todo en local: `bun run cloudflare`, `npx wrangler d1 migrations apply DB --local`, `node scripts/crear-clave.mjs "Prueba"` y `bun run cloudflare:local`.
- Binance: `src/app/api/binance` (consulta), `saveBinance` en `rules.ts` (conciliación), `puente-binance/` (función en São Paulo).

## Pendiente

- Probar con una clave real y un pago real: hasta ahora todo es con datos inventados, incluida la conciliación completa en un Cloudflare local.
- La especificación TLA+ (rama `feat/especificacion-tla`) no incluye esta conciliación ni el paso a D1.

# Decorativos animados en la portada (rama feat/decorativos, 29 dic 2026)
- Pedido: elementos decorativos animados, componetizables, "que se integren muy bien".
- src/components/decorativos: 8 componentes. En la portada solo 4 (CurvaPista, Destellos, CintaMeta, Velocidad), para no recargarla.
- Curvas y rayas de velocidad se ocultan en teléfono.
- El portal de pagos no se tocó: vive en otra rama (allí encaja Confeti al verificar un pago).
- No está en master: aguidom.com no cambió.
