/* 01/11/2026 (testes e2e, tarefa 12) — regras puras das telas do simulador.
   Sem DOM e sem rede: as páginas chamam estas funções e os testes
   (testes/regras-tela.test.mjs) carregam este arquivo por node vm.
   Usado por: proposta.html, completar-venda.html, completar.html. */
var RegrasTela = (function(){
  function vazio(v){ return v == null || String(v).trim() === ''; }

  /* CEP preenche o campo VAZIO e também o campo que um CEP anterior preencheu e a pessoa
     não mexeu (corrigir o CEP corrige o endereço). O que a pessoa digitou nunca é trocado.
     atual e novo: {campo: valor}; auto (opcional): {campo: valor que o CEP anterior pôs}.
     Devolve o resultado; campo do CEP anterior que o CEP novo não traz volta vazio (''). */
  function preencherCep(atual, novo, auto){
    atual = atual || {}; novo = novo || {}; auto = auto || {};
    var out = {}, chaves = {};
    Object.keys(atual).forEach(function(k){ chaves[k] = 1; });
    Object.keys(novo).forEach(function(k){ chaves[k] = 1; });
    Object.keys(chaves).forEach(function(k){
      var doCep = !vazio(atual[k]) && !vazio(auto[k]) && String(atual[k]) === String(auto[k]);
      if(!vazio(atual[k]) && !doCep) out[k] = atual[k];
      else if(!vazio(novo[k])) out[k] = novo[k];
      else if(doCep) out[k] = '';
    });
    return out;
  }

  /* depois de um envio do link da venda: o que ainda falta (servidor + tela, sem repetir) e se
     a página pode travar ("Enviado ✓") — só quando nada falta e nenhum arquivo falhou.
     Chave de repetição = PESSOA + campo. A tela escreve "Grupo: rótulo" (ex.: "Fiador 1: Nome");
     o servidor escreve o rótulo sozinho (ex.: "Nome do fiador 1"). Os dois só viram o mesmo item
     quando o rótulo já nomeia a pessoa do grupo ("Proponente: RG do proponente" = "RG do proponente").
     Rótulo que não dá para ligar fica: mostrar repetido é melhor que esconder o que falta. */
  function palavras(x){
    return String(x).normalize('NFD').replace(/[̀-ͯ]/g, '').toUpperCase().replace(/[^A-Z0-9]+/g, ' ').trim();
  }
  function chaveFalta(t){
    var i = t.indexOf(':');
    if(i < 0) return palavras(t);
    var grupo = palavras(t.slice(0, i)), campo = palavras(t.slice(i + 1));
    if(!grupo) return campo;
    return (' ' + campo + ' ').indexOf(' ' + grupo + ' ') >= 0 ? campo : grupo + '|' + campo;
  }
  function depoisDoEnvio(faltamServidor, faltamTela, falhas){
    var falta = [], vistos = {};
    (faltamServidor || []).concat(faltamTela || []).forEach(function(x){
      var t = (x && typeof x === 'object') ? (x.rotulo || x.nome || '') : x;
      t = String(t == null ? '' : t).trim();
      var k = t && chaveFalta(t);
      if(!t || vistos[k]) return;
      vistos[k] = 1; falta.push(t);
    });
    return {travar: !falta.length && !(falhas || []).length, falta: falta};
  }

  /* nome de pessoa não tem número ("TESTE 01" não serve para contrato) */
  function nomeSemNumero(v){ return !/\d/.test(String(v == null ? '' : v)); }

  /* e-mails que aparecem mais de uma vez (sem diferenciar maiúscula e espaço); vazio não conta */
  function emailsRepetidos(lista){
    var vistos = {}, rep = [];
    (lista || []).forEach(function(e){
      var k = String(e == null ? '' : e).trim().toLowerCase();
      if(!k) return;
      if(vistos[k] && rep.indexOf(k) < 0) rep.push(k);
      vistos[k] = 1;
    });
    return rep;
  }

  /* fiadores: em 24x não há pós-chaves e o fiador é dispensado; 36x/48x (ou prazo ainda
     não escolhido) exige os dois. Mesma regra do servidor (fiadorDispensadoPrazo_). */
  function fiadoresObrigatorios(prazo){
    var p = Number(prazo) || 0;
    return !p || p > 24;
  }

  /* unidade pedida no link (?unidade=): só é escolhida se estiver na lista de livres.
     lista: valores ou objetos com .unidade/.valor. estado: 'vendida' (padrão) ou 'indisponível'.
     Fora da lista: valor '' (a tela mostra "— escolha a unidade —") e o aviso. */
  function unidadeDoLink(lista, pedida, estado){
    var p = String(pedida == null ? '' : pedida).trim();
    if(!p) return {valor:'', aviso:''};
    var achou = (lista || []).some(function(u){
      var v = (u && typeof u === 'object') ? (u.unidade != null ? u.unidade : u.valor) : u;
      return String(v) === p;
    });
    if(achou) return {valor:p, aviso:''};
    return {valor:'', aviso:'A unidade ' + p + ' está ' + (estado || 'vendida') + ' — escolha outra'};
  }

  /* certidão de estado civil: só para quem não é solteiro (casado, divorciado, viúvo, união estável) */
  function certidaoExigida(estadoCivil){
    var e = String(estadoCivil == null ? '' : estadoCivil).normalize('NFD').replace(/[̀-ͯ]/g, '').toUpperCase().trim();
    return !!e && e.indexOf('SOLTEIR') !== 0;
  }

  /* 22/12/2026 (Morais) — celular válido do Brasil: DDD que existe + 9 + 8 números, sem número inventado
     (99999-9999). Devolve '' quando está certo ou o motivo do erro, pronto para a tela.
     Vazio é erro próprio: quem chama decide se o campo é obrigatório. */
  var DDDS = ' 11 12 13 14 15 16 17 18 19 21 22 24 27 28 31 32 33 34 35 37 38 41 42 43 44 45 46 47 48 49 51 53 54 55 ' +
             '61 62 63 64 65 66 67 68 69 71 73 74 75 77 79 81 82 83 84 85 86 87 88 89 91 92 93 94 95 96 97 98 99 ';
  function soDigitos(v){ return String(v == null ? '' : v).replace(/\D/g, ''); }
  function semPais(v){ var d = soDigitos(v); return (d.length === 12 || d.length === 13) && d.slice(0, 2) === '55' ? d.slice(2) : d; }
  function celularErro(v){
    var d = semPais(v);
    if(!d) return 'informe o número com DDD';
    if(d.length >= 2 && DDDS.indexOf(' ' + d.slice(0, 2) + ' ') < 0) return 'o DDD ' + d.slice(0, 2) + ' não existe';
    if(d.length === 10) return 'faltou um número — celular tem DDD + 9 números, começando com 9';
    if(d.length !== 11) return 'o número está incompleto — use DDD + 9 números';
    if(d.charAt(2) !== '9') return 'celular começa com 9 depois do DDD (sem o +55)';
    if(/^(\d)\1{7}$/.test(d.slice(3))) return 'esse número não existe';
    return '';
  }
  /* mesmo celular? ignora máscara, +55 e o 9 que faltou (DDD + 8 finais). Vazio ou curto nunca é igual. */
  function mesmoCelular(a, b){
    var x = semPais(a), y = semPais(b);
    if(x.length < 10 || y.length < 10) return false;
    return x.slice(0, 2) === y.slice(0, 2) && x.slice(-8) === y.slice(-8);
  }

  return {celularErro:celularErro, mesmoCelular:mesmoCelular, preencherCep:preencherCep, nomeSemNumero:nomeSemNumero, emailsRepetidos:emailsRepetidos,
          fiadoresObrigatorios:fiadoresObrigatorios, unidadeDoLink:unidadeDoLink, certidaoExigida:certidaoExigida,
          depoisDoEnvio:depoisDoEnvio};
})();
