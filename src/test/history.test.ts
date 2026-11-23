import { test } from "node:test";
import assert from "node:assert/strict";
import { dictionaryFor, setLocale } from "../i18n";
import { planInstructions, Tier, TierName } from "../router";
import { cleanUserText, folderName, pendingResumeFor, relativeDate, samePath, threadTitle, tierForModel, turnsToEntries } from "../history";

setLocale("pt");

const tiers: Record<TierName, Tier> = {
  simple: { model: "gpt-6-luna", effort: "low" },
  medium: { model: "gpt-6.1-sol", effort: "medium" },
  complex: { model: "gpt-6-astra", effort: "high" },
};

test("nível da conversa retomada pelo último modelo usado", () => {
  assert.equal(tierForModel("gpt-6-astra", tiers), "complex");
  assert.equal(tierForModel("gpt-6-luna", tiers), "simple");
  assert.equal(tierForModel("gpt-x", tiers), undefined);
  assert.equal(tierForModel(null, tiers), undefined);
  const same = { ...tiers, simple: { model: "m", effort: "low" }, medium: { model: "m", effort: "high" } };
  assert.equal(tierForModel("m", same), "medium");
});

test("título da conversa: nome, primeira linha da prévia ou sem título", () => {
  assert.equal(threadTitle({ name: "Meu título", preview: "x" }), "Meu título");
  assert.equal(threadTitle({ name: null, preview: "linha 1\nlinha 2" }), "linha 1");
  const long = threadTitle({ preview: "a".repeat(100) });
  assert.equal(long.length, 80);
  assert.ok(long.endsWith("…"));
  assert.equal(threadTitle({}), "(sem título)");
});

test("data relativa: hoje, ontem ou dia e hora", () => {
  const now = new Date(2026, 10, 22, 18, 0);
  const at = (d: number, h: number, m: number) => new Date(2026, 10, d, h, m).getTime() / 1000;
  assert.equal(relativeDate(at(22, 17, 58), now), "hoje 17:58");
  assert.equal(relativeDate(at(21, 9, 5), now), "ontem 09:05");
  assert.equal(relativeDate(at(20, 14, 30), now), "20/11 14:30");
});

test("fala da pessoa sem as instruções que a extensão anexa, nas duas línguas", () => {
  const en = dictionaryFor("en");
  assert.deepEqual(cleanUserText("rode os testes"), { kind: "user", text: "rode os testes" });
  assert.deepEqual(cleanUserText("refatore x" + planInstructions(false)), { kind: "user", text: "refatore x" });
  assert.deepEqual(cleanUserText("refatore x" + planInstructions(true)), { kind: "user", text: "refatore x" });
  assert.deepEqual(cleanUserText("refatore x" + en["prompt.plan"]), { kind: "user", text: "refatore x" });
  assert.deepEqual(cleanUserText("refatore x" + en["prompt.plan"] + en["prompt.planExplorer"]), { kind: "user", text: "refatore x" });
  assert.deepEqual(cleanUserText("explique isto\n\nTrecho selecionado (a.ts:1-3):\n```\ncode\n```"), { kind: "user", text: "explique isto" });
  assert.deepEqual(cleanUserText("explique isto\n\nSelected code (a.ts:1-3):\n```\ncode\n```"), { kind: "user", text: "explique isto" });
  assert.deepEqual(cleanUserText(en["prompt.continuation"] + "\n\n$ npm test"), { kind: "system", text: "Comando em segundo plano terminou" });
  assert.deepEqual(cleanUserText(dictionaryFor("pt")["prompt.execute"]), { kind: "system", text: "Executando o plano" });
  assert.equal(cleanUserText("   "), undefined);
  // Só o último bloco é o trecho anexado pela extensão: o texto da pessoa pode citar a mesma frase antes.
  const quoted = "por que aparece\n\nTrecho selecionado (x) no log?";
  assert.deepEqual(cleanUserText(quoted + "\n\nTrecho selecionado (a.ts:1):\n```\nc\n```"), { kind: "user", text: quoted });
});

test("pedidos do Codex (mais novo primeiro) viram mensagens em ordem", () => {
  const turns = [
    { items: [{ type: "userMessage", content: [{ type: "text", text: "B" }] }, { type: "agentMessage", text: "rb" }] },
    { items: [{ type: "userMessage", content: [{ type: "text", text: "A" }] }, { type: "agentMessage", text: "ra" }, { type: "agentMessage", text: "" }] },
    { items: [] },
    {},
  ];
  assert.deepEqual(turnsToEntries(turns), [
    { kind: "user", text: "A" },
    { kind: "agent", text: "ra" },
    { kind: "user", text: "B" },
    { kind: "agent", text: "rb" },
  ]);
});

test("pedido interrompido sem resposta aparece como interrompido", () => {
  const turns = [
    { status: "completed", items: [{ type: "userMessage", content: [{ type: "text", text: "B" }] }, { type: "agentMessage", text: "rb" }] },
    { status: "interrupted", items: [{ type: "userMessage", content: [{ type: "text", text: "A" }] }] },
  ];
  assert.deepEqual(turnsToEntries(turns), [
    { kind: "user", text: "A" },
    { kind: "system", text: "Pedido interrompido" },
    { kind: "user", text: "B" },
    { kind: "agent", text: "rb" },
  ]);
  // Interrompido mas com resposta parcial: mostra a resposta, sem a linha extra.
  const partial = [{ status: "interrupted", items: [{ type: "userMessage", content: [{ type: "text", text: "C" }] }, { type: "agentMessage", text: "rc" }] }];
  assert.deepEqual(turnsToEntries(partial), [{ kind: "user", text: "C" }, { kind: "agent", text: "rc" }]);
});

test("mesma pasta: maiúsculas e barra no fim não importam no Windows", () => {
  assert.equal(samePath("c:\\repos\\teste\\rag", "C:\\Repos\\teste\\rag\\", "win32"), true);
  assert.equal(samePath("c:\\repos\\teste\\rag", "c:\\repos\\teste\\rag-exp-a", "win32"), false);
  assert.equal(samePath("/home/a/Proj", "/home/a/proj", "linux"), false);
  assert.equal(samePath("/home/a/proj/", "/home/a/proj", "linux"), true);
  assert.equal(samePath(undefined, "/x", "linux"), false);
});

test("nome da pasta para a lista com todas as pastas", () => {
  assert.equal(folderName("c:\\repos\\teste\\rag-exp-a"), "rag-exp-a");
  assert.equal(folderName("/home/a/proj/"), "proj");
  assert.equal(folderName(""), "");
});

test("retomada pedida por outra janela: só na pasta certa e por 2 minutos", () => {
  const now = 1_000_000;
  const pending = { threadId: "t1", cwd: "C:\\repos\\rag", title: "x", at: now - 60_000 };
  assert.equal(pendingResumeFor(pending, "c:\\repos\\rag", now, "win32"), "t1");
  assert.equal(pendingResumeFor(pending, "c:\\repos\\outro", now, "win32"), undefined);
  assert.equal(pendingResumeFor({ ...pending, at: now - 130_000 }, "c:\\repos\\rag", now, "win32"), undefined);
  assert.equal(pendingResumeFor(undefined, "c:\\repos\\rag", now, "win32"), undefined);
  assert.equal(pendingResumeFor(pending, undefined, now, "win32"), undefined);
});

test("pedidos com anexo mostram 📎 no histórico", () => {
  const turns = [
    {
      status: "completed",
      items: [{ type: "userMessage", content: [{ type: "text", text: "veja" }, { type: "image", url: "data:x" }, { type: "mention", name: "c.pdf", path: "p" }] }],
    },
  ];
  assert.deepEqual(turnsToEntries(turns), [{ kind: "user", text: "veja\n📎 imagem\n📎 c.pdf" }]);
  const only = [
    { status: "completed", items: [{ type: "userMessage", content: [{ type: "text", text: dictionaryFor("en")["prompt.attachmentsOnly"] }, { type: "localImage", path: "p" }] }] },
  ];
  assert.deepEqual(turnsToEntries(only), [{ kind: "user", text: "📎 imagem" }]);
});

test("o texto padrão só some quando o pedido tinha anexo", () => {
  const plain = [{ status: "completed", items: [{ type: "userMessage", content: [{ type: "text", text: dictionaryFor("en")["prompt.attachmentsOnly"] }] }] }];
  assert.deepEqual(turnsToEntries(plain), [{ kind: "user", text: dictionaryFor("en")["prompt.attachmentsOnly"] }]);
});
