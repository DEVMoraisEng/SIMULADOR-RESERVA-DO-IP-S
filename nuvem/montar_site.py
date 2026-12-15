"""Monta a pasta que vai para a Cloudflare.

  python montar_site.py interno <repo> <NOME> <saida>          um site inteiro, sem código de servidor
  python montar_site.py publico <portal> <vendas> <simulador> <saida>   só o que corretor, cliente e campo abrem
"""
import csv
import json
import os
import re
import shutil
import sys
import unicodedata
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
# Lista fechada do simulador da Reserva dos Ipês (11/12/2026, reserva-dos-ipes.md §4.1): só o que corretor e cliente
# abrem. Fora de propósito: mapa.html e offline.html (equipe), simulacoes.html e obras.html (cópias quebradas do
# portal), assets/plantas/sem-cotas/ e fontes.json (material de trabalho), o .docx do timbrado e os fetch_*.py.
# Tela ou arquivo novo do simulador NUNCA fica público sem alguém acrescentar aqui. reserva-api.js (leva as telas à
# API nova, com volta ao Apps Script) só existe no simulador depois do PR #21 de lá: juntar aquele ANTES deste.
_PLANTAS = tuple(f"assets/plantas/{b}{t}.jpg" for b in ("decorado", "tipo-1", "tipo-2", "tipo-3", "tipo-4", "tipo-5")
                 for t in ("", "-480", "-1400"))
PUBLICO_SIMULADOR = (
    "index.html", "tabela.html", "simulador.html", "enviado.html", "proposta.html", "completar.html",
    "completar-venda.html", "visualizar.html",
    "fluxo-calc.js", "fluxo-bloco.js", "diluir-ui.js", "regras-tela.js", "seletor-mapa.js", "planilha-fluxo.js",
    "polling.js", "base-offline.js", "reserva-api.js", "arquivo-repetido.js",
    "unidades.json", "base/base_offline.csv",
    "assets/CONDOMINIO_VENDAS.svg", "assets/mapa-fundo.jpg", "assets/logo-ipes.jpg", "assets/logo-ipes-arvore.jpg",
    "assets/logo-morais.png",
) + _PLANTAS
LISTAS_PUBLICAS = {"SIMULADOR-RESERVA-DO-IP-S": PUBLICO_SIMULADOR}
# Comparação sem acento, sem caixa e sem pontuação ("COMISSÃO", "E-MAIL", "chave_pix" casam). Campo proibido só conta
# se vier PREENCHIDO. Exceção legítima se marca por arquivo e campo em EXCECOES, nunca afrouxando esta lista.
PROIBIDO_PUBLICO = ("cliente", "comprador", "proprietario", "corretor", "comissao", "cpf", "cnpj", "telefone", "celular",
                    "whatsapp", "email", "renda", "agencia", "pix", "nascimento")
PROIBIDO_EXATO = ("rg",)
# {caminho relativo na pasta montada: {campos permitidos nesse arquivo}}
EXCECOES = {
    # perfis simulados da base offline do simulador (idade e renda por perfil, sem nome nem documento)
    "SIMULADOR-RESERVA-DO-IP-S/base/base_offline.csv": {"renda", "data_nascimento"},
}
# Contagem mínima de arquivos por site no conjunto público (reais: 15 e 52). Download que falhou ou pasta quase vazia
# não pode virar publicação.
MINIMOS = {"SITE-DE-VENDAS": 10, "SIMULADOR-RESERVA-DO-IP-S": 30}
# Cópias para os robôs, só no interno do portal: caminho próprio, para o Access liberar o token de serviço só ali.
ROBOS = {"dist/vendas.json": "robos/servidor/vendas.json", "dist/ligacoes.json": "robos/servidor/ligacoes.json",
         "dist/obras_sinc.json": "robos/github/obras_sinc.json"}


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


def _norm(txt):
    t = unicodedata.normalize("NFKD", str(txt)).encode("ascii", "ignore").decode().lower()
    return re.sub(r"[^a-z0-9]", "", t)


def _proibido(campo):
    n = _norm(campo)
    return n in PROIBIDO_EXATO or any(p in n for p in PROIBIDO_PUBLICO)


def conferir_publico(saida):
    """Para a publicação se um JSON ou CSV público trouxer campo pessoal ou de comissão preenchido."""
    saida, ruins = Path(saida), []

    def anda(o, onde, livres):
        if isinstance(o, dict):
            for k, v in o.items():
                if _proibido(k) and k not in livres and v not in (None, "", False, [], {}):
                    ruins.append(f"{onde}: campo '{k}'")
                anda(v, onde, livres)
        elif isinstance(o, list):
            for x in o:
                anda(x, onde, livres)
    for f in sorted(saida.rglob("*")):
        if not f.is_file():
            continue
        rel = f.relative_to(saida).as_posix()
        livres = EXCECOES.get(rel, set())
        ext = f.suffix.lower()
        if ext == ".json":
            anda(json.loads(f.read_text(encoding="utf-8")), rel, livres)
        elif ext == ".csv":
            with open(f, encoding="utf-8-sig", newline="") as fh:
                leitor = csv.reader(fh)
                cab = next(leitor, [])
                cols = [i for i, c in enumerate(cab) if _proibido(c) and c not in livres]
                achou = set()
                for linha in leitor:
                    for i in cols:
                        if i < len(linha) and linha[i].strip():
                            achou.add(i)
                    if len(achou) == len(cols):
                        break
                for i in sorted(achou):
                    ruins.append(f"{rel}: coluna '{cab[i]}'")
    if ruins:
        raise SystemExit("dado que não pode ser público: " + "; ".join(sorted(set(ruins))[:10]))


def _temporaria(saida):
    saida = Path(saida)
    tmp = saida.parent / (saida.name + ".montando")
    if tmp.exists():
        shutil.rmtree(tmp)
    return saida, tmp


def _trocar(saida, tmp):
    """Só aqui a pasta final passa a existir: a montagem e as conferências já passaram."""
    if saida.exists():
        shutil.rmtree(saida)
    os.replace(tmp, saida)


def _descartar(saida, tmp):
    shutil.rmtree(tmp, ignore_errors=True)
    shutil.rmtree(saida, ignore_errors=True)      # pasta de rodada anterior também sai: nada pela metade fica para o deploy


def copiar_robos(dest):
    dest, avisos = Path(dest), []
    for de, para in ROBOS.items():
        if (dest / de).is_file():
            (dest / para).parent.mkdir(parents=True, exist_ok=True)
            shutil.copy2(dest / de, dest / para)
        else:
            avisos.append(de)
    if avisos:
        print("aviso: sem cópia para os robôs (origem ausente): " + ", ".join(avisos), file=sys.stderr)


def montar_interno(origem, nome, saida):
    saida, tmp = _temporaria(saida)
    try:
        n = montar(origem, nome, tmp)
        if nome == "PORTAL-MORAIS":
            copiar_robos(tmp / nome)
    except BaseException:
        _descartar(saida, tmp)
        raise
    _trocar(saida, tmp)
    return n


def montar_publico(portal, vendas, simulador, saida, minimos=None):
    minimos = MINIMOS if minimos is None else minimos
    saida, tmp = _temporaria(saida)
    try:
        n = montar(portal, "PORTAL-MORAIS", tmp, so=PUBLICO_PORTAL)
        for nome, origem in (("SITE-DE-VENDAS", vendas), ("SIMULADOR-RESERVA-DO-IP-S", simulador)):
            q = montar(origem, nome, tmp, so=LISTAS_PUBLICAS.get(nome))
            if q < minimos.get(nome, 0):
                raise SystemExit(f"{nome}: {q} arquivos, abaixo do mínimo de {minimos[nome]} (download incompleto?)")
            n += q
        conferir_publico(tmp)
    except BaseException:
        _descartar(saida, tmp)
        raise
    _trocar(saida, tmp)
    return n


if __name__ == "__main__":
    modo, *a = sys.argv[1:]
    print({"interno": montar_interno, "publico": montar_publico}[modo](*a), "arquivos")
