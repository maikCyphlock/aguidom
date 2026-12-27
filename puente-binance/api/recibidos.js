const { createHmac, timingSafeEqual } = require("node:crypto");

// Binance no responde a servidores de EE. UU., donde está el portal. Esta función
// corre en São Paulo, guarda la clave (de solo lectura) y devuelve lo recibido.
const API = "https://api.binance.com/sapi/v1/pay/transactions";
const WEEK = 7 * 864e5;

const same = (a, b) => {
  const [x, y] = [Buffer.from(a), Buffer.from(b)];
  return x.length === y.length && timingSafeEqual(x, y);
};

/** Solo dinero que entra, en dólares digitales, de otra persona o comercio. Sin correos ni teléfonos. */
const received = (rows) => rows
  .filter((t) => ["C2C", "PAY"].includes(t.orderType) && Number(t.amount) > 0 && ["USDT", "USDC"].includes(t.currency))
  .map((t) => ({ id: t.transactionId, amount: t.amount, at: new Date(t.transactionTime).toISOString(), payer: t.payerInfo?.name ?? null }));

module.exports = async (req, res) => {
  const { BINANCE_API_KEY: key, BINANCE_API_SECRET: secret, PUENTE_CLAVE: password } = process.env;
  res.setHeader("cache-control", "no-store");
  if (!key || !secret || !password) return res.status(503).json({ error: "Faltan las claves." });
  if (!same(req.headers.authorization ?? "", `Bearer ${password}`)) return res.status(401).json({ error: "No autorizado." });

  const now = Date.now();
  const since = Math.max(Number(req.query.desde) || 0, now - WEEK);
  const query = new URLSearchParams({ startTime: since, endTime: now, limit: 100, recvWindow: 10000, timestamp: now }).toString();
  const signature = createHmac("sha256", secret).update(query).digest("hex");
  try {
    const answer = await fetch(`${API}?${query}&signature=${signature}`, { headers: { "X-MBX-APIKEY": key }, signal: AbortSignal.timeout(8000) });
    const body = await answer.json();
    if (!answer.ok || body.code !== "000000") throw new Error(`Binance respondió ${answer.status}: ${body.code} ${body.msg ?? body.message}`);
    return res.json(received(body.data ?? []));
  } catch (error) {
    console.error("binance:", error.message);
    return res.status(502).json({ error: "Binance no respondió." });
  }
};
module.exports.received = received;
