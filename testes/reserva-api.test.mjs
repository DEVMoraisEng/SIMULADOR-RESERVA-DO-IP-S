/* reserva-api.js: as telas vão à API nova só no endereço novo, só nas ações portadas, e voltam ao Apps Script
   quando a API responde USAR_ANTIGO (chave desligada) ou 404. Erro de rede num POST não repete no Apps Script.
   A conferência em navegador real (Chromium) está descrita no PR. Roda com: node --test testes/*.test.mjs */
import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import vm from "node:vm";

const SR = "https://script.google.com/macros/s/AKfycbzwUIApU5nKXi1vG3cEs_V2DWCdkLDwY_vo0zBxO59ZBLbEihIxuOqbHdNLm-8pVVwVJQ/exec";
const CODIGO = fs.readFileSync(new URL("../reserva-api.js", import.meta.url), "utf8");

function mundo(host, api, opcoes = {}) {
  const pedidos = [], guardado = {}, cabs = [];
  const fetchFalso = async (u, init = {}) => {
    const url = String(u), metodo = (init.method || "GET").toUpperCase();
    if (url.startsWith("/api/publico/reserva/")) {
      pedidos.push("API " + metodo + " " + url);
      cabs.push(init.headers || {});
      (opcoes.credenciais = opcoes.credenciais || []).push(init.credentials);
      const r = api(url, init);
      if (r === "rede") throw new TypeError("Failed to fetch");
      if (r.bruto) return new Response(r.bruto, { status: 200, headers: r.cab });
      return new Response(JSON.stringify(r.corpo), { status: r.status, headers: { "content-type": "application/json" } });
    }
    if (url.startsWith("https://storage.exemplo/")) {
      pedidos.push("STORAGE " + metodo + " " + url);
      opcoes.subidos = (opcoes.subidos || []).concat([init.body]);
      return new Response("{}", { status: 200 });
    }
    pedidos.push("SR " + metodo + " " + url.replace(SR, ""));
    return new Response('{"ok":true,"de":"sr"}');
  };
  const win = { fetch: fetchFalso };
  const ctx = { window: win, location: { hostname: host }, document: { querySelector: () => null },
    sessionStorage: { getItem: (k) => guardado[k] ?? null, setItem: (k, v) => { guardado[k] = String(v); } },
    localStorage: { getItem: (k) => (opcoes.teste && k === "reservaTeste" ? "1" : null) },
    URL, URLSearchParams, Response, Promise, JSON, Date, Number, String, Object, Array, Uint8Array, atob, btoa };
  vm.createContext(ctx);
  vm.runInContext(CODIGO, ctx);
  return { f: win.fetch, pedidos, cabs, opcoes };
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
  for (const a of ["completarVenda", "completarProposta", "anexarVenda"])
    assert.equal((await (await w.f(...post(a))).json()).de, "api", a);
  for (const a of ["emailPropostaFinal", "heartbeat", "emailNaConversa", "vendaSincronizar"])
    assert.equal((await (await w.f(...post(a))).json()).de, "sr", a);
  assert.equal((await (await w.f(SR + "?acao=status&id=abc")).json()).de, "api");
  assert.equal((await (await w.f(SR + "?acao=propostaPorEnvio&id=x")).json()).de, "api");
  assert.equal((await (await w.f(SR + "?acao=esquema")).json()).de, "sr");
  assert.equal((await (await w.f(SR + "?acao=vendaCompletar&p=1&t=2")).json()).de, "api");
  assert.equal((await (await w.f(SR + "?acao=propostaVer&p=1&t=2")).json()).de, "api");
  // a query vai inteira, igual ao SR
  assert.ok(w.pedidos.includes("API GET /api/publico/reserva/propostaPorEnvio?acao=propostaPorEnvio&id=x"));
  assert.ok(w.pedidos.includes("API GET /api/publico/reserva/vendaCompletar?acao=vendaCompletar&p=1&t=2"));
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
  assert.deepEqual(w.pedidos, ["API POST /api/publico/reserva/criar", "API GET /api/publico/reserva/unidades?acao=unidades", "SR GET ?acao=unidades"]);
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

test("anexos: cada base64 sobe ao Storage antes e o pedido leva {storage: ref}; upload desligado = tudo ao SR", async () => {
  let corpo, n = 0;
  const w = mundo("mapas.moraisengenhariaeconstrucao.com", (u, init) => {
    if (u.endsWith("/upload")) return { status: 200, corpo: { ok: true, ref: "reserva-tmp/r" + (++n) + "/a.pdf", url: "https://storage.exemplo/s" + n } };
    corpo = JSON.parse(init.body); return novo();
  });
  const anexos = [{ nome: "a.pdf", tipo: "application/pdf", rotulo: "RG", base64: btoa("ola") }, { nome: "b.jpg", tipo: "image/jpeg", base64: btoa("x") }];
  assert.equal((await (await w.f(...post("anexarVenda", { pageId: "p", token: "t", anexos }))).json()).de, "api");
  assert.deepEqual(corpo.anexos, [{ nome: "a.pdf", tipo: "application/pdf", rotulo: "RG", storage: "reserva-tmp/r1/a.pdf" },
    { nome: "b.jpg", tipo: "image/jpeg", storage: "reserva-tmp/r2/a.pdf" }]);
  assert.equal(new TextDecoder().decode(w.opcoes.subidos[0]), "ola");
  const w2 = mundo("mapas.moraisengenhariaeconstrucao.com", (u) => (u.endsWith("/upload") ? antigo() : novo()));
  assert.equal((await (await w2.f(...post("anexarProposta", { pageId: "p", idEnvio: "e", anexos }))).json()).de, "sr");
});

test("propostaArquivo: a API devolve os bytes e a tela recebe o mesmo JSON do SR", async () => {
  const w = mundo("mapas.moraisengenhariaeconstrucao.com", () => ({ bruto: new Uint8Array([104, 105]),
    cab: { "content-type": "application/pdf", "x-arquivo-nome": encodeURIComponent("RG João.pdf"), "x-arquivo-grupo": "DOC.%20PROP." } }));
  const j = await (await w.f(SR + "?acao=propostaArquivo&p=1&t=2&i=0")).json();
  assert.deepEqual(j, { ok: true, nome: "RG João.pdf", grupo: "DOC. PROP.", tipo: "application/pdf", base64: btoa("hi") });
  assert.deepEqual(w.pedidos, ["API GET /api/publico/reserva/arquivoBruto?acao=propostaArquivo&p=1&t=2&i=0"]);
});

test("teste marcado (localStorage reservaTeste=1): os pedidos levam x-reserva-teste", async () => {
  const w = mundo("mapas.moraisengenhariaeconstrucao.com", novo, { teste: true });
  await w.f(SR + "?acao=unidades");
  assert.equal(w.cabs[0]["x-reserva-teste"], "1");
  const w2 = mundo("mapas.moraisengenhariaeconstrucao.com", novo);
  await w2.f(SR + "?acao=unidades");
  assert.equal(w2.cabs[0]["x-reserva-teste"], undefined);
});

/* 22/12/2026 (dono): órgão emissor do RG como sigla/UF ("aqui num deveria ser PC GO?") */
test("rgCurto: órgão por extenso, sem acento ou sem a letra acentuada vira sigla/UF", () => {
  const ctx = { window: { fetch: async () => new Response("{}") }, location: { hostname: "x" }, document: { querySelector: () => null },
    sessionStorage: { getItem: () => null, setItem() {} }, localStorage: { getItem: () => null },
    URL, URLSearchParams, Response, Promise, JSON, Date, Number, String, Object, Array, Uint8Array, atob, btoa };
  vm.createContext(ctx); vm.runInContext(CODIGO, ctx);
  const r = ctx.window.ReservaApi.rgCurto;
  for (const [de, para] of [["1234567 POLCIA CIVIL DE GOIS - SIH", "1234567 PC/GO"], ["5724383 POLÍCIA CIVIL DE GOIÁS", "5724383 PC/GO"],
    ["1234567 SSP/GO", "1234567 SSP/GO"], ["1234567 SSP GO", "1234567 SSP/GO"], ["999 DETRAN-GO", "999 DETRAN/GO"],
    ["123 SECRETARIA DE SEGURANCA PUBLICA DO ESTADO DE SAO PAULO", "123 SSP/SP"], ["777 SECRETARIA DA SEGURANA PBLICA - MATO GROSSO DO SUL", "777 SSP/MS"],
    ["5724383", "5724383"], ["1 XYZ ORGAO", "1 XYZ ORGAO"]]) assert.equal(r(de), para, de);
});

test("lerDocumento: a resposta (API nova ou Apps Script) chega com o órgão já curto; as outras ações não mudam", async () => {
  const lida = { ok: true, lido: true, campos: { nome: "FULANA DE TESTE", rg: "1234567 POLCIA CIVIL DE GOIS - SIH" } };
  const w = mundo("mapas.moraisengenhariaeconstrucao.com", () => ({ status: 200, corpo: lida }));
  const j = await (await w.f(...post("lerDocumento", { tipo: "RG" }))).json();
  assert.equal(j.campos.rg, "1234567 PC/GO");
  assert.equal(j.campos.nome, "FULANA DE TESTE");
});

test("dentro do portal o pedido leva o login da Cloudflare; no endereço público, nenhum cookie", async () => {
  for (const [host, esperado] of [["portal.moraisengenhariaeconstrucao.com", "same-origin"], ["mapas.moraisengenhariaeconstrucao.com", "omit"]]) {
    const w = mundo(host, (u) => u.endsWith("/upload") ? { status: 200, corpo: { ok: true, url: "https://storage.exemplo/x", ref: "r" } } : novo());
    await w.f(SR + "?acao=unidades");
    await w.f(...post("anexarProposta", { pageId: "p", anexos: [{ nome: "a.pdf", tipo: "application/pdf", base64: "QUJD" }] }));
    assert.deepEqual(w.opcoes.credenciais, [esperado, esperado, esperado], host);
  }
});
