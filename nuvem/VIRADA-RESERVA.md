# Virada do simulador da Reserva dos Ipês para o `mapas.` (preparada, desligada)

Tudo aqui está pronto e **desligado**. Ordem da virada (cada passo volta em 1 minuto):

| # | Passo | Chave | Ligar | Voltar |
|---|---|---|---|---|
| 1 | Publicar o público com a lista fechada (`PUBLICO_SIMULADOR`, 41 arquivos, PORTAL-MORAIS `nuvem/montar_site.py`) | variável `PUBLICAR_MAPAS` do PORTAL-MORAIS | `gh variable set PUBLICAR_MAPAS --body sim -R DEVMoraisEng/PORTAL-MORAIS` e rodar o `pages.yml` | `gh variable delete PUBLICAR_MAPAS ...` |
| 2 | Conferir no `mapas.` as 8 telas com o Apps Script de hoje (nada muda no servidor) | — | — | — |
| 3 | Trocar os links do Pages no Apps Script (tabela abaixo) — **só a sessão do PC do Gustavo**, que é dona do Apps Script | nova versão publicada do SR e da PL | publicar a versão | republicar a versão anterior |
| 4 | Endereço antigo leva ao `mapas.` | `virada.json` (raiz deste repositório) | commit com `"ligado": true` | reverter o commit |

O passo 4 usa o mesmo `redirecionar-novo.js` do portal (igual em todos os repositórios), com destino
`https://mapas.moraisengenhariaeconstrucao.com`: o simulador é público, então **não** vai para a porta do portal.
Preserva caminho, query e hash, então os links com token que já saíram por e-mail (`completar.html?p=&t=`,
`completar-venda.html`, `visualizar.html`) continuam valendo. Só as 8 telas da lista têm o script; `mapa.html`,
`offline.html`, `simulacoes.html` e `obras.html` não existem no `mapas.` e ficam sem ele.

## Passo 3: links que nascem no Apps Script

Trocar `https://devmoraiseng.github.io/SIMULADOR-RESERVA-DO-IP-S/` por
`https://mapas.moraisengenhariaeconstrucao.com/SIMULADOR-RESERVA-DO-IP-S/` (linhas do levantamento de 11/12, v123;
conferir de novo na versão publicada antes de editar, porque o Felipe publica com frequência):

| Projeto | Onde | Constante |
|---|---|---|
| SIMULAÇÕES – RESERVA DOS IPÊS (SR) | `Código.js:3550` | `VENDA_LINK_BASE_` |
| SR | `Código.js:5193-5194` | `COMPLETAR_BASE_`, `VISUALIZAR_BASE_` |
| SR | `NuvemOffline.js:31-32` | logos dos e-mails (`assets/logo-ipes.jpg`, `assets/logo-morais.png`, estão na lista) |
| SR | `NuvemOffline.js:30` | base offline: trocar o arquivo bruto do GitHub por `https://mapas.moraisengenhariaeconstrucao.com/SIMULADOR-RESERVA-DO-IP-S/base/base_offline.csv` (está na lista). Sem isso o `nuvemVigia` para quando o repositório ficar privado |
| PORTAL-LEITURA (PL) | `Simulacoes.js:1495` | `PROP_LINK_BASE_` |

O SIMULADOR-TESTE fica como está (ambiente de teste).

## Antes de privar este repositório

- Passos 1 a 4 feitos e conferidos.
- O Pages continua publicando o redirecionamento enquanto os tokens antigos valem (30 dias o de proposta).
  Repositório privado só mantém o Pages em plano pago da organização: confirmar antes.
- O `publicar_base.py` do worker do SIOP continua funcionando (tem token).
