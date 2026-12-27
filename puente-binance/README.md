# Puente con Binance

Función en São Paulo (Vercel, región `gru1`) que consulta los pagos recibidos. Binance bloquea a los servidores de EE. UU., donde está el portal.

Variables en Vercel (nunca en el repositorio):

- `BINANCE_API_KEY` y `BINANCE_API_SECRET`: clave creada en Binance **solo con «Enable Reading»**.
- `PUENTE_CLAVE`: una contraseña larga inventada. La misma va en el portal como `BINANCE_PUENTE_CLAVE`.

En el portal: `BINANCE_PUENTE_URL` (la dirección que termina en `/api/recibidos`) y `BINANCE_PUENTE_CLAVE`.
