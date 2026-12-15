/* 15/12/2026 (Morais): o mesmo arquivo não entra duas vezes na proposta nem na venda.
   Exceção: o comprovante de endereço pode ser o mesmo arquivo para pessoas diferentes (comprador, cônjuge,
   fiador), mas um por pessoa. "Mesmo arquivo" = mesmo conteúdo (sha256), não importa o nome.
   Uso: ArquivoRepetido.preparar(lista) assim que o arquivo é escolhido (calcula em segundo plano);
        ArquivoRepetido.agora(lista) na conferência síncrona do passo -> { pronto, problemas };
        ArquivoRepetido.conferir(lista) -> Promise<problemas> no envio.
   lista = [{ rotulo, arquivo: File }]; problemas = [{ nome, rotulos: [...] }]. */
(function (raiz) {
  var FEITO = typeof WeakMap !== 'undefined' ? new WeakMap() : null;   // File -> sha256 (hex) | ''
  var ANDANDO = typeof WeakMap !== 'undefined' ? new WeakMap() : null; // File -> Promise

  function semAcento(s) {
    return String(s || '').normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase();
  }
  function ehComprovanteEndereco(rotulo) { return /comprovante de endereco/.test(semAcento(rotulo)); }

  function hex(buf) {
    var b = new Uint8Array(buf), s = '';
    for (var i = 0; i < b.length; i++) s += (b[i] < 16 ? '0' : '') + b[i].toString(16);
    return s;
  }
  function bytesDe(f) {
    if (f && typeof f.arrayBuffer === 'function') return f.arrayBuffer();
    return new Promise(function (ok, falha) {
      var r = new FileReader();
      r.onload = function () { ok(r.result); };
      r.onerror = function () { falha(r.error); };
      r.readAsArrayBuffer(f);
    });
  }
  function sha(f) {
    if (!FEITO) return Promise.resolve('');
    if (FEITO.has(f)) return Promise.resolve(FEITO.get(f));
    if (ANDANDO.has(f)) return ANDANDO.get(f);
    var sub = raiz.crypto && raiz.crypto.subtle;
    var p = !sub ? Promise.resolve('') : bytesDe(f)
      .then(function (b) { return sub.digest('SHA-256', b); })
      .then(hex)
      .catch(function () { return ''; });           // sem leitura: não bloqueia o envio
    p = p.then(function (h) { FEITO.set(f, h); ANDANDO.delete(f); return h; });
    ANDANDO.set(f, p);
    return p;
  }

  // grupos com o mesmo conteúdo que não podem ficar juntos
  function problemas(lista, hashDe) {
    var grupos = {}, ordem = [];
    lista.forEach(function (x) {
      var h = hashDe(x.arquivo);
      if (!h) return;
      if (!grupos[h]) { grupos[h] = []; ordem.push(h); }
      grupos[h].push(x);
    });
    var out = [];
    ordem.forEach(function (h) {
      var g = grupos[h];
      if (g.length < 2) return;
      var rotulos = g.map(function (x) { return String(x.rotulo || ''); });
      var unicos = rotulos.filter(function (r, i) { return rotulos.indexOf(r) === i; });
      var soComprovante = rotulos.every(ehComprovanteEndereco);
      if (soComprovante && unicos.length === rotulos.length) return;   // um comprovante por pessoa: pode
      out.push({ nome: (g[0].arquivo && g[0].arquivo.name) || 'arquivo', rotulos: rotulos });
    });
    return out;
  }

  function preparar(lista) { (lista || []).forEach(function (x) { if (x && x.arquivo) sha(x.arquivo); }); }

  function agora(lista) {
    lista = lista || [];
    var pronto = !FEITO || lista.every(function (x) { return FEITO.has(x.arquivo); });
    if (!pronto) { preparar(lista); return { pronto: false, problemas: [] }; }
    return { pronto: true, problemas: problemas(lista, function (f) { return FEITO ? FEITO.get(f) : ''; }) };
  }

  function conferir(lista) {
    lista = lista || [];
    return Promise.all(lista.map(function (x) { return sha(x.arquivo); }))
      .then(function () { return agora(lista).problemas; });
  }

  function esc(s) {
    return String(s).replace(/[&<>"']/g, function (c) { return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]; });
  }
  // texto para a tela (HTML escapado)
  function mensagem(ps) {
    if (!ps || !ps.length) return '';
    return 'O mesmo arquivo foi colocado mais de uma vez: ' + ps.map(function (p) {
      var r = p.rotulos.filter(function (x, i) { return p.rotulos.indexOf(x) === i; });
      return '<b>' + esc(p.nome) + '</b> (' + r.map(esc).join(' e ') + (r.length < p.rotulos.length ? ', repetido no mesmo lugar' : '') + ')';
    }).join('; ') + '. Deixe cada documento em um lugar só. Só o comprovante de endereço pode ser o mesmo para pessoas diferentes.';
  }

  raiz.ArquivoRepetido = { preparar: preparar, agora: agora, conferir: conferir, mensagem: mensagem,
                           ehComprovanteEndereco: ehComprovanteEndereco, _problemas: problemas };
})(typeof window !== 'undefined' ? window : globalThis);
