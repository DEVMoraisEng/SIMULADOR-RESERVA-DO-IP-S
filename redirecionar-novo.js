/* redirecionar-novo.js — Morais Engenharia  (IGUAL em todos os repositórios; sem dependências)
 * ---------------------------------------------------------------------------
 * VIRADA DO ENDEREÇO (critério P3 da maratona 11/12/2026): quem abrir o endereço
 * antigo (GitHub Pages, *.github.io) vai para o endereço novo com o MESMO
 * caminho, query e hash — mas SÓ depois que a fila deste aparelho estiver vazia.
 *
 * POR QUE A FILA PRIMEIRO: origens diferentes não dividem localStorage nem
 * IndexedDB. O que estiver esperando envio no endereço antigo NÃO aparece no
 * novo; se a pessoa fosse levada antes, a gravação ficaria presa para sempre
 * no antigo. Com fila cheia: aviso "envie as pendências antes", a tela antiga
 * continua funcionando (é ela que envia) e nada é redirecionado.
 *
 * ORIGEM COMPARTILHADA: o portal e todas as RAS/OBRAS-GERAL ficam no MESMO
 * host antigo, então este arquivo confere as filas de TODOS os sites dele
 * (inclusive as de outro repositório), em qualquer tela onde estiver.
 *
 * CHAVE LIGA/DESLIGA: arquivo `virada.json` na RAIZ do repositório (ao lado
 * deste arquivo): {"ligado": true}. Faltou o arquivo, JSON inválido, erro de
 * rede ou "ligado" diferente de true => DESLIGADO (nada acontece).
 * Não fica em nuvem/: o pages.yml do portal apaga a pasta nuvem antes de
 * publicar no GitHub Pages, e o arquivo nunca chegaria ao endereço antigo.
 * Ligar = um commit que põe "ligado": true; reverter = reverter esse commit.
 *
 * O QUE NÃO FAZ: nada no host novo nem em qualquer host que não termine em
 * ".github.io" (teste local, mapas., novo); nada dentro de iframe; nada sem
 * internet (o novo não abriria); nada em link público marcado na tag
 * (data-publico-se="link": a página com ?link= abre sem login e o novo exige).
 * Nunca apaga fila nem dado do aparelho.
 *
 * SERVICE WORKER: logo antes de redirecionar (fila já vazia), desregistra o
 * service worker DESTE site no host antigo. Ele não é necessário para o
 * redirecionamento (as telas são "rede primeiro"), mas, deixado lá, seguiria
 * entregando cópias antigas do site antigo sem internet e mantendo um site que
 * não deve mais ser usado. Não há fila dependendo dele (acabamos de conferir).
 * Se a virada for revertida, a tela registra o service worker de novo no
 * primeiro carregamento (app.js / index.html da RAS) — a reversão se refaz sozinha.
 * ------------------------------------------------------------------------- */
(function(){
  "use strict";
  var DESTINO_PADRAO = "https://portal.moraisengenhariaeconstrucao.com";
  var SCRIPT = document.currentScript;
  var BASE = SCRIPT && SCRIPT.src ? new URL("./", SCRIPT.src).href : new URL("./", location.href).href;

  function hostAntigo(){ return /\.github\.io$/i.test(location.hostname || ""); }

  /* ---------------- filas conhecidas (localStorage, origem inteira) ---------------- */
  function lerJSON(k){ try{ return JSON.parse(localStorage.getItem(k) || "null"); }catch(e){ return null; } }
  function qtd(x){ return Array.isArray(x) ? x.length : (x && typeof x === "object" ? Object.keys(x).length : 0); }
  var FILAS_LS = [
    // chave, rótulo, onde enviar, contador
    ["morais_fila",       "Portal: gravações na fila",          "/PORTAL-MORAIS/index.html", qtd],
    ["atv_pend_v1",       "Atividades: mensagens não enviadas", "/PORTAL-MORAIS/atividades.html",
       function(o){ return o && typeof o === "object" ? Object.keys(o).filter(function(k){ return o[k] && !o[k]._ok; }).length : 0; }],
    ["atv_edit_pend_v1",  "Atividades: alterações não confirmadas", "/PORTAL-MORAIS/atividades.html", qtd],
    ["mural_pend_v1",     "Mural do início: marcações não confirmadas", "/PORTAL-MORAIS/index.html",
       function(o){ var n = 0, agora = Date.now(); if(o && typeof o === "object") for(var k in o){ var p = o[k];
         if(p && !p.ok && agora - (Number(p.t) || 0) <= 10 * 60 * 1000) n++; } return n; }],   // a própria tela descarta depois de 10 min
    ["eb_fila_v1",        "Conteúdo (Notion): reorganização na fila", "",
       function(o){ var n = 0; if(o && typeof o === "object") for(var k in o) n += qtd(o[k]); return n; }],
    ["eb_env_v1",         "Conteúdo (Notion): anexos enviando", "",
       function(o){ var n = 0; if(o && typeof o === "object") for(var k in o) n += qtd(o[k]); return n; }],
    ["og_fila_v1",        "Obras Geral: gravações na fila",     "/OBRAS-GERAL/", qtd]
  ];
  function pendenciasLS(){
    try{ return pendenciasLS_(); }
    catch(e){ return [{ chave: "localStorage", rotulo: "Não deu para conferir o que está guardado neste aparelho", link: "", n: 1 }]; }
  }
  function pendenciasLS_(){
    var out = [];
    FILAS_LS.forEach(function(f){ var n = f[3](lerJSON(f[0])); if(n > 0) out.push({ chave: f[0], rotulo: f[1], link: f[2], n: n }); });
    // RAS (ras-offline.js): uma fila por site, "ras_ops::/RAS-XXX/"; pendente = ainda não enviado
    for(var i = 0; i < localStorage.length; i++){
      var k = localStorage.key(i);
      if(!k || k.indexOf("ras_ops::") !== 0) continue;
      var a = lerJSON(k), n = Array.isArray(a) ? a.filter(function(o){ return o && !o.enviado; }).length : 0;
      if(n > 0){ var pasta = k.slice(9); out.push({ chave: k, rotulo: "RAS " + pasta.replace(/\//g, "") + ": alterações não enviadas", link: pasta, n: n }); }
    }
    return out;
  }

  /* ---------------- vistorias (IndexedDB "morais_vistorias", da OBRAS-GERAL) ----------------
     Abrir um banco que não existe o CRIARIA vazio (versão 1, sem tabelas) e a vistoria.js
     nunca mais criaria as tabelas dela. Por isso: indexedDB.databases() quando existe e, de
     qualquer jeito, onupgradeneeded aborta (= o banco não existia => nada pendente).
     Erro que não seja esse, ou demora: "não deu para conferir" conta como pendência. */
  function contarVistorias(){
    return new Promise(function(ok){
      if(!window.indexedDB){ ok(0); return; }
      var fim = false, pronto = function(v){ if(!fim){ fim = true; ok(v); } };
      setTimeout(function(){ pronto(-1); }, 4000);
      var abrir = function(){
        var r, novo = false;
        try{ r = indexedDB.open("morais_vistorias"); }catch(e){ pronto(-1); return; }
        r.onupgradeneeded = function(){ novo = true; try{ r.transaction.abort(); }catch(e){} };
        r.onerror = function(){ pronto(novo ? 0 : -1); };
        r.onblocked = function(){ pronto(-1); };
        r.onsuccess = function(){
          var db = r.result, n = 0;
          try{
            var lojas = ["envios", "vist"].filter(function(s){ return db.objectStoreNames.contains(s); });
            if(!lojas.length){ db.close(); pronto(0); return; }
            var t = db.transaction(lojas, "readonly");
            lojas.forEach(function(s){
              var q = t.objectStore(s).getAll();
              q.onsuccess = function(){ (q.result || []).forEach(function(v){
                if(s === "envios" || (v && (v.status === "rascunho" || v.editando))) n++; }); };
            });
            t.oncomplete = function(){ db.close(); pronto(n); };
            t.onerror = t.onabort = function(){ db.close(); pronto(-1); };
          }catch(e){ try{ db.close(); }catch(e2){} pronto(-1); }
        };
      };
      if(indexedDB.databases){
        indexedDB.databases().then(function(l){
          if(!(l || []).some(function(d){ return d && d.name === "morais_vistorias"; })) pronto(0); else abrir();
        }, abrir);
      } else abrir();
    });
  }

  function pendencias(){
    var lista = pendenciasLS();
    return contarVistorias().then(function(n){
      if(n > 0) lista.push({ chave: "morais_vistorias", rotulo: "Vistorias guardadas neste aparelho (rascunho ou PDF esperando envio)", link: "/OBRAS-GERAL/", n: n });
      if(n < 0) lista.push({ chave: "morais_vistorias", rotulo: "Vistorias: não deu para conferir agora", link: "/OBRAS-GERAL/", n: 1 });
      return lista;
    });
  }

  /* ---------------- chave ---------------- */
  function lerChave(){
    return fetch(new URL("virada.json", BASE).href, { cache: "no-store", credentials: "same-origin" })
      .then(function(r){ return r.ok ? r.json() : null; })
      .then(function(c){
        if(!c || c.ligado !== true) return null;
        var d = typeof c.destino === "string" && /^https:\/\/[a-z0-9.-]+$/i.test(c.destino) ? c.destino : DESTINO_PADRAO;
        return { destino: d.replace(/\/+$/, "") };
      })
      .catch(function(){ return null; });
  }

  function urlNova(destino){ return destino + location.pathname + location.search + location.hash; }

  function irPara(destino){
    var alvo = urlNova(destino);
    var sw = navigator.serviceWorker;
    var tirarSW = sw && sw.getRegistration
      ? sw.getRegistration(BASE).then(function(reg){ return reg && new URL(reg.scope).href === BASE ? reg.unregister() : null; }).catch(function(){})
      : Promise.resolve();
    var limite = new Promise(function(ok){ setTimeout(ok, 1500); });
    return Promise.race([tirarSW, limite]).then(function(){ location.replace(alvo); });
  }

  /* ---------------- aviso ---------------- */
  var AVISO_ID = "virada-aviso";
  function esc(s){ return String(s).replace(/[&<>"']/g, function(c){ return { "&":"&amp;", "<":"&lt;", ">":"&gt;", '"':"&quot;", "'":"&#39;" }[c]; }); }
  /* Largura presa à TELA (visual viewport), não à página: se a tela de baixo estica no celular
     (tabela larga, cabeçalho), o position:fixed acompanharia a largura esticada e o aviso sairia
     da tela. Aqui ele fica com a largura visível (até 640 px), centrado no que a pessoa vê. */
  function encaixar(e){
    try{
      var vv = window.visualViewport, w = vv ? vv.width : (document.documentElement.clientWidth || window.innerWidth);
      var x = vv ? vv.offsetLeft : 0, y = vv ? vv.offsetTop : 0, h = vv ? vv.height : window.innerHeight;
      var larg = Math.max(0, Math.min(640, w - 16));
      e.style.left = Math.round(x + (w - larg) / 2) + "px"; e.style.right = "auto";
      e.style.width = Math.round(larg) + "px"; e.style.maxWidth = Math.round(larg) + "px";
      e.style.top = Math.round(y + 8) + "px"; e.style.maxHeight = Math.round(h * 0.8) + "px";
    }catch(err){}
  }
  function aviso(lista, destino){
    var e = document.getElementById(AVISO_ID);
    if(!e){
      e = document.createElement("div"); e.id = AVISO_ID; e.setAttribute("role", "alert");
      e.style.cssText = "position:fixed;left:8px;right:8px;top:8px;z-index:2147483000;max-width:640px;margin:0 auto;box-sizing:border-box;" +
        "max-height:80vh;overflow:auto;background:#FFF4D6;color:#3B2A00;border:2px solid #C98A00;border-radius:10px;padding:12px 14px;" +
        "font:16px/1.4 system-ui,-apple-system,Segoe UI,Roboto,sans-serif;box-shadow:0 6px 24px rgba(0,0,0,.25)";
      (document.body || document.documentElement).appendChild(e);
      encaixar(e);
      if(window.visualViewport){ visualViewport.addEventListener("resize", function(){ encaixar(e); }); visualViewport.addEventListener("scroll", function(){ encaixar(e); }); }
      else window.addEventListener("resize", function(){ encaixar(e); });
    }
    var bt = "display:inline-block;min-height:44px;padding:10px 14px;margin:8px 8px 0 0;border-radius:8px;font:inherit;font-weight:700;cursor:pointer;text-decoration:none;box-sizing:border-box;";
    if(lista.length){
      e.setAttribute("data-estado", "pendente");
      e.innerHTML = "<b>O portal mudou de endereço — envie as pendências antes.</b>" +
        "<div style='margin-top:4px'>Este aparelho ainda tem trabalho guardado aqui que não foi enviado. " +
        "O endereço novo não enxerga o que está guardado neste. Continue usando esta tela até enviar:</div>" +
        "<ul style='margin:6px 0 0;padding-left:20px'>" + lista.map(function(p){
          return "<li data-chave='" + esc(p.chave) + "'>" + esc(p.rotulo) + " (" + p.n + ")" +
            (p.link ? " — <a href='" + esc(p.link) + "' style='color:#7A4A00;font-weight:700'>abrir</a>" : "") + "</li>"; }).join("") + "</ul>" +
        "<button type='button' data-acao='conferir' style='" + bt + "background:#C98A00;color:#fff;border:0'>Conferir de novo</button>" +
        "<button type='button' data-acao='fechar' style='" + bt + "background:#fff;color:#3B2A00;border:1px solid #C98A00'>Fechar aviso</button>" +
        "<div style='font-size:13px;margin-top:6px'>Endereço novo: <a data-acao='mesmo-assim' href='" + esc(urlNova(destino)) + "' style='color:#7A4A00'>" +
        esc(destino.replace(/^https:\/\//, "")) + "</a> (o que está acima continua guardado só neste endereço).</div>";
    } else {
      e.setAttribute("data-estado", "vazio");
      e.innerHTML = "<b>Tudo enviado ✓</b><div>O portal agora fica em " + esc(destino.replace(/^https:\/\//, "")) + ".</div>" +
        "<button type='button' data-acao='ir' style='" + bt + "background:#2F6B3B;color:#fff;border:0'>Ir para o endereço novo</button>";
    }
    e.onclick = function(ev){
      var a = ev.target && ev.target.getAttribute && ev.target.getAttribute("data-acao");
      if(a === "fechar"){ e.remove(); parar(); }
      else if(a === "conferir") conferir(destino);
      else if(a === "ir") irPara(destino);
    };
  }

  /* Com o aviso aberto, confere de novo a cada 15 s e quando outra aba mexe na fila.
     Esvaziou: troca o aviso por "Tudo enviado ✓" e um botão — NÃO redireciona sozinho
     no meio do uso (a pessoa pode estar digitando algo que ainda nem entrou na fila). */
  var _timer = null;
  function parar(){ if(_timer){ clearInterval(_timer); _timer = null; } window.removeEventListener("storage", _aoMudar); }
  var _destino = null;
  function _aoMudar(){ if(_destino) conferir(_destino); }
  function conferir(destino){
    return pendencias().then(function(l){ if(document.getElementById(AVISO_ID)) aviso(l, destino); return l; });
  }

  function iniciar(){
    if(!hostAntigo()) return Promise.resolve("host");
    try{ if(window.top !== window.self) return Promise.resolve("iframe"); }catch(e){ return Promise.resolve("iframe"); }
    var pub = SCRIPT && SCRIPT.getAttribute("data-publico-se");
    if(pub && new URLSearchParams(location.search).has(pub)) return Promise.resolve("publico");
    return lerChave().then(function(cfg){
      if(!cfg) return "desligado";
      if(navigator.onLine === false) return "sem-rede";
      return pendencias().then(function(l){
        if(!l.length){ irPara(cfg.destino); return "redirecionou"; }
        _destino = cfg.destino;
        var mostrar = function(){ aviso(l, cfg.destino); };
        if(document.body) mostrar(); else document.addEventListener("DOMContentLoaded", mostrar);
        _timer = setInterval(function(){ conferir(cfg.destino); }, 15000);
        window.addEventListener("storage", _aoMudar);
        return "aviso";
      });
    });
  }

  window.MoraisVirada = { pendencias: pendencias, urlNova: urlNova, resultado: iniciar() };
})();
