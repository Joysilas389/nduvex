// NDUVEX AI proxy: a Cloudflare Worker that holds the DeepSeek key as an encrypted secret
// and forwards only well-formed chat requests from the NDUVEX site.
//
// Protection, in layers:
//  - the key never leaves Cloudflare (secret DEEPSEEK_API_KEY, set with `wrangler secret put`);
//  - only the allowed site origins get a CORS answer, so other websites cannot use it from a browser;
//  - the request is rebuilt from a whitelist: two models, two roles, a size limit, a token cap;
//  - a daily budget across everyone, and a per-address hourly limit, both counted in KV.
// Origin checks do not stop a determined script outside a browser, which is why the caps matter.

const MODEL_MAP = {
  fast: "deepseek-flash",
  careful: "deepseek-v4-pro",
  "deepseek-flash": "deepseek-flash",
  "deepseek-v4-pro": "deepseek-v4-pro",
};
const MAX_INPUT_CHARS = 60000;
const MAX_TOKENS = 4000;
const UPSTREAM = "https://api.deepseek.com/chat/completions";

function cors(origin, env) {
  const allowed = (env.ALLOWED_ORIGINS || "https://joysilas389.github.io").split(",").map((s) => s.trim());
  if (!origin || !allowed.includes(origin)) return null;
  return {
    "Access-Control-Allow-Origin": origin,
    "Access-Control-Allow-Methods": "POST, OPTIONS",
    "Access-Control-Allow-Headers": "Content-Type",
    "Access-Control-Max-Age": "86400",
    Vary: "Origin",
  };
}

const json = (status, message, headers) =>
  new Response(JSON.stringify({ error: { message } }), { status, headers: { ...headers, "Content-Type": "application/json" } });

async function bump(kv, key, ttl) {
  const n = Number((await kv.get(key)) || 0) + 1;
  await kv.put(key, String(n), { expirationTtl: ttl });
  return n;
}

export default {
  async fetch(request, env) {
    const headers = cors(request.headers.get("Origin"), env);
    if (!headers) return new Response("Forbidden", { status: 403 });
    if (request.method === "OPTIONS") return new Response(null, { status: 204, headers });
    if (request.method !== "POST") return json(405, "Use POST.", headers);
    if (!env.DEEPSEEK_API_KEY) return json(500, "The proxy has no key configured.", headers);

    let body;
    try { body = await request.json(); } catch { return json(400, "Bad request.", headers); }
    const messages = Array.isArray(body.messages) ? body.messages : [];
    const clean = messages
      .filter((m) => m && (m.role === "system" || m.role === "user") && typeof m.content === "string")
      .slice(0, 2)
      .map((m) => ({ role: m.role, content: m.content }));
    const size = clean.reduce((a, m) => a + m.content.length, 0);
    if (!clean.length || size > MAX_INPUT_CHARS) return json(400, "The request is empty or too long.", headers);
    const model = MODEL_MAP[body.model] || "deepseek-flash";

    // Limits: per address per hour, and for everyone per day.
    const day = new Date().toISOString().slice(0, 10);
    const ip = request.headers.get("CF-Connecting-IP") || "unknown";
    const hour = new Date().toISOString().slice(0, 13);
    if (env.LIMITS) {
      const mine = await bump(env.LIMITS, `ip:${ip}:${hour}`, 7200);
      if (mine > Number(env.PER_IP_HOURLY || 30)) return json(429, "Hourly limit reached. Try again later.", headers);
      const all = await bump(env.LIMITS, `day:${day}`, 172800);
      if (all > Number(env.DAILY_REQUESTS || 300)) return json(429, "Today's limit is reached. Try again tomorrow.", headers);
    }

    const upstream = await fetch(UPSTREAM, {
      method: "POST",
      headers: { "Content-Type": "application/json", Authorization: `Bearer ${env.DEEPSEEK_API_KEY}` },
      body: JSON.stringify({
        model,
        messages: clean,
        stream: true,
        max_tokens: MAX_TOKENS,
        thinking: { type: model === "deepseek-flash" ? "disabled" : "enabled" },
      }),
    });
    if (!upstream.ok) return json(upstream.status === 402 ? 402 : 502, "The AI service refused the request.", headers);
    return new Response(upstream.body, {
      status: 200,
      headers: { ...headers, "Content-Type": "text/event-stream", "Cache-Control": "no-store" },
    });
  },
};
