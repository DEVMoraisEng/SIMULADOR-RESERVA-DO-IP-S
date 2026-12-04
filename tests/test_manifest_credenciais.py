"""Atrás do Cloudflare Access o navegador pede o manifesto SEM cookie, a menos que o link diga crossorigin="use-credentials"
(sem isso, o Access responde o login no lugar do manifesto e instalar na tela inicial pode falhar)."""
import re
from pathlib import Path

RAIZ = Path(__file__).resolve().parent.parent
FORA = {".git", "tests", "testes", "nuvem", "node_modules"}


def test_todo_link_de_manifesto_pede_com_credenciais():
    ruins = []
    for f in sorted(RAIZ.rglob("*.html")):
        if FORA & set(f.relative_to(RAIZ).parts[:-1]):
            continue
        for m in re.finditer(r"<link[^>]*rel=[\"']manifest[\"'][^>]*>", f.read_text(encoding="utf-8", errors="ignore")):
            if 'crossorigin="use-credentials"' not in m.group(0):
                ruins.append(f.name)
    assert not ruins, ruins
