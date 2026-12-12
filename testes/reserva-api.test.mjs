/* reserva-api.js: as telas vão à API nova só no endereço novo, só nas ações portadas, e voltam ao Apps Script
   quando a API responde USAR_ANTIGO (chave desligada) ou 404. Erro de rede num POST não repete no Apps Script.
   A conferência em navegador real (Chromium) está descrita no PR. Roda com: node --test testes/*.test.mjs */
import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import vm from "node:vm";

const SR = "https://script.google.com/macros/s/AKfycbzwUIApU5nKXi1vG3cEs_V2DWCdkLDwY_vo0zBxO59ZBLbEihIxuOqbHdNLm-8pVVwVJQ/exec";
const CODIGO = fs.readFileSync(new URL("../reserva-api.js", import.meta.url), "utf8");

function mundo(host, api) {
  const pedidos = [], guardado = {};
  const fetchFalso = async (u, init = {}) => {
    const url = String(u), metodo = (init.method || "GET").toUpperCase();
    if (url.startsWith("/api/publico/reserva/")) {
      pedidos.push("API " + metodo + " " + url);
      const r = api(url, init);
      if (r === "rede") throw new TypeError("Failed to fetch");
      return new Response(JSON.stringify(r.corpo), { status: r.status });
    }
    pedidos.push("SR " + metodo + " " + url.replace(SR, ""));
    return new Response('{"ok":true,"de":"sr"}');
  };
  const win = { fetch: fetchFalso };
  const ctx = { window: win, location: { hostname: host }, document: { querySelector: () => null },
    sessionStorage: { getItem: (k) => guardado[k] ?? null, setItem: (k, v) => { guardado[k] = String(v); } },
    URL, URLSearchParams, Response, Promise, JSON, Date, Number, String, Object };
  vm.createContext(ctx);
  vm.runInContext(CODIGO, ctx);
  return { f: win.fetch, pedidos };
}
const post = (acao, extra = {}) => [SR, { method: "POST", headers: { "Content-Type": "text/plain;charset=utf-8" }, body: JSON.stringify({ acao, ...extra }) }];
const antigo = () => ({ status: 409, corpo: { ok: false, erro: "USAR_ANTIGO", usarAntigo: true, motivo: "CHAVE_ANTIGO" } });
const novo = () => ({ status: 200, corpo: { ok: true, de: "api" } });

test("GitHub Pages e outros hosts: nada muda, vai direto ao Apps Script", async () => {
  for (const host of ["devmoraiseng.github.io", "localhost", "moraisengenhariaeconstrucao.com.evil.io"]) {
    const w = mundo(host, novo);
    assert.equal((await (await w.f(...post("criar"))).json()).de, "sr", host);
    assert.deepEqual(w.pedidos, ["SR POST "], host);
  }
});

test("chave desligada: tenta a API, volta ao Apps Script e lembra (o próximo vai direto)", async () => {
  const w = mundo("mapas.moraisengenhariaeconstrucao.com", antigo);
  assert.equal((await (await w.f(...post("criarProposta", { dados: {} }))).json()).de, "sr");
  assert.equal((await (await w.f(...post("criarProposta", { dados: {} }))).json()).de, "sr");
  assert.deepEqual(w.pedidos, ["API POST /api/publico/reserva/criarProposta", "SR POST ", "SR POST "]);
});

test("chave ligada: ações portadas vão à API com o mesmo corpo; as outras seguem no Apps Script", async () => {
  let corpo;
  const w = mundo("mapas.moraisengenhariaeconstrucao.com", (u, init) => { corpo = init.body; return novo(); });
  assert.equal((await (await w.f(...post("anexarProposta", { pageId: "p", idEnvio: "e" }))).json()).de, "api");
  assert.deepEqual(JSON.parse(corpo), { acao: "anexarProposta", pageId: "p", idEnvio: "e" });
  for (const a of ["completarVenda", "completarProposta", "anexarVenda", "emailPropostaFinal", "heartbeat"])
    assert.equal((await (await w.f(...post(a))).json()).de, "sr", a);
  assert.equal((await (await w.f(SR + "?acao=status&id=abc")).json()).de, "api");
  assert.equal((await (await w.f(SR + "?acao=propostaPorEnvio&id=x")).json()).de, "api");
  assert.equal((await (await w.f(SR + "?acao=esquema")).json()).de, "sr");
  assert.equal((await (await w.f(SR + "?acao=vendaCompletar&p=1&t=2")).json()).de, "sr");
  assert.ok(w.pedidos.includes("API GET /api/publico/reserva/propostaPorEnvio?idEnvio=x"));
});

test("404 da API (ex.: status de simulação antiga do Notion) volta ao Apps Script sem lembrar", async () => {
  const w = mundo("mapas.moraisengenhariaeconstrucao.com", () => ({ status: 404, corpo: { ok: false } }));
  assert.equal((await (await w.f(SR + "?acao=status&id=" + "a".repeat(32))).json()).de, "sr");
  assert.equal((await (await w.f(SR + "?acao=status&id=" + "a".repeat(32))).json()).de, "sr");
  assert.equal(w.pedidos.filter((p) => p.startsWith("API")).length, 2);
});

test("erro de rede: POST NÃO repete no Apps Script (o novo pode ter gravado); GET cai no Apps Script", async () => {
  const w = mundo("mapas.moraisengenhariaeconstrucao.com", () => "rede");
  await assert.rejects(() => w.f(...post("criar")));
  assert.equal((await (await w.f(SR + "?acao=unidades")).json()).de, "sr");
  assert.deepEqual(w.pedidos, ["API POST /api/publico/reserva/criar", "API GET /api/publico/reserva/unidades", "SR GET ?acao=unidades"]);
});

test("as 8 telas públicas carregam o reserva-api.js no <head>, sem async, antes dos scripts da página", () => {
  for (const t of ["index", "tabela", "simulador", "enviado", "proposta", "completar", "completar-venda", "visualizar"]) {
    const h = fs.readFileSync(new URL(`../${t}.html`, import.meta.url), "utf8");
    const cab = h.match(/<head[^>]*>([\s\S]*?)<\/head>/i)[1];
    assert.match(cab, /<script src="reserva-api\.js"><\/script>/, t);
    const antes = cab.slice(0, cab.indexOf('<script src="reserva-api.js"'));
    assert.doesNotMatch(antes.replace('<script src="redirecionar-novo.js" async></script>', ""), /<script/i, t);
  }
});
