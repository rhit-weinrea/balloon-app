// Cloudflare Pages Function: GET /api/balloons/:hour
// Usage from the browser: fetch("/api/balloons/03").then(r => r.json())

const UPSTREAM = "https://a.windbornesystems.com/treasure";

function corsify(resp, request) {
  const origin = request.headers.get("Origin") || "*";
  const headers = new Headers(resp.headers);
  headers.set("Access-Control-Allow-Origin", origin);
  headers.set("Vary", "Origin");
  headers.set("Access-Control-Allow-Methods", "GET, OPTIONS");
  headers.set("Access-Control-Allow-Headers", "Content-Type");
  headers.set("Cache-Control", "public, max-age=300"); // 5 min
  return new Response(resp.body, { status: resp.status, headers });
}

export async function onRequestOptions({ request }) {
  // Preflight support
  return corsify(new Response(null, { status: 204 }), request);
}

export async function onRequestGet({ request, params }) {
  try {
    // sanitize :hour -> "00".."23"
    let hour = String(params.hour || "").replace(/[^0-9]/g, "");
    if (hour.length === 1) hour = "0" + hour;
    if (!/^(0\d|1\d|2[0-3])$/.test(hour)) {
      return corsify(new Response(JSON.stringify({ error: "hour must be 00..23" }), {
        status: 400, headers: { "Content-Type": "application/json" }
      }), request);
    }

    const url = `${UPSTREAM}/${hour}.json`;

    // edge cache (5 min)
    const cache = caches.default;
    const cacheKey = new Request(new URL(request.url), request);
    let cached = await cache.match(cacheKey);
    if (cached) return corsify(cached, request);

    const upstream = await fetch(url, {
      // Hint Cloudflare to cache the upstream too
      cf: { cacheTtl: 300, cacheEverything: true },
      // Avoid opaque no-cors
      method: "GET",
    });

    // pass through body as-is; just ensure JSON type & CORS
    const body = await upstream.text();
    const resp = new Response(body, {
      status: upstream.status,
      headers: {
        "Content-Type": "application/json; charset=utf-8"
      }
    });

    // store to edge cache
    if (upstream.ok) await cache.put(cacheKey, resp.clone());

    return corsify(resp, request);
  } catch (err) {
    return corsify(new Response(JSON.stringify({ error: "proxy_failed", detail: String(err) }), {
      status: 502, headers: { "Content-Type": "application/json" }
    }), request);
  }
}
