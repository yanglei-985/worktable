// WorkTable 评价墙：匿名查看/发表，仅持有 ADMIN_KEY 的管理者可删除
const ORIGINS = ["https://yanglei-985.github.io"];
function cors(req) {
  const o = req.headers.get("Origin") || "";
  return {
    "Access-Control-Allow-Origin": ORIGINS.includes(o) ? o : ORIGINS[0],
    "Access-Control-Allow-Methods": "GET,POST,DELETE,OPTIONS",
    "Access-Control-Allow-Headers": "Content-Type,X-Admin-Key",
    "Vary": "Origin",
  };
}
const json = (req, data, status = 200) =>
  new Response(JSON.stringify(data), { status, headers: { "Content-Type": "application/json; charset=utf-8", ...cors(req) } });

async function sha(s) {
  const b = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(s));
  return [...new Uint8Array(b)].map(x => x.toString(16).padStart(2, "0")).join("");
}

export default {
  async fetch(req, env) {
    const url = new URL(req.url);
    if (req.method === "OPTIONS") return new Response(null, { headers: cors(req) });
    if (url.pathname !== "/api/reviews" && !url.pathname.startsWith("/api/reviews/")) return json(req, { error: "not found" }, 404);

    if (req.method === "GET") {
      const { results } = await env.DB.prepare(
        "SELECT id, name, rating, content, created_at FROM reviews ORDER BY id DESC LIMIT 200").all();
      return json(req, { reviews: results });
    }

    if (req.method === "POST") {
      let b; try { b = await req.json(); } catch { return json(req, { error: "格式错误" }, 400); }
      if (b.website) return json(req, { ok: true }); // 蜜罐
      const name = String(b.name || "").trim().slice(0, 30) || "匿名访客";
      const content = String(b.content || "").trim();
      const rating = Math.max(0, Math.min(5, parseInt(b.rating) || 0));
      if (content.length < 1 || content.length > 500) return json(req, { error: "评价需 1–500 字" }, 400);
      const ip = req.headers.get("CF-Connecting-IP") || "0";
      const iph = (await sha(ip + (env.SALT || ""))).slice(0, 16);
      const recent = await env.DB.prepare(
        "SELECT COUNT(*) AS n FROM reviews WHERE ip_hash = ? AND created_at > datetime('now','-10 minutes')").bind(iph).first();
      if (recent && recent.n >= 3) return json(req, { error: "发得太快了，10 分钟后再试" }, 429);
      const r = await env.DB.prepare(
        "INSERT INTO reviews (name, rating, content, ip_hash) VALUES (?, ?, ?, ?) RETURNING id, name, rating, content, created_at")
        .bind(name, rating, content, iph).first();
      return json(req, { review: r }, 201);
    }

    if (req.method === "DELETE") {
      const key = req.headers.get("X-Admin-Key") || "";
      if (!env.ADMIN_KEY || key !== env.ADMIN_KEY) return json(req, { error: "无权删除" }, 403);
      const id = parseInt(url.pathname.split("/").pop());
      if (!id) return json(req, { error: "缺少 id" }, 400);
      await env.DB.prepare("DELETE FROM reviews WHERE id = ?").bind(id).run();
      return json(req, { ok: true });
    }
    return json(req, { error: "method not allowed" }, 405);
  },
};
