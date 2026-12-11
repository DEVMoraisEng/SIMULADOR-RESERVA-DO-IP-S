/* r98 (10/12/2026, dono): pós-chaves proporcional ao preço (R$ 788,33 na unidade de R$ 305.000); o aumento sai das
   parcelas pré-chaves; sinal e balões não mudam; em 48x a 1ª parte fica R$ 121,10 abaixo da conta anterior.
   Valores conferidos com o dash "Fluxo proposto" aprovado pelo dono. Roda com: node --test testes/*.test.mjs */
import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import vm from "node:vm";

const ctx = {};
vm.createContext(ctx);
vm.runInContext(fs.readFileSync(new URL("../fluxo-calc.js", import.meta.url), "utf8"), ctx);
const base = { financiado: 244800, fgts: 0, subsidio: 0, informado: 0, nSinal: 1, ano: 2026, mes: 12, primeira: "2026-12" };
const g = (preco, prazoEntrada) => ctx.fpcGerar({ ...base, preco, prazoEntrada });
const linha = (r, tipo, i = 0) => r.fluxo.filter((x) => x[3] === tipo)[i];
const soma = (r) => Math.round(r.fluxo.reduce((s, x) => s + x[1] * ctx.fpcQtd(x[0]), 0) * 100) / 100;

test("315 mil em 47 meses: 1ª parte 1.050,00, 2ª parte 471,24, pós 814,18", () => {
  const r = g(315000, 48);
  assert.equal(linha(r, "obra", 0)[1], 1050);
  assert.ok(Math.abs(linha(r, "obra", 1)[1] - 471.24) <= 0.01, String(linha(r, "obra", 1)[1]));
  assert.equal(linha(r, "pos")[1], 814.18);
  assert.equal(r.sinalMinimo, 12234.36, "sinal igual ao de antes");
  assert.equal(linha(r, "balao", 0)[1], 12482.62, "balão de dez/27 igual ao de antes");
  assert.equal(soma(r), 70200, "fecha a entrada");
});

test("345 mil em 35 meses: o aumento do pós sai das pré-chaves", () => {
  const r = g(345000, 36);
  assert.equal(linha(r, "pos")[1], 891.72);
  assert.ok(Math.abs(linha(r, "obra", 0)[1] - 2123.05) <= 0.01, String(linha(r, "obra", 0)[1]));
  assert.ok(Math.abs(linha(r, "obra", 1)[1] - 746.77) <= 0.01, String(linha(r, "obra", 1)[1]));
  assert.equal(r.sinalMinimo, 17237.64);
  assert.equal(soma(r), 100200);
});

test("23 meses não tem pós-chaves: fluxo igual ao de antes", () => {
  const r = g(345000, 24);
  assert.equal(linha(r, "obra", 0)[1], 2522.98);
  assert.equal(linha(r, "obra", 1)[1], 887.44);
  assert.equal(soma(r), 100200);
});

test("305 mil em 35 meses: é a referência, nada muda", () => {
  const r = g(305000, 36);
  assert.equal(linha(r, "pos")[1], 788.33);
  assert.equal(linha(r, "obra", 0)[1], 1221.92);
  assert.equal(soma(r), 60200);
});

test("a proposta.html tem a mesma conta do fluxo-calc.js", () => {
  const html = fs.readFileSync(new URL("../proposta.html", import.meta.url), "utf8");
  assert.match(html, /FPC_POS_REF_PRECO = 305000, FPC_RED_1A_48 = 121\.10/);
  assert.match(html, /aumentoPos = Math\.min\(tpos \* precoN \/ FPC_POS_REF_PRECO - tpos, preAntes\)/);
});
