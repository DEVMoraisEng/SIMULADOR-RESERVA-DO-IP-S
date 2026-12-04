"""Publicação do site interno na Cloudflare (Tarefa 5 do plano da nuvem). Roda sem rede."""
import json
import re
import subprocess
import sys
import tempfile
from pathlib import Path

RAIZ = Path(__file__).resolve().parent.parent
NOME = "SIMULADOR-RESERVA-DO-IP-S"
MODO = "arquivo-proprio"            # "arquivo-proprio" (cloudflare.yml) ou "no-workflow" (passos dentro de .github/workflows/cloudflare.yml)
ARQUIVO = ".github/workflows/cloudflare.yml"
DOMINIO = "moraisengenhariaeconstrucao.com"


def texto(rel):
    return (RAIZ / rel).read_text(encoding="utf-8")


def test_arquivos_da_nuvem_existem():
    for rel in ("nuvem/montar_site.py", "nuvem/src/index.js", "nuvem/wrangler.jsonc"):
        assert (RAIZ / rel).is_file(), rel


def test_wrangler_aponta_para_o_caminho_do_site():
    cfg = json.loads(texto("nuvem/wrangler.jsonc"))
    assert cfg["name"] == "interno-" + NOME.lower()
    assert cfg["routes"] == [{"pattern": f"portal.{DOMINIO}/{NOME}*", "zone_name": DOMINIO}]
    assert cfg["assets"]["directory"] == "./site" and cfg["workers_dev"] is False
    assert "NOME" not in json.dumps(cfg).replace(NOME, "")


def passos():
    return texto(ARQUIVO)


def test_publicacao_usa_wrangler_fixo_e_segredos_do_github():
    w = passos()
    assert "npx --yes wrangler@4.171.0 deploy -c nuvem/wrangler.jsonc" in w
    assert "secrets.CLOUDFLARE_API_TOKEN" in w and "secrets.CLOUDFLARE_ACCOUNT_ID" in w
    assert "python nuvem/montar_site.py interno" in w and f" {NOME} nuvem/site" in w
    assert not re.search(r"CLOUDFLARE_API_TOKEN:\s*[A-Za-z0-9_-]{20,}", w)


def workflows_que_fazem_push():
    nomes = []
    for f in sorted((RAIZ / ".github/workflows").glob("*.y*ml")):
        if f.name == "cloudflare.yml":
            continue
        t = f.read_text(encoding="utf-8")
        if re.search(r"\bgit push\b", t):
            nomes.append(re.search(r"(?m)^name:\s*(.+?)\s*$", t).group(1).strip("\"'"))
    return nomes


def test_disparos_cobrem_push_manual_e_workflows_que_fazem_push():
    if MODO != "arquivo-proprio":
        return
    w = passos()
    assert re.search(r"(?m)^  push:\n    branches: \[main\]", w)
    assert re.search(r"(?m)^  workflow_dispatch:", w)
    # git push feito pelo robô do GitHub não dispara 'on: push': sem workflow_run o site pararia de atualizar
    for nome in workflows_que_fazem_push():
        assert f'"{nome}"' in w, nome
    if workflows_que_fazem_push():
        assert "workflow_run:" in w and "types: [completed]" in w
        # falha do GitHub Pages (que será desligado na virada) não pode travar a Cloudflare: só cancelado/pulado não roda
        assert "conclusion != 'cancelled'" in w and "conclusion != 'skipped'" in w
        assert "conclusion == 'success'" not in w


def test_sem_segredos_da_cloudflare_pula_com_aviso_e_fica_verde():
    w = passos()
    assert "id: cf" in w and "ativo=true" in w and "::warning::" in w
    assert w.count("steps.cf.outputs.ativo == 'true'") >= 2
    assert not re.search(r"(?m)^\s+if:.*secrets\.", w)               # secrets não entram em 'if'


def test_publicar_so_depois_da_montagem_passar():
    w = passos()
    i = w.index("id: montar") if MODO == "arquivo-proprio" else w.index("id: mi")
    assert "steps.montar.outcome == 'success'" in w or "steps.mi.outcome == 'success'" in w
    assert w.index("wrangler@4.171.0 deploy") > i
    if MODO == "no-workflow":
        # montagem/deploy não derrubam o GitHub Pages, mas a rodada termina vermelha se a nuvem falhou
        assert "continue-on-error: true" in w and "outcome == 'failure'" in w
        assert w.index("rm -rf nuvem") < w.index("actions/configure-pages")


def test_montagem_real_nao_leva_codigo_de_servidor():
    with tempfile.TemporaryDirectory() as saida:
        r = subprocess.run([sys.executable, str(RAIZ / "nuvem/montar_site.py"), "interno", str(RAIZ), NOME, saida + "/site"],
                           capture_output=True, text=True)
        assert r.returncode == 0, r.stderr
        site = Path(saida) / "site" / NOME
        assert (site / "index.html").is_file()
        nomes = {p.relative_to(site).as_posix() for p in site.rglob("*") if p.is_file()}
        assert not [n for n in nomes if n.endswith((".py", ".gs", ".md", ".yml")) or n.startswith(("nuvem/", "tests/", ".github/"))]
