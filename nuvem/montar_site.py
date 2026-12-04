"""Monta a pasta que vai para a Cloudflare.

  python montar_site.py interno <repo> <NOME> <saida>          um site inteiro, sem código de servidor
  python montar_site.py publico <portal> <vendas> <simulador> <saida>   só o que corretor, cliente e campo abrem
"""
import os
import shutil
import sys
from pathlib import Path

EXT = {".html", ".js", ".mjs", ".css", ".json", ".webmanifest", ".png", ".jpg", ".jpeg", ".webp", ".svg", ".gif",
       ".ico", ".pdf", ".woff", ".woff2", ".ttf", ".mp3", ".mp4", ".wasm", ".xlsx", ".zip", ".ifc", ".glb", ".rfa",
       ".exe", ".txt", ".csv"}
FORA = {".git", ".github", ".claude", "tests", "testes", "servidor", "supabase", "apps-script", "mc_evidencias",
        "__pycache__", "node_modules", "nuvem"}
FORA_REL = ("venda/mc/",)
TETO = 25 * 1024 * 1024          # limite da Cloudflare por arquivo
# Lista fechada: arquivo novo do portal NUNCA fica público sem alguém acrescentar aqui.
PUBLICO_PORTAL = ("servicos.html", "demandas.html", "natal.js", "manifest.json", "img/logo.png", "img/logo-192.png",
                  "img/logo-512.png", "dist/mapa_vendas.json")
PROIBIDO_PUBLICO = ("cliente", "comissao", "corretor", "cpf", "telefone")


def extensoes():
    """EXT, mais o que o repositório pedir em MONTAR_EXT_EXTRA (ex.: ".doc,.docx" no EMPREENDIMENTOS, que oferece modelos
    para baixar). Só o próprio repositório liga; o conjunto público nunca usa."""
    extra = {e.strip().lower() for e in os.environ.get("MONTAR_EXT_EXTRA", "").split(",") if e.strip()}
    return EXT | extra


def montar(origem, nome, saida, so=None):
    ext = extensoes()
    origem, dest = Path(origem), Path(saida) / nome
    if dest.exists():
        shutil.rmtree(dest)
    n = 0
    for f in sorted(origem.rglob("*")):
        rel = f.relative_to(origem)
        if not f.is_file() or f.suffix.lower() not in ext:
            continue
        if FORA & set(rel.parts[:-1]) or rel.as_posix().startswith(FORA_REL):
            continue
        if so is not None and rel.as_posix() not in so:
            continue
        if f.stat().st_size > TETO:
            raise SystemExit(f"arquivo acima de 25 MiB: {rel}")
        (dest / rel).parent.mkdir(parents=True, exist_ok=True)
        shutil.copy2(f, dest / rel)
        n += 1
    if so is None and not (dest / "index.html").exists():
        raise SystemExit(f"{nome}: faltou index.html")
    if so is not None and n != len(so):
        raise SystemExit(f"{nome}: esperava {len(so)} arquivos públicos, achei {n}")
    return n


def conferir_publico(saida):
    """Para a publicação se um JSON público trouxer campo pessoal ou de comissão preenchido."""
    import json
    ruins = []

    def anda(o, onde):
        if isinstance(o, dict):
            for k, v in o.items():
                if any(p in str(k).lower() for p in PROIBIDO_PUBLICO) and v not in (None, "", False, [], {}):
                    ruins.append(f"{onde}: campo '{k}'")
                anda(v, onde)
        elif isinstance(o, list):
            for x in o:
                anda(x, onde)
    for f in Path(saida).rglob("*.json"):
        anda(json.loads(f.read_text(encoding="utf-8")), f.name)
    if ruins:
        raise SystemExit("dado que não pode ser público: " + "; ".join(sorted(set(ruins))[:10]))


def montar_publico(portal, vendas, simulador, saida):
    n = montar(portal, "PORTAL-MORAIS", saida, so=PUBLICO_PORTAL)
    n += montar(vendas, "SITE-DE-VENDAS", saida) + montar(simulador, "SIMULADOR-RESERVA-DO-IP-S", saida)
    conferir_publico(saida)
    return n


if __name__ == "__main__":
    modo, *a = sys.argv[1:]
    print({"interno": montar, "publico": montar_publico}[modo](*a), "arquivos")
