// Cloudflare Worker: 화면(static)은 그대로 내보내고, /api/* 요청은 PC 도우미로 전달
// PC 도우미는 켜질 때마다 바뀌는 임시 터널 주소를 /api/_relay 로 등록한다 (REGISTER_KEY 필요)

const json = (status, obj) =>
  new Response(JSON.stringify(obj), {
    status,
    headers: { "Content-Type": "application/json; charset=utf-8", "Cache-Control": "no-store" },
  });

function sameSecret(a, b) {
  const enc = new TextEncoder();
  const x = enc.encode((a || "").trim()), y = enc.encode((b || "").trim());
  if (!y.length || x.length !== y.length) return false;
  return crypto.subtle.timingSafeEqual(x, y);
}

const TUNNEL_RE = /^https:\/\/[a-z0-9-]+\.trycloudflare\.com$/;
const PASS_HEADERS = ["content-type", "x-access-key"];

export default {
  async fetch(request, env) {
    const url = new URL(request.url);
    if (!url.pathname.startsWith("/api/")) return env.ASSETS.fetch(request);

    // PC 도우미의 주소 등록·해제
    if (url.pathname === "/api/_relay") {
      if (request.method !== "POST") return json(405, { error: "POST만 가능" });
      if (!sameSecret(request.headers.get("X-Register-Key"), env.REGISTER_KEY)) return json(403, { error: "등록 권한 없음" });
      const body = await request.json().catch(() => ({}));
      if (body.url) {
        if (!TUNNEL_RE.test(body.url)) return json(400, { error: "허용되지 않는 주소" });
        await env.KV.put("backend", body.url);
      } else {
        await env.KV.delete("backend");
      }
      return json(200, { ok: true });
    }

    // 나머지 /api/* → PC 도우미로 전달 (접속 열쇠 검사는 PC 쪽에서)
    const backend = await env.KV.get("backend");
    if (!backend) return json(503, { error: "PC 도우미 꺼짐" });
    const headers = new Headers();
    for (const h of PASS_HEADERS) {
      const v = request.headers.get(h);
      if (v) headers.set(h, v);
    }
    const init = { method: request.method, headers };
    if (!["GET", "HEAD"].includes(request.method)) init.body = await request.arrayBuffer();
    try {
      const resp = await fetch(backend + url.pathname + url.search, init);
      const out = new Response(resp.body, resp);
      out.headers.set("Cache-Control", "no-store");
      return out;
    } catch (e) {
      return json(502, { error: "PC 도우미 연결 실패" });
    }
  },
};
