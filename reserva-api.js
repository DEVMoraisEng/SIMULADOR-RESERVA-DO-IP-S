/* reserva-api.js — Morais Engenharia (Reserva dos Ipês), 11/12/2026
 * ---------------------------------------------------------------------------
 * Troca das telas do simulador para a API nova SEM mexer no código de cada tela:
 * este arquivo embrulha o fetch da página. Um pedido ao Apps Script (SR) de uma
 * ação já portada vai antes para /api/publico/reserva/<ação> (Worker portal-api,
 * banco Supabase). Se a API responder USAR_ANTIGO (chave da ação em 'antigo',
 * banco sem a migration, caso que o novo não reproduz) ou 404, o MESMO pedido
 * segue para o Apps Script, como hoje. A volta é automática e acontece ANTES de
 * qualquer gravação no novo (o Worker garante isso).
 *
 * ONDE LIGA: só no endereço novo (*.moraisengenhariaeconstrucao.com, ex.: mapas.).
 * No GitHub Pages, em teste local ou em qualquer outro host, nada muda.
 * A CHAVE é do banco (portal_api.reserva_chave), ligada pelo comando único de
 * virada. Com tudo em 'antigo' cada pedido custa uma ida rápida a mais à API;
 * a tela lembra a resposta por 5 minutos (sessionStorage) e vai direto ao SR.
 *
 * SEGURANÇA DE DUPLICIDADE: erro de rede na API NÃO cai no Apps Script num POST
 * (o novo pode ter gravado); a tela vê o erro como hoje e usa a recuperação
 * dela (propostaPorEnvio). Leituras (GET) caem no Apps Script também em erro de rede.
 *
 * TURNSTILE: se a página tiver <meta name="reserva-turnstile" content="SITEKEY">,
 * criar, criarProposta e lerDocumento levam o token. Sem a meta, nada é carregado.
 * ------------------------------------------------------------------------- */
(function(){
  "use strict";
  if (window.ReservaApi) return;
  var SR = /^https:\/\/script\.google\.com\/macros\/s\/[^/]+\/exec/;
  var BASE = "/api/publico/reserva/";
  var GETS = { unidades: 1, servico: 1, status: 1, propostaPorEnvio: 1 };
  var POSTS = { criar: 1, criarProposta: 1, anexarProposta: 1, finalizarProposta: 1, lerDocumento: 1 };
  var COM_TURNSTILE = { criar: 1, criarProposta: 1, lerDocumento: 1 };
  var MEMORIA_MS = 5 * 60 * 1000;
  var fetchOriginal = window.fetch.bind(window);

  function hostNovo(){ return /(^|\.)moraisengenhariaeconstrucao\.com$/i.test(location.hostname || ""); }

  /* ---------- memória "esta ação está no antigo" ---------- */
  function lembrarAntigo(acao){ try{ sessionStorage.setItem("reservaApi:" + acao, String(Date.now())); }catch(e){} }
  function sabidamenteAntigo(acao){
    try{ var t = Number(sessionStorage.getItem("reservaApi:" + acao)) || 0; return Date.now() - t < MEMORIA_MS; }
    catch(e){ return false; }
  }

  /* ---------- Turnstile (só com a meta) ---------- */
  var _ts = null;
  function sitekey(){ var m = document.querySelector('meta[name="reserva-turnstile"]'); return m ? m.getAttribute("content") : ""; }
  function carregarTurnstile(){
    if (_ts) return _ts;
    _ts = new Promise(function(ok, falha){
      if (window.turnstile) return ok(window.turnstile);
      var s = document.createElement("script");
      s.src = "https://challenges.cloudflare.com/turnstile/v0/api.js?render=explicit";
      s.async = true; s.onload = function(){ ok(window.turnstile); }; s.onerror = falha;
      document.head.appendChild(s);
    });
    return _ts;
  }
  function tokenTurnstile(){
    var k = sitekey();
    if (!k) return Promise.resolve("");
    return carregarTurnstile().then(function(ts){
      return new Promise(function(ok){
        var feito = false;
        var caixa = document.createElement("div");
        caixa.style.cssText = "position:fixed;bottom:8px;right:8px;z-index:99999;max-width:calc(100vw - 16px)";
        document.body.appendChild(caixa);
        var fim = function(t){ if (feito) return; feito = true; try{ ts.remove(id); }catch(e){} caixa.remove(); ok(t || ""); };
        setTimeout(function(){ fim(""); }, 20000);   // nunca prende a tela: sem token em 20 s, segue sem ele
        var id = ts.render(caixa, { sitekey: k, appearance: "interaction-only", callback: fim,
                                    "error-callback": function(){ fim(""); }, "expired-callback": function(){ fim(""); } });
      });
    }).catch(function(){ return ""; });
  }

  /* ---------- o que é pedido ao SR ---------- */
  function lerPedido(entrada, init){
    var url = typeof entrada === "string" ? entrada : (entrada && entrada.url) || "";
    if (!SR.test(url)) return null;
    var metodo = String((init && init.method) || (entrada && entrada.method) || "GET").toUpperCase();
    if (metodo === "GET") {
      var q = new URL(url).searchParams, acao = q.get("acao") || "";
      if (!GETS[acao]) return null;
      var p = new URLSearchParams();
      if (acao === "status") p.set("id", q.get("id") || "");
      if (acao === "propostaPorEnvio") p.set("idEnvio", q.get("idEnvio") || q.get("id") || "");
      return { acao: acao, metodo: "GET", url: BASE + acao + (p.toString() ? "?" + p : "") };
    }
    if (metodo === "POST" && init && typeof init.body === "string") {
      var corpo;
      try{ corpo = JSON.parse(init.body); }catch(e){ return null; }
      if (!corpo || !POSTS[corpo.acao]) return null;
      return { acao: corpo.acao, metodo: "POST", url: BASE + corpo.acao, corpo: corpo };
    }
    return null;
  }

  function ehUsarAntigo(r){
    if (r.status === 404) return Promise.resolve({ antigo: true, lembrar: false });
    if (r.status !== 409) return Promise.resolve(null);
    return r.clone().json().then(function(j){
      if (!j || j.usarAntigo !== true) return null;
      return { antigo: true, lembrar: j.motivo === "CHAVE_ANTIGO" || j.motivo === "CHAVE_INDISPONIVEL" };
    }).catch(function(){ return null; });
  }

  function pedirNovo(p){
    var corpo = p.corpo;
    var antes = (p.metodo === "POST" && COM_TURNSTILE[p.acao]) ? tokenTurnstile() : Promise.resolve("");
    return antes.then(function(t){
      if (t) corpo = Object.assign({}, corpo, { turnstile: t });
      return fetchOriginal(p.url, p.metodo === "GET" ? { method: "GET", credentials: "omit" }
        : { method: "POST", credentials: "omit", headers: { "content-type": "text/plain;charset=utf-8" }, body: JSON.stringify(corpo) });
    });
  }

  function fetchReserva(entrada, init){
    var p = hostNovo() ? lerPedido(entrada, init) : null;
    if (!p || sabidamenteAntigo(p.acao)) return fetchOriginal(entrada, init);
    return pedirNovo(p).then(function(r){
      return ehUsarAntigo(r).then(function(u){
        if (!u) return r;
        if (u.lembrar) lembrarAntigo(p.acao);
        return fetchOriginal(entrada, init);
      });
    }, function(erro){
      if (p.metodo === "GET") return fetchOriginal(entrada, init);
      throw erro;                                   // POST: o novo pode ter gravado; não repete no antigo
    });
  }

  window.fetch = fetchReserva;
  window.ReservaApi = { lerPedido: lerPedido, hostNovo: hostNovo, fetchOriginal: fetchOriginal };
})();
