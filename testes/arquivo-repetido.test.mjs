/* 15/12/2026 (Morais): o mesmo arquivo não entra duas vezes; só o comprovante de endereço repete entre pessoas.
   Roda com: node --test testes/*.test.mjs */
import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import vm from "node:vm";

const codigo = fs.readFileSync(new URL("../arquivo-repetido.js", import.meta.url), "utf8");
const ctx = { crypto: globalThis.crypto, WeakMap, Promise, Uint8Array };
ctx.globalThis = ctx;
vm.createContext(ctx);
vm.runInContext(codigo, ctx);
const A = ctx.ArquivoRepetido;
const arq = (nome, txt) => new File([txt], nome);

test("mesmo conteúdo em documentos diferentes é recusado, mesmo com outro nome", async () => {
  const cnh = arq("cnh.pdf", "CNH-123"), copia = arq("rg.pdf", "CNH-123");
  const ps = await A.conferir([{ rotulo: "Documento do comprador 1", arquivo: cnh }, { rotulo: "Documento do cônjuge", arquivo: copia }]);
  assert.equal(ps.length, 1);
  assert.deepEqual([...ps[0].rotulos], ["Documento do comprador 1", "Documento do cônjuge"]);
  assert.match(A.mensagem(ps), /cnh\.pdf/);
});

test("comprovante de endereço pode ser o mesmo para pessoas diferentes, um por pessoa", async () => {
  const c1 = arq("conta.pdf", "LUZ"), c2 = arq("conta (1).pdf", "LUZ"), c3 = arq("conta (2).pdf", "LUZ");
  assert.equal((await A.conferir([
    { rotulo: "Comprovante de endereço do comprador 1", arquivo: c1 },
    { rotulo: "Comprovante de endereço do cônjuge", arquivo: c2 },
    { rotulo: "Comprovante de endereco do fiador 1", arquivo: c3 },
  ])).length, 0);
  // duas vezes no comprovante da MESMA pessoa: recusa
  const dup = await A.conferir([{ rotulo: "Comprovante de endereço do cônjuge", arquivo: c1 },
                                { rotulo: "Comprovante de endereço do cônjuge", arquivo: c2 }]);
  assert.equal(dup.length, 1);
  assert.match(A.mensagem(dup), /repetido no mesmo lugar/);
  // comprovante usado como documento de identidade: recusa
  assert.equal((await A.conferir([{ rotulo: "Comprovante de endereço do comprador 1", arquivo: c1 },
                                  { rotulo: "Documento do comprador 1", arquivo: c2 }])).length, 1);
});

test("arquivos diferentes passam; a conferência síncrona espera o cálculo", async () => {
  const l = [{ rotulo: "A", arquivo: arq("a.pdf", "1") }, { rotulo: "A", arquivo: arq("b.pdf", "2") }];
  assert.equal(A.agora(l).pronto, false);
  await A.conferir(l);
  const r = A.agora(l);
  assert.equal(r.pronto, true);
  assert.equal(r.problemas.length, 0);
});
