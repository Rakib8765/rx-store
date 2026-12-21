const json = (data, status = 200) =>
  new Response(JSON.stringify(data), { status, headers: { "content-type": "application/json" } });

async function hash(s) {
  const buf = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(String(s)));
  return [...new Uint8Array(buf)].map((b) => b.toString(16).padStart(2, "0")).join("");
}

export async function onRequest(context) {
  const { request, env } = context;
  const kv = env.RX_KV;
  const url = new URL(request.url);
  const action = url.searchParams.get("action");
  const getJSON = async (k) => { const v = await kv.get(k); return v ? JSON.parse(v) : null; };
  const setJSON = (k, v) => kv.put(k, JSON.stringify(v));

  async function notify(order) {
    const text = [`🛒 New RX STORE Order ${order.id}`,
      ...order.items.map((i) => `${i.name} x${i.qty} = ৳${i.price * i.qty}`),
      `Total: ৳${order.total}`, `Payment: ${order.payment}`, `Name: ${order.name}`,
      `Phone: ${order.phone}`, `TrxID: ${order.trxid}`].join("\n");
    const jobs = [];
    if (env.WHATSAPP_PHONE && env.CALLMEBOT_APIKEY)
      jobs.push(fetch(`https://api.callmebot.com/whatsapp.php?phone=${encodeURIComponent(env.WHATSAPP_PHONE)}&text=${encodeURIComponent(text)}&apikey=${encodeURIComponent(env.CALLMEBOT_APIKEY)}`).catch(() => {}));
    if (env.TELEGRAM_BOT_TOKEN && env.TELEGRAM_ADMIN_CHAT_ID)
      jobs.push(fetch(`https://api.telegram.org/bot${env.TELEGRAM_BOT_TOKEN}/sendMessage`, {
        method: "POST", headers: { "content-type": "application/json" },
        body: JSON.stringify({ chat_id: env.TELEGRAM_ADMIN_CHAT_ID, text }) }).catch(() => {}));
    await Promise.all(jobs);
  }

  if (request.method === "POST" && action === "order") {
    const body = await request.json().catch(() => null);
    if (!body || !Array.isArray(body.items) || !body.items.length) return json({ error: "Empty order" }, 400);
    const order = { id: "RX-" + Date.now().toString(36).toUpperCase(), items: body.items,
      total: body.items.reduce((a, i) => a + i.price * i.qty, 0), payment: body.payment || "",
      name: body.name || "", phone: body.phone || "", trxid: body.trxid || "",
      status: "Pending", createdAt: new Date().toISOString() };
    await setJSON("order:" + order.id, order);
    await notify(order);
    return json({ ok: true, id: order.id });
  }
  if (request.method === "POST" && action === "set-code") {
    if (await getJSON("admin-code-hash")) return json({ error: "Code already set" }, 400);
    const body = await request.json().catch(() => ({}));
    if (!body.code || String(body.code).length < 6) return json({ error: "Code must be at least 6 characters" }, 400);
    await setJSON("admin-code-hash", { hash: await hash(body.code) });
    return json({ ok: true });
  }
  if (action === "code-status") return json({ codeSet: Boolean(await getJSON("admin-code-hash")) });
  if (action === "products") return json({ products: await getJSON("products") });
  if (action === "settings") return json({ settings: (await getJSON("settings")) || {} });

  const saved = await getJSON("admin-code-hash");
  const code = request.headers.get("x-admin-code") || "";
  if (!saved || (await hash(code)) !== saved.hash) return json({ error: "Incorrect access code" }, 401);

  if (request.method === "GET" && action === "list") {
    const { keys } = await kv.list({ prefix: "order:" });
    const orders = [];
    for (const k of keys) { const o = await getJSON(k.name); if (o) orders.push(o); }
    orders.sort((a, b) => b.createdAt.localeCompare(a.createdAt));
    return json({ orders });
  }
  if (request.method === "POST" && action === "status") {
    const body = await request.json().catch(() => ({}));
    const order = await getJSON("order:" + body.id);
    if (!order) return json({ error: "Order not found" }, 404);
    order.status = body.status || order.status;
    await setJSON("order:" + body.id, order);
    return json({ ok: true, order });
  }
  if (request.method === "POST" && action === "save-products") {
    const body = await request.json().catch(() => ({}));
    if (!Array.isArray(body.products)) return json({ error: "products required" }, 400);
    await setJSON("products", body.products);
    return json({ ok: true, count: body.products.length });
  }
  if (request.method === "POST" && action === "save-settings") {
    const body = await request.json().catch(() => ({}));
    await setJSON("settings", body.settings || {});
    return json({ ok: true });
  }
  if (request.method === "POST" && action === "change-code") {
    const body = await request.json().catch(() => ({}));
    if (!body.newCode || String(body.newCode).length < 6) return json({ error: "Code must be at least 6 characters" }, 400);
    await setJSON("admin-code-hash", { hash: await hash(body.newCode) });
    return json({ ok: true });
  }
  return json({ error: "Not found" }, 404);
}
