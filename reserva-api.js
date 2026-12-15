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
 *
 * 15/12/2026 (thread "Passar o simulador dos corretores para o portal"): a API passa a
 * rodar o MESMO código do SR (Worker + AWS) para TODAS as ações das telas, inclusive os
 * links de completar proposta/venda e de ver a proposta. A query e o corpo vão iguais.
 *   - ANEXOS: cada arquivo em base64 sobe antes direto ao Storage (upload) e o pedido leva
 *     {storage: ref} no lugar do base64. Se o upload estiver desligado, vai tudo ao SR.
 *   - propostaArquivo: a API devolve os bytes do documento e aqui vira o mesmo JSON
 *     {ok, nome, grupo, tipo, base64} que o SR devolve.
 *   - TESTE: com localStorage "reservaTeste" = "1", os pedidos levam x-reserva-teste: 1
 *     (chave em 'teste' no banco: só quem marcou usa o caminho novo).
 * ------------------------------------------------------------------------- */
(function(){
  "use strict";
  if (window.ReservaApi) return;
  var SR = /^https:\/\/script\.google\.com\/macros\/s\/[^/]+\/exec/;
  var BASE = "/api/publico/reserva/";
  var GETS = { unidades: 1, servico: 1, status: 1, propostaPorEnvio: 1, propostaVer: 1, propostaArquivo: 1,
              propostaCompletar: 1, vendaCompletar: 1 };
  var POSTS = { criar: 1, criarProposta: 1, anexarProposta: 1, finalizarProposta: 1, lerDocumento: 1,
               completarProposta: 1, completarVenda: 1, anexarVenda: 1 };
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
      // a query vai inteira, como ao SR (p, t, i, id, diag, planta...)
      if (acao === "propostaArquivo") return { acao: acao, metodo: "GET", url: BASE + "arquivoBruto?" + q.toString(), bruto: true };
      return { acao: acao, metodo: "GET", url: BASE + acao + "?" + q.toString() };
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

  function emTeste(){ try{ return localStorage.getItem("reservaTeste") === "1"; }catch(e){ return false; } }
  function cabecalhos(extra){
    var h = Object.assign({}, extra || {});
    if (emTeste()) h["x-reserva-teste"] = "1";
    return h;
  }

  /* ---------- anexos pelo Storage ---------- */
  var LERDOC_DIRETO = 3500000;   // lerDocumento: imagem maior que isso (base64) também vai pelo Storage
  function listasDeAnexos(corpo){
    var l = [];
    if (corpo && Array.isArray(corpo.anexos)) l.push(corpo.anexos);
    if (corpo && corpo.dados && Array.isArray(corpo.dados.anexos)) l.push(corpo.dados.anexos);
    if (corpo && corpo.acao === "lerDocumento" && corpo.arquivo && String(corpo.arquivo.base64 || "").length > LERDOC_DIRETO)
      l.push([corpo.arquivo]);
    return l;
  }
  function bytesDe(b64){
    var bin = atob(String(b64 || "").replace(/^data:[^,]*,/, "")), n = bin.length, u = new Uint8Array(n);
    for (var i = 0; i < n; i++) u[i] = bin.charCodeAt(i);
    return u;
  }
  // devolve o corpo com {storage: ref} no lugar de cada base64; null = upload desligado (vai tudo ao SR)
  function subirAnexos(corpo){
    var itens = [];
    listasDeAnexos(corpo).forEach(function(l){ l.forEach(function(a){ if (a && typeof a.base64 === "string" && a.base64) itens.push(a); }); });
    if (!itens.length) return Promise.resolve(corpo);
    var copia = JSON.parse(JSON.stringify(corpo)), alvo = [];
    listasDeAnexos(copia).forEach(function(l){ l.forEach(function(a){ if (a && typeof a.base64 === "string" && a.base64) alvo.push(a); }); });
    var i = 0;
    function proximo(){
      if (i >= alvo.length) return Promise.resolve(copia);
      var a = alvo[i++], bytes = bytesDe(a.base64), tipo = a.tipo || "application/octet-stream";
      return fetchOriginal(BASE + "upload", { method: "POST", credentials: "omit",
        headers: cabecalhos({ "content-type": "text/plain;charset=utf-8" }),
        body: JSON.stringify({ acao: corpo.acao, nome: a.nome || "arquivo", tipo: tipo, tamanho: bytes.length }) })
        .then(function(r){
          if (r.status === 409 || r.status === 404) return null;
          return r.json().then(function(j){
            if (!j || !j.ok || !j.url) throw new Error((j && (j.mensagem || j.erro)) || "upload");
            return fetchOriginal(j.url, { method: "PUT", headers: { "content-type": tipo, "x-upsert": "false" }, body: bytes })
              .then(function(p){ if (!p.ok) throw new Error("Falha ao enviar " + (a.nome || "arquivo")); delete a.base64; a.storage = j.ref; return proximo(); });
          });
        });
    }
    return proximo();
  }

  /* ---------- propostaArquivo: bytes -> o JSON do SR ---------- */
  function paraJsonDoSr(r){
    var tipoR = r.headers.get("content-type") || "";
    if (/application\/json/.test(tipoR)) return r;
    return r.arrayBuffer().then(function(buf){
      var u = new Uint8Array(buf), s = "";
      for (var i = 0; i < u.length; i += 0x8000) s += String.fromCharCode.apply(null, u.subarray(i, i + 0x8000));
      var dec = function(h){ try{ return decodeURIComponent(r.headers.get(h) || ""); }catch(e){ return ""; } };
      return new Response(JSON.stringify({ ok: true, nome: dec("x-arquivo-nome"), grupo: dec("x-arquivo-grupo"),
        tipo: tipoR.split(";")[0] || "application/octet-stream", base64: btoa(s) }),
        { status: 200, headers: { "content-type": "application/json" } });
    });
  }

  function pedirNovo(p){
    var corpo = p.corpo;
    var antes = (p.metodo === "POST" && COM_TURNSTILE[p.acao]) ? tokenTurnstile() : Promise.resolve("");
    return antes.then(function(t){
      if (t) corpo = Object.assign({}, corpo, { turnstile: t });
      if (p.metodo === "GET")
        return fetchOriginal(p.url, { method: "GET", credentials: "omit", headers: cabecalhos() })
          .then(function(r){ return (p.bruto && r.status === 200) ? paraJsonDoSr(r) : r; });
      return subirAnexos(corpo).then(function(c){
        if (c === null) return new Response(JSON.stringify({ ok: false, usarAntigo: true, motivo: "UPLOAD_DESLIGADO" }), { status: 409 });
        return fetchOriginal(p.url, { method: "POST", credentials: "omit", headers: cabecalhos({ "content-type": "text/plain;charset=utf-8" }),
          body: JSON.stringify(c) });
      });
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
