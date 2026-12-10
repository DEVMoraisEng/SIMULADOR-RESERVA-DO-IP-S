"""Nenhum arquivo publicado do repositório aponta para o endereço antigo (GitHub Pages), fora de comentário.

Mesma cópia em cada repositório, em tests/. Considera a mesma lista de extensões e de pastas de fora do
montar_site.py. Comentário de HTML, de bloco e de linha não conta. As duas publicações convivem, então o
caminho certo é `/SITE/...` (mesmo host) ou `https://mapas.<DOMINIO>/...` (cliente, corretor e campo).
"""
import re
from pathlib import Path

AQUI = Path(__file__).resolve().parent
# nos repositórios o teste mora em tests/ e varre o repositório; dentro do kit-nuvem varre só o próprio kit
RAIZ = AQUI.parent if AQUI.name in ("tests", "testes") else AQUI
ANTIGO = re.compile(r"devmoraiseng\.github\.io", re.I)
EXT_TEXTO = {".html", ".js", ".mjs", ".css", ".json", ".webmanifest", ".svg", ".txt", ".csv"}
FORA = {".git", ".github", ".claude", "tests", "testes", "servidor", "supabase", "apps-script", "mc_evidencias",
        "__pycache__", "node_modules", "nuvem"}


def sem_comentario(txt, ext):
    if ext in (".html", ".svg"):
        txt = re.sub(r"<!--.*?-->", "", txt, flags=re.S)
    if ext in (".html", ".js", ".mjs", ".css"):
        txt = re.sub(r"/\*.*?\*/", "", txt, flags=re.S)
        if ext != ".css":
            txt = re.sub(r"(?m)(^|[\s;{}(),])//[^\n]*", r"\1", txt)
    return txt


def publicados():
    for f in sorted(RAIZ.rglob("*")):
        rel = f.relative_to(RAIZ)
        if f.is_file() and f.suffix.lower() in EXT_TEXTO and not (FORA & set(rel.parts[:-1])):
            yield f, rel


def test_nenhum_arquivo_publicado_aponta_para_o_endereco_antigo():
    achados = []
    for f, rel in publicados():
        txt = sem_comentario(f.read_text(encoding="utf-8", errors="ignore"), f.suffix.lower())
        for n, linha in enumerate(txt.splitlines(), 1):
            if ANTIGO.search(linha):
                achados.append(f"{rel.as_posix()}:{n}")
    assert not achados, "endereço antigo fora de comentário: " + ", ".join(achados[:20])
