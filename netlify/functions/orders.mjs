import { getStore } from "@netlify/blobs";
import { createHash } from "node:crypto";

const store = () => getStore("rx-orders");
const hash = (s) => createHash("sha256").update(String(s)).digest("hex");
const json = (data, status = 200) =>
  new Response(JSON.stringify(data), { status, headers: { "content-type": "application/json" } });

async function notify(order) {
  const lines = [
    `🛒 New RX STORE Order ${order.id}`,
    ...order.items.map((i) => `${i.name} x${i.qty} = ৳${i.price * i.qty}`),
    `Total: ৳${order.total}`,
    `Payment: ${order.payment}`,
    `Name: ${order.name}`,
    `Phone: ${order.phone}`,
    `TrxID: ${order.trxid}`,
  ];
  const text = lines.join("\n");
  const jobs = [];
  const waPhone = process.env.WHATSAPP_PHONE;
  const waKey = process.env.CALLMEBOT_APIKEY;
  if (waPhone && waKey) {
    jobs.push(fetch(
      `https://api.callmebot.com/whatsapp.php?phone=${encodeURIComponent(waPhone)}&text=${encodeURIComponent(text)}&apikey=${encodeURIComponent(waKey)}`
    ).catch(() => {}));
  }
  const tgToken = process.env.TELEGRAM_BOT_TOKEN;
  const tgChat = process.env.TELEGRAM_ADMIN_CHAT_ID;
  if (tgToken && tgChat) {
    jobs.push(fetch(`https://api.telegram.org/bot${tgToken}/sendMessage`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ chat_id: tgChat, text }),
    }).catch(() => {}));
  }
  await Promise.all(jobs);
}

async function checkAdmin(req) {
  const code = req.headers.get("x-admin-code") || "";
  const saved = await store().get("admin-code-hash", { type: "json" });
  if (!saved) return { first: true };
  return { ok: hash(code) === saved.hash };
}

export default async (req) => {
  const url = new URL(req.url);
  const action = url.searchParams.get("action");

  if (req.method === "POST" && action === "order") {
    const body = await req.json().catch(() => null);
    if (!body || !Array.isArray(body.items) || !body.items.length) return json({ error: "Empty order" }, 400);
    const order = {
      id: "RX-" + Date.now().toString(36).toUpperCase(),
      items: body.items,
      total: body.items.reduce((a, i) => a + i.price * i.qty, 0),
      payment: body.payment || "",
      name: body.name || "",
      phone: body.phone || "",
      trxid: body.trxid || "",
      status: "Pending",
      createdAt: new Date().toISOString(),
    };
    await store().setJSON("order:" + order.id, order);
    await notify(order);
    return json({ ok: true, id: order.id });
  }

  if (req.method === "POST" && action === "set-code") {
    const saved = await store().get("admin-code-hash", { type: "json" });
    if (saved) return json({ error: "Code already set" }, 400);
    const body = await req.json().catch(() => ({}));
    if (!body.code || String(body.code).length < 6) return json({ error: "Code must be at least 6 characters" }, 400);
    await store().setJSON("admin-code-hash", { hash: hash(body.code) });
    return json({ ok: true });
  }

  if (action === "code-status") {
    const saved = await store().get("admin-code-hash", { type: "json" });
    return json({ codeSet: Boolean(saved) });
  }

  if (action === "products") {
    const saved = await store().get("products", { type: "json" });
    return json({ products: saved || null });
  }
  if (action === "settings") {
    const saved = await store().get("settings", { type: "json" });
    return json({ settings: saved || {} });
  }

  const auth = await checkAdmin(req);
  if (!auth.ok) return json({ error: "Incorrect access code" }, 401);

  if (req.method === "GET" && action === "list") {
    const { blobs } = await store().list({ prefix: "order:" });
    const orders = [];
    for (const b of blobs) {
      const o = await store().get(b.key, { type: "json" });
      if (o) orders.push(o);
    }
    orders.sort((a, b) => b.createdAt.localeCompare(a.createdAt));
    return json({ orders });
  }

  if (req.method === "POST" && action === "change-code") {
    const body = await req.json().catch(() => ({}));
    if (!body.newCode || String(body.newCode).length < 6) return json({ error: "Code must be at least 6 characters" }, 400);
    await store().setJSON("admin-code-hash", { hash: hash(body.newCode) });
    return json({ ok: true });
  }

  if (req.method === "POST" && action === "status") {
    const body = await req.json().catch(() => ({}));
    const key = "order:" + body.id;
    const order = await store().get(key, { type: "json" });
    if (!order) return json({ error: "Order not found" }, 404);
    order.status = body.status || order.status;
    await store().setJSON(key, order);
    return json({ ok: true, order });
  }

  if (req.method === "POST" && action === "save-products") {
    const body = await req.json().catch(() => ({}));
    if (!Array.isArray(body.products)) return json({ error: "products required" }, 400);
    await store().setJSON("products", body.products);
    return json({ ok: true, count: body.products.length });
  }
  if (req.method === "POST" && action === "save-settings") {
    const body = await req.json().catch(() => ({}));
    await store().setJSON("settings", body.settings || {});
    return json({ ok: true });
  }

  return json({ error: "Not found" }, 404);
};

export const config = { path: "/api/orders" };
