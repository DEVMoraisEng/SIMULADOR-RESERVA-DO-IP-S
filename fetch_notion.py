# -*- coding: utf-8 -*-
"""Lê as unidades da Reserva dos Ipês no portal e gera unidades.json.

23/12/2026: a lista vem do endereço público do portal (o mesmo que o simulador usa ao vivo), não mais do Notion direto:
não precisa de senha nenhuma aqui. Se o portal não responder ou vier lista estranha, o arquivo publicado fica como está."""
import os
import re
import json
import time
import requests

URL = "https://mapas.moraisengenhariaeconstrucao.com/api/publico/reserva/unidades?acao=unidades&planta=1"
# só o que as telas usam; observação e situação interna não vão para o arquivo público
CAMPOS = ("unidade", "tipo", "valorVenda", "avaliacao", "planta", "informacoes", "decorado", "disponivel", "reservado",
          "vendido", "vendidaCru")


def ler_unidades():
    erro = ""
    for tentativa in range(3):
        if tentativa:
            time.sleep(10)
        try:
            r = requests.get(URL, timeout=60, headers={"Cache-Control": "no-cache"})
            r.raise_for_status()
            d = r.json()
            lista = d.get("unidades") if isinstance(d, dict) and d.get("ok") else None
            if isinstance(lista, list) and len(lista) >= 10 and all(all(c in u for c in CAMPOS) for u in lista):
                return [{c: u[c] for c in CAMPOS} for u in lista]
            erro = "resposta fora do formato"
        except (requests.RequestException, ValueError) as e:
            erro = type(e).__name__
    raise SystemExit(f"portal não entregou as unidades ({erro}): unidades.json fica como está")


PASTA_PLANTAS = "assets/plantas"
FONTES = f"{PASTA_PLANTAS}/fontes.json"
LARGURA_MAX = 2400          # mesmo tamanho das plantas otimizadas à mão
QUALIDADE_JPG = 82
# ITEM 1 (set/26) — versões menores para a tela. O pop-up do mapa mostra a
# planta com 230 px de largura e o modal com ~900 px; baixar a de 2400 px
# (500 KB) para isso era o que deixava a imagem "descendo aos pedaços".
#   -480  -> pop-up do mapa e primeira pintura do modal (~20 KB)
#   -1400 -> modal do card (~150 KB)
# A de 2400 px continua existindo: é a que abre ao clicar na planta.
VARIANTES = ((480, 70, False), (1400, 74, True))


def _id_arquivo(url):
    """A URL do Notion muda a cada consulta (assinatura na query string),
    mas o caminho antes do '?' identifica o arquivo. É isso que comparamos
    para saber se a planta foi trocada no Notion."""
    return url.split("?", 1)[0]


def _otimizar(conteudo, destino):
    """O arquivo do Notion é o original de 7680x4320 (~35 MB, com canal
    alfa). Reduz para LARGURA_MAX, achata o alfa em fundo branco e grava
    JPEG progressivo."""
    from io import BytesIO
    from PIL import Image
    im = Image.open(BytesIO(conteudo))
    if im.mode in ("RGBA", "LA", "P"):
        im = im.convert("RGBA")
        fundo = Image.new("RGB", im.size, (255, 255, 255))
        fundo.paste(im, mask=im.split()[-1])
        im = fundo
    else:
        im = im.convert("RGB")
    if im.width > LARGURA_MAX:
        im = im.resize((LARGURA_MAX, round(im.height * LARGURA_MAX / im.width)),
                       Image.LANCZOS)
    im.save(destino, "JPEG", quality=QUALIDADE_JPG, optimize=True,
            progressive=True)
    gerar_variantes(destino, forcar=True)


def _nome_variante(destino, largura):
    return destino[:-4] + f"-{largura}.jpg"


def gerar_variantes(destino, forcar=False):
    """Cria tipo-N-480.jpg e tipo-N-1400.jpg a partir de tipo-N.jpg.
    Sem `forcar`, só cria o que estiver faltando — assim o Actions não
    regrava (nem recommita) arquivo que já existe."""
    from PIL import Image
    if not os.path.exists(destino):
        return
    im = None
    for largura, qualidade, progressivo in VARIANTES:
        alvo = _nome_variante(destino, largura)
        if os.path.exists(alvo) and not forcar:
            continue
        if im is None:
            im = Image.open(destino).convert("RGB")
        w = min(largura, im.width)
        v = im.resize((w, round(im.height * w / im.width)), Image.LANCZOS)
        v.save(alvo, "JPEG", quality=qualidade, optimize=True,
               progressive=progressivo)
        print(f"  variante {alvo}: {os.path.getsize(alvo)//1024} KB")


def baixar_plantas(unidades):
    """A URL de arquivo do Notion é assinada e EXPIRA em 1 hora, então a
    imagem é servida pelo próprio repositório.

    ERA AQUI QUE AS PESADAS VOLTAVAM: a cada execução (10 em 10 min) o script
    baixava de novo o original do Notion e sobrescrevia o arquivo reduzido, e
    o Actions commitava. Agora:
      - só baixa se o arquivo não existe ou se a planta foi TROCADA no Notion
        (controle em assets/plantas/fontes.json);
      - quando baixa, já grava a versão otimizada.
    Se o download falhar, mantém o arquivo local (ou a URL do Notion)."""
    os.makedirs(PASTA_PLANTAS, exist_ok=True)
    try:
        with open(FONTES, encoding="utf-8") as f:
            fontes = json.load(f)
    except (OSError, ValueError):
        fontes = {}
    fontes_orig = dict(fontes)
    baixados = {}
    for u in unidades:
        url = u.get("planta") or ""
        nome = "decorado" if u.get("decorado") else f"tipo-{str(u.get('tipo') or '').strip()}"
        destino = f"{PASTA_PLANTAS}/{nome}.jpg"
        if nome in baixados:
            u["planta"] = baixados[nome]
            continue
        existe = os.path.exists(destino)
        if existe:
            gerar_variantes(destino)      # só cria as que faltam
        if not url.startswith("http"):
            if existe:
                u["planta"] = destino
                baixados[nome] = destino
            continue
        ident = _id_arquivo(url)
        if existe and nome not in fontes:
            # Primeira execução com o controle novo: o arquivo que está no
            # repositório (o reduzido) é considerado o atual. Não baixa.
            fontes[nome] = ident
        if existe and fontes.get(nome) == ident:
            u["planta"] = destino
            baixados[nome] = destino
            continue
        try:
            r = requests.get(url, timeout=120)
            r.raise_for_status()
            _otimizar(r.content, destino)
            fontes[nome] = ident
            u["planta"] = destino
            baixados[nome] = destino
            print(f"  planta {nome}: {len(r.content)//1024} KB -> "
                  f"{os.path.getsize(destino)//1024} KB em {destino}")
        except Exception as e:
            print(f"  planta {nome}: falhou ({e})")
            baixados[nome] = destino if existe else url
            u["planta"] = baixados[nome]
    if fontes != fontes_orig:
        with open(FONTES, "w", encoding="utf-8") as f:
            json.dump(fontes, f, ensure_ascii=False, indent=2, sort_keys=True)


def main():
    unidades = ler_unidades()
    baixar_plantas(unidades)

    def chave(u):
        try:
            return int(re.sub(r"\D", "", str(u["unidade"])) or 0)
        except ValueError:
            return 0
    unidades.sort(key=chave)
    with open("unidades.json", "w", encoding="utf-8") as f:
        json.dump(unidades, f, ensure_ascii=False, indent=2)
    disp = sum(1 for u in unidades if u["disponivel"])
    vend = sum(1 for u in unidades if u["vendido"])
    res = sum(1 for u in unidades if u["reservado"])
    print(f"{len(unidades)} unidades -> unidades.json "
          f"({disp} disponiveis, {res} reservadas, {vend} vendidas, "
          f"{len(unidades) - disp - vend - res} em breve)")


if __name__ == "__main__":
    main()
