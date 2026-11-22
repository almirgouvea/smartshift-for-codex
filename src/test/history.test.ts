import { test } from "node:test";
import assert from "node:assert/strict";
import { dictionaryFor, setLocale } from "../i18n";
import { planInstructions, Tier, TierName } from "../router";
import { cleanUserText, relativeDate, threadTitle, tierForModel, turnsToEntries } from "../history";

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
