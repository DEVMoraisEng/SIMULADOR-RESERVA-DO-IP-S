"""Virada do endereço (critério P3): redirecionar-novo.js em navegador real (Chromium headless), sem rede externa.

O Playwright atende os dois hosts a partir deste repositório: o antigo (*.github.io) e o novo
(portal.moraisengenhariaeconstrucao.com). Todo o resto é cortado (Apps Script, fontes etc.), então a
fila plantada nunca consegue ser enviada durante o teste. Prova que:
  - fila cheia (cada tipo de fila conhecido) => não redireciona e mostra o aviso;
  - fila vazia => redireciona preservando caminho, query e hash, e desregistra o service worker do site;
  - host novo => nada (nem lê a chave); chave desligada, arquivo ausente ou inválido => nada;
  - conferir vistorias não cria o banco "morais_vistorias" quando ele não existe;
  - toda tela que deve ter o script tem a tag no <head> (e as públicas não têm).
Mesmo arquivo nos repositórios: só mudam as constantes do topo. Sem playwright/Chromium, pula."""
import json
import mimetypes
import re
from pathlib import Path
from urllib.parse import urlsplit

import pytest

sync_api = pytest.importorskip("playwright.sync_api")

RAIZ = Path(__file__).resolve().parent.parent
NOME = "SIMULADOR-RESERVA-DO-IP-S"
PAGINA = "index.html"
INIT = "localStorage.setItem('ultimaSimulacao', 'x');"   # simulador público: sem sessão; algo guardado (não é fila)
FILA = ("morais_fila", "[{\"payload\":{\"action\":\"x\"}}]")          # fila deste site com 1 item não enviado
FORA = {"mapa.html", "offline.html", "simulacoes.html", "obras.html"}   # fora do mapas. (lista fechada): sem o script
ANTIGO = "https://devmoraiseng.github.io"
NOVO = "https://mapas.moraisengenhariaeconstrucao.com"   # simulador vai ao PÚBLICO, não à porta

# filas de outros sites da MESMA origem antiga (o script confere todas)
OUTRAS = [
    ("og_fila_v1", "[{\"id\":\"a\",\"payload\":{\"action\":\"medSalvar\"}}]"),
    ("atv_pend_v1", "{\"m1\":{\"id\":\"m1\",\"_ok\":false}}"),
    ("eb_fila_v1", "{\"pg\":[{\"a\":\"b1\",\"d\":null,\"t\":1}]}"),
    ("ras_ops::/RAS-SEMANAL/", "[{\"opId\":\"x\",\"enviado\":0}]"),
]


class Mundo:
    def __init__(self, contexto):
        self.chave = {"ligado": True, "destino": NOVO}   # None = virada.json ausente (404); str = corpo cru
        self.pedidos = []
        contexto.route("**/*", self.atender)

    def atender(self, route):
        url = route.request.url
        self.pedidos.append(url)
        sp = urlsplit(url)
        host = "%s://%s" % (sp.scheme, sp.netloc)
        if host not in (ANTIGO, NOVO):
            return route.abort()
        p = sp.path
        if p.startswith("/__desregistrou"):
            return route.fulfill(status=204, body="")
        if p.startswith("/OBRAS-GERAL/vazio.html"):
            return route.fulfill(status=200, content_type="text/html", body="<html><body>vazio</body></html>")
        pref = "/" + NOME + "/"
        if not p.startswith(pref):
            return route.fulfill(status=404, body="")
        rel = p[len(pref):] or "index.html"
        if rel == "virada.json":
            if self.chave is None:
                return route.fulfill(status=404, body="")
            corpo = self.chave if isinstance(self.chave, str) else json.dumps(self.chave)
            return route.fulfill(status=200, content_type="application/json", body=corpo)
        f = RAIZ / rel
        if not f.is_file() or RAIZ not in f.resolve().parents:
            return route.fulfill(status=404, body="")
        tipo = mimetypes.guess_type(f.name)[0] or "application/octet-stream"
        return route.fulfill(status=200, content_type=tipo + "; charset=utf-8", body=f.read_bytes())


# navigator.serviceWorker de mentira: o desregistro avisa o "servidor" (fica no registro de pedidos)
SW_FALSO = """
(() => { const reg = u => ({ scope: u, unregister: () => fetch('/__desregistrou?scope=' + encodeURIComponent(u)).then(() => true) });
  try { Object.defineProperty(navigator, 'serviceWorker', { configurable: true,
    value: { getRegistration: u => Promise.resolve(reg(new URL(u, location.href).href)), register: () => Promise.resolve(reg(location.href)),
             addEventListener(){}, controller: null } }); } catch (e) {} })();
"""


@pytest.fixture(scope="module")
def navegador():
    with sync_api.sync_playwright() as p:
        try:
            b = p.chromium.launch()
        except Exception as e:                       # sem Chromium baixado
            pytest.skip("Chromium indisponível: %s" % e)
        yield b
        b.close()


@pytest.fixture
def cena(navegador):
    ctx = navegador.new_context(service_workers="block", viewport={"width": 1366, "height": 768})
    ctx.add_init_script(SW_FALSO)
    ctx.add_init_script(INIT)
    m = Mundo(ctx)
    pg = ctx.new_page()
    yield m, pg, ctx
    ctx.close()


def plantar(pg, pares):
    """Abre uma página neutra no host antigo e grava as chaves no localStorage da origem antiga."""
    pg.goto(ANTIGO + "/OBRAS-GERAL/vazio.html")
    pg.evaluate("ps => ps.forEach(([k, v]) => localStorage.setItem(k, v))", [list(x) for x in pares])


def abrir(pg, url):
    pg.goto(url)
    pg.wait_for_function("window.MoraisVirada && window.MoraisVirada.resultado")
    return pg.evaluate("window.MoraisVirada.resultado")


def test_fila_cheia_nao_redireciona_e_avisa(cena):
    m, pg, _ = cena
    plantar(pg, [FILA])
    url = ANTIGO + "/" + NOME + "/" + PAGINA + "?a=1#x"
    assert abrir(pg, url) == "aviso"
    pg.wait_for_selector("#virada-aviso[data-estado=pendente]")
    assert pg.locator("#virada-aviso li[data-chave='%s']" % FILA[0]).count() == 1
    assert "envie as pendências antes" in pg.inner_text("#virada-aviso")
    pg.wait_for_timeout(500)
    assert pg.url == url                                     # continua no antigo
    assert not any(u.startswith(NOVO) for u in m.pedidos)
    assert not any("__desregistrou" in u for u in m.pedidos)  # service worker fica enquanto há fila


@pytest.mark.parametrize("chave,valor", OUTRAS, ids=[k for k, _ in OUTRAS])
def test_fila_de_outro_site_da_origem_tambem_segura(cena, chave, valor):
    m, pg, _ = cena
    plantar(pg, [(chave, valor)])
    assert abrir(pg, ANTIGO + "/" + NOME + "/" + PAGINA) == "aviso"
    assert pg.locator("#virada-aviso li[data-chave='%s']" % chave).count() == 1


def test_itens_ja_enviados_ou_confirmados_nao_seguram(cena):
    """Guarda do vizinho: o que já foi enviado (RAS enviado>0, atividade _ok) não é pendência."""
    m, pg, _ = cena
    plantar(pg, [("ras_ops::/RAS-OBRAS/", "[{\"opId\":\"x\",\"enviado\":1700000000000}]"),
                 ("atv_pend_v1", "{\"m1\":{\"id\":\"m1\",\"_ok\":true}}"),
                 ("morais_fila", "[]"), ("og_fila_v1", "[]"), ("og_edits_v1", "{\"a|b\":{\"v\":1}}"),
                 ("morais_pos_novos_v1", "{\"x\":{\"t\":1}}")])
    destino = NOVO + "/" + NOME + "/" + PAGINA
    pg.goto(ANTIGO + "/" + NOME + "/" + PAGINA)
    pg.wait_for_url(destino)


def test_fila_vazia_redireciona_preservando_caminho_query_hash(cena):
    m, pg, _ = cena
    caminho = "/" + NOME + "/" + PAGINA + "?obra=12&q=a%20b&z=%C3%A7#secao-2"
    pg.goto(ANTIGO + caminho)
    pg.wait_for_url(NOVO + caminho)
    assert pg.url == NOVO + caminho
    desreg = [u for u in m.pedidos if "__desregistrou" in u]
    assert desreg, "o service worker do site antigo não foi desregistrado"
    assert ("scope=" + "https%3A%2F%2Fdevmoraiseng.github.io%2F" + NOME + "%2F") in desreg[0]


SEM_DATABASES = "window.__dbs = indexedDB.databases.bind(indexedDB); delete IDBFactory.prototype.databases;"


@pytest.mark.parametrize("sem_databases", [False, True], ids=["com-databases", "sem-databases"])
def test_conferir_vistorias_nao_cria_o_banco(cena, sem_databases):
    """Sem indexedDB.databases() (navegadores antigos) o script abre o banco: tem de abortar a criação."""
    m, pg, ctx = cena
    if sem_databases:
        ctx.add_init_script(SEM_DATABASES)
    plantar(pg, [])
    pg.goto(ANTIGO + "/" + NOME + "/" + PAGINA)
    pg.wait_for_url(NOVO + "/" + NOME + "/" + PAGINA)
    pg.goto(ANTIGO + "/OBRAS-GERAL/vazio.html")
    nomes = pg.evaluate("(window.__dbs || indexedDB.databases.bind(indexedDB))().then(l => l.map(d => d.name))")
    assert "morais_vistorias" not in nomes


def test_vistoria_guardada_segura(cena):
    m, pg, _ = cena
    pg.goto(ANTIGO + "/OBRAS-GERAL/vazio.html")
    pg.evaluate("""() => new Promise((ok, er) => { const r = indexedDB.open('morais_vistorias', 1);
      r.onupgradeneeded = () => ['vist','envios','pdfs'].forEach(n => r.result.createObjectStore(n, {keyPath:'id'}));
      r.onsuccess = () => { const t = r.result.transaction('envios','readwrite');
        t.objectStore('envios').put({id:'e1', vendaId:'v1'}); t.oncomplete = () => { r.result.close(); ok(); }; };
      r.onerror = () => er(r.error); })""")
    assert abrir(pg, ANTIGO + "/" + NOME + "/" + PAGINA) == "aviso"
    assert pg.locator("#virada-aviso li[data-chave='morais_vistorias']").count() == 1


def test_host_novo_nao_faz_nada(cena):
    m, pg, _ = cena
    url = NOVO + "/" + NOME + "/" + PAGINA + "?a=1#x"
    assert abrir(pg, url) == "host"
    assert pg.url == url
    assert not any(u.endswith("/virada.json") for u in m.pedidos)   # nem lê a chave
    assert pg.locator("#virada-aviso").count() == 0


@pytest.mark.parametrize("chave", [{"ligado": False}, None, "{ligado: true", {"ligado": "true"}, {}],
                         ids=["desligada", "ausente", "json-invalido", "texto-true", "vazia"])
def test_chave_desligada_ausente_ou_invalida_nao_faz_nada(cena, chave):
    m, pg, _ = cena
    m.chave = chave
    plantar(pg, [FILA])                               # nem com fila aparece o aviso
    url = ANTIGO + "/" + NOME + "/" + PAGINA
    assert abrir(pg, url) == "desligado"
    pg.wait_for_timeout(300)
    assert pg.url == url
    assert pg.locator("#virada-aviso").count() == 0


def test_aviso_vira_botao_quando_esvazia_e_nao_redireciona_sozinho(cena):
    m, pg, _ = cena
    plantar(pg, [FILA])
    url = ANTIGO + "/" + NOME + "/" + PAGINA
    assert abrir(pg, url) == "aviso"
    pg.evaluate("k => localStorage.removeItem(k)", FILA[0])
    pg.click("#virada-aviso [data-acao=conferir]")
    pg.wait_for_selector("#virada-aviso[data-estado=vazio]")
    pg.wait_for_timeout(300)
    assert pg.url == url                              # não leva sozinho no meio do uso
    pg.click("#virada-aviso [data-acao=ir]")
    pg.wait_for_url(NOVO + "/" + NOME + "/" + PAGINA)


@pytest.mark.parametrize("largura,altura", [(360, 800), (375, 812), (414, 896), (1366, 768)])
def test_aviso_cabe_na_tela(navegador, largura, altura):
    ctx = navegador.new_context(service_workers="block", viewport={"width": largura, "height": altura})
    ctx.add_init_script(SW_FALSO)
    ctx.add_init_script(INIT)
    Mundo(ctx)
    pg = ctx.new_page()
    try:
        plantar(pg, [FILA] + OUTRAS)
        assert abrir(pg, ANTIGO + "/" + NOME + "/" + PAGINA) == "aviso"
        caixa = pg.locator("#virada-aviso").bounding_box()
        assert caixa["x"] >= 0 and caixa["x"] + caixa["width"] <= largura
        # o aviso não estica a página: nada dentro dele passa da largura (a tela de baixo pode já passar sozinha —
        # o index.html do portal passa em 360/375 por .user/.sair, antes e depois desta mudança)
        assert pg.evaluate("""[document.getElementById('virada-aviso'), ...document.querySelectorAll('#virada-aviso *')]
                              .every(e => e.getBoundingClientRect().right <= window.innerWidth)""")
        for b in pg.locator("#virada-aviso button").all():
            assert b.bounding_box()["height"] >= 44
    finally:
        ctx.close()


def test_toda_tela_tem_o_script_no_head_e_as_publicas_nao():
    falta, sobra = [], []
    for f in sorted(RAIZ.glob("*.html")):
        t = f.read_text(encoding="utf-8", errors="ignore")
        cab = re.search(r"<head(\s[^>]*)?>(.*?)</head>", t, re.S | re.I)
        tem = bool(cab and re.search(r'<script src="redirecionar-novo\.js" async', cab.group(2)))
        if f.name in FORA:
            if "redirecionar-novo.js" in t:
                sobra.append(f.name)
        elif not tem:
            falta.append(f.name)
    assert not falta, "telas sem o script: %s" % falta
    assert not sobra, "telas públicas com o script: %s" % sobra


def test_chave_publicada_e_valida():
    """virada.json fica na raiz (o pages.yml do portal apaga nuvem/ antes de publicar no GitHub Pages)."""
    c = json.loads((RAIZ / "virada.json").read_text(encoding="utf-8"))
    assert isinstance(c["ligado"], bool)
    assert c["destino"] == NOVO


PUBLICAS_COM_LINK = [f.name for f in sorted(RAIZ.glob("*.html"))
                     if 'data-publico-se="link"' in f.read_text(encoding="utf-8", errors="ignore")]


@pytest.mark.skipif(not PUBLICAS_COM_LINK, reason="nenhuma tela com link público neste repositório")
@pytest.mark.parametrize("pagina", PUBLICAS_COM_LINK or ["-"])
def test_link_publico_nao_redireciona(cena, pagina):
    m, pg, _ = cena
    url = ANTIGO + "/" + NOME + "/" + pagina + "?link=abc"
    assert abrir(pg, url) == "publico"
    pg.wait_for_timeout(300)
    assert pg.url.startswith(url)                     # a própria tela pode acrescentar um #hash
    assert not any(u.startswith(NOVO) for u in m.pedidos)


def test_armazenamento_ilegivel_nao_redireciona(cena):
    """Se não dá para ler o localStorage, não há como saber se a fila está vazia: fica no antigo e avisa."""
    m, pg, ctx = cena
    ctx.add_init_script("Storage.prototype.key = function(){ throw new Error('bloqueado'); };")
    url = ANTIGO + "/" + NOME + "/" + PAGINA
    assert abrir(pg, url) == "aviso"
    assert pg.locator("#virada-aviso li[data-chave='localStorage']").count() == 1
    assert not any(u.startswith(NOVO) for u in m.pedidos)
