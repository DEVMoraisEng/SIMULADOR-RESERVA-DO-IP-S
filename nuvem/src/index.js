export default {
  async fetch(req, env) {
    const u = new URL(req.url);
    if (u.pathname.endsWith("/")) {
      u.pathname += "index.html";
      const r = await env.ASSETS.fetch(new Request(u, req));
      if (r.status !== 404) return r;
    } else if (!u.pathname.split("/").pop().includes(".")) {
      u.pathname += "/";
      return Response.redirect(u.toString(), 302);
    }
    return new Response("Página não encontrada", { status: 404, headers: { "content-type": "text/plain; charset=utf-8" } });
  },
};
