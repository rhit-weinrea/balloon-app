const UPSTREAM = "https://a.windbornesystems.com/treasure";

function corsify(resp, request) {
  const origin = request.headers.get("Origin") || "*";
  const headers = new Headers(resp.headers);
  headers.set("Access-Control-Allow-Origin", origin);
  headers.set("Vary", "Origin");
  headers.set("Access-Control-Allow-Methods", "GET, OPTIONS");
  headers.set("Access-Control-Allow-Headers", "Content-Type");
  headers.set("Cache-Control", "public, max-age=300");
  return new Response(resp.body, { status: resp.status, headers });
}

async function handleHour(request, hour) {
  // sanitize to 00..23
  hour = String(hour).replace(/[^0-9]/g, "");
  if (hour.length === 1) hour = "0" + hour;
  if (!/^(0\d|1\d|2[0-3])$/.test(hour)) {
    return corsify(new Response(JSON.stringify({ error: "hour must be 00..23" }), {
      status: 400, headers: { "Content-Type": "application/json" }
    }), request);
  }

  const cache = caches.default;
  const cacheKey = new Request(new URL(request.url), request);
  const cached = await cache.match(cacheKey);
  if (cached) return corsify(cached, request);

  const upstream = await fetch(`${UPSTREAM}/${hour}.json`, { cf: { cacheTtl: 300, cacheEverything: true }});
  const body = await upstream.text();
  const resp = new Response(body, { status: upstream.status, headers: { "Content-Type": "application/json; charset=utf-8" } });
  if (upstream.ok) await cache.put(cacheKey, resp.clone());
  return corsify(resp, request);
}

async function handle24h(request) {
  const hours = Array.from({ length: 24 }, (_, i) => String(i).padStart(2, "0"));
  const jobs = hours.map(h =>
    fetch(`${UPSTREAM}/${h}.json`, { cf: { cacheTtl: 180, cacheEverything: true } })
      .then(r => r.ok ? r.json() : [])
      .catch(() => [])
  );
  const results = await Promise.all(jobs);
  const flat = [];
  const walk = (x) => {
    if (!x) return;
    if (Array.isArray(x)) { x.forEach(walk); return; }
    if (typeof x === "object") {
      flat.push(x);
      for (const k in x) if (typeof x[k] === "object") walk(x[k]);
    }
  };
  results.forEach(walk);
  return corsify(new Response(JSON.stringify({ items: flat, count: flat.length }), {
    headers: { "Content-Type": "application/json; charset=utf-8" }
  }), request);
}

function handleOptions(request) {
  return corsify(new Response(null, { status: 204 }), request);
}

export default {
  async fetch(request, env, ctx) {
    const url = new URL(request.url);
    if (request.method === "OPTIONS") return handleOptions(request);

    if (url.pathname.startsWith("/api/balloons/")) {
      const tail = url.pathname.replace("/api/balloons/", ""); // e.g. "03" or "24h"
      if (tail === "24h") return handle24h(request);
      return handleHour(request, tail);
    }

    // (Optional) serve your built Vite app if you host assets from the Worker.
    // Otherwise return 404 to let your static host handle it.
    return new Response("Not found", { status: 404 });
  }
};
