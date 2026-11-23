import { test } from "node:test";
import assert from "node:assert/strict";
import { dictionary, MessageKey, setLocale, t, tierLabel } from "../i18n";
import { acceptsImages, applyImageFloor, accessModeOf, accessSettings, accessTarget, turnSandboxPolicy, classify, decide, escalationSignals, maxTier, nextTier, normalizeTierKeys, resolveTier, planInstructions, signalsForTurn, recordSubagentUsage, subagentEvent, subagentSetup, toSubagentChoice, combineUsage, usageDelta, toTierName, trackCommand, RouterConfig, ModelInfo, DecideInput, TurnStats } from "../router";

const config: RouterConfig = {
  tiers: {
    simple: { model: "gpt-6-luna", effort: "low" },
    medium: { model: "gpt-6.1-sol", effort: "medium" },
    complex: { model: "gpt-6-astra", effort: "high" },
  },
  thresholds: { medium: 2, complex: 5 },
  extraComplexKeywords: [],
  extraSimpleKeywords: [],
};

// Os testes abaixo conferem os textos em português; os de idioma ficam no fim do arquivo.
setLocale("pt");

test("pedidos simples vão para o nível simples", () => {
  for (const p of [
    "o que é um closure?",
    "explique esta função",
    "renomeie a variável x para total",
    "adicione um comentário nesta linha",
    "corrija o typo no README",
  ]) {
    assert.equal(classify(p, config).tier, "simple", p);
  }
});

test("pedidos de complexidade média", () => {
  for (const p of [
    "implemente um endpoint de upload no server.ts",
    "investigue por que o teste de login está flaky",
    "refatore a função parseConfig para aceitar YAML",
  ]) {
    assert.equal(classify(p, config).tier, "medium", p);
  }
});

test("pedidos complexos vão para o nível complexo", () => {
  for (const p of [
    "redesenhe a arquitetura do módulo de pagamentos e migre o banco para Postgres",
    "existe uma race condition no worker; investigue a causa raiz e corrija",
    "crie do zero um sistema completo de autenticação com testes",
    "refatore auth.ts, user.ts, session.ts, db.ts e routes.ts para usar injeção de dependência",
  ]) {
    assert.equal(classify(p, config).tier, "complex", p);
  }
});

test("lista com várias etapas aumenta a pontuação", () => {
  const p = "faça isto:\n1. a\n2. b\n3. c\n4. d\n5. e";
  const r = classify(p, config);
  assert.ok(r.reasons.some((x) => x.includes("etapas")));
  assert.ok(r.score >= 3);
});

test("stack trace colado conta como depuração", () => {
  const p = "deu isso:\nTraceback (most recent call last):\n  File \"a.py\", line 1\nValueError";
  assert.ok(classify(p, config).reasons.some((x) => x.includes("stack trace")));
});

test("seleção grande no editor aumenta a pontuação", () => {
  assert.ok(classify("melhore isto", config, { selectionLines: 300 }).score >= 2);
});

test("palavras-chave extras da configuração", () => {
  const c = { ...config, extraComplexKeywords: ["kubernetes"] };
  assert.equal(classify("ajuste o kubernetes", c).score >= 3, true);
});

test("nextTier sobe um nível e para no topo", () => {
  assert.equal(nextTier("simple"), "medium");
  assert.equal(nextTier("medium"), "complex");
  assert.equal(nextTier("complex"), undefined);
});

test("resolveTier troca modelo indisponível e esforço não suportado", () => {
  const models: ModelInfo[] = [
    { id: "gpt-6.1-sol", isDefault: true, defaultReasoningEffort: "low", supportedReasoningEfforts: ["low", "medium", "high"] },
    { id: "gpt-6-luna", isDefault: false, defaultReasoningEffort: "medium", supportedReasoningEfforts: ["low", "medium"] },
  ];
  assert.deepEqual(resolveTier({ model: "gpt-6-luna", effort: "low" }, models), { model: "gpt-6-luna", effort: "low", notes: [] });
  const r1 = resolveTier({ model: "nao-existe", effort: "high" }, models);
  assert.equal(r1.model, "gpt-6.1-sol");
  assert.equal(r1.effort, "high");
  const r2 = resolveTier({ model: "gpt-6-luna", effort: "ultra" }, models);
  assert.equal(r2.effort, "medium");
  assert.equal(r2.notes.length, 1);
});

// ---------- Decisão por conversa e sinais ----------

const base: DecideInput = {
  override: "auto",
  floor: "simple",
  floorReasons: [],
  planWhen: "complex",
  executor: "medium",
};
const cls = (tier: "simple" | "medium" | "complex") => ({ tier, score: 0, reasons: ["r"] });

test("maxTier escolhe o maior nível", () => {
  assert.equal(maxTier("simple", "medium"), "medium");
  assert.equal(maxTier("complex", "medium"), "complex");
});

test("o nível da conversa não desce: pedido simples numa conversa média fica médio", () => {
  const d = decide({ ...base, classified: cls("simple"), floor: "medium", floorReasons: ["o pedido falhou"] });
  assert.equal(d.tier, "medium");
  assert.equal(d.plan, false);
  assert.ok(d.reasons.some((r) => r.includes("mantido em média") && r.includes("o pedido falhou")));
});

test("o nível sobe quando o pedido é mais complexo que a conversa", () => {
  assert.equal(decide({ ...base, classified: cls("medium") }).tier, "medium");
});

test("pedido complexo dispara planejar → executar com o executor", () => {
  const d = decide({ ...base, classified: cls("complex") });
  assert.equal(d.plan, true);
  assert.equal(d.tier, "medium");
});

test("planejar desligado: pedido complexo vai direto ao nível complexo", () => {
  const d = decide({ ...base, classified: cls("complex"), planWhen: "never" });
  assert.equal(d.plan, false);
  assert.equal(d.tier, "complex");
});

test("piso complexo não dispara o planejamento sozinho", () => {
  const d = decide({ ...base, classified: cls("simple"), floor: "complex" });
  assert.equal(d.plan, false);
  assert.equal(d.tier, "complex");
});

test("executor nunca fica abaixo do piso da conversa", () => {
  const d = decide({ ...base, classified: cls("complex"), floor: "complex" });
  assert.equal(d.plan, true);
  assert.equal(d.tier, "complex");
});

test("nível forçado é respeitado e avisa quando fica abaixo da conversa", () => {
  const d = decide({ ...base, override: "simple", floor: "medium" });
  assert.equal(d.tier, "simple");
  assert.equal(d.auto, false);
  assert.ok(d.reasons.some((r) => r.includes("abaixo do nível da conversa")));
});

test("modo planejar escolhido manualmente", () => {
  const d = decide({ ...base, override: "plan" });
  assert.equal(d.plan, true);
  assert.equal(d.tier, "medium");
});

test("sinais: nada de errado mantém o nível", () => {
  const cfg = { failedCommands: 2, filesChanged: 8 };
  assert.deepEqual(escalationSignals({ status: "completed", failedCommands: 1, failedFileChanges: 0, filesChanged: 3 }, cfg), []);
});

test("sinais: falha, comandos com erro e muitos arquivos sobem o nível", () => {
  const cfg = { failedCommands: 2, filesChanged: 8 };
  assert.deepEqual(escalationSignals({ status: "failed", failedCommands: 0, failedFileChanges: 0, filesChanged: 0 }, cfg), ["o pedido falhou"]);
  assert.equal(escalationSignals({ status: "completed", failedCommands: 2, failedFileChanges: 0, filesChanged: 0 }, cfg).length, 1);
  assert.equal(escalationSignals({ status: "completed", failedCommands: 0, failedFileChanges: 1, filesChanged: 0 }, cfg).length, 1);
  assert.equal(escalationSignals({ status: "completed", failedCommands: 0, failedFileChanges: 0, filesChanged: 9 }, cfg).length, 1);
});

test("sinais: limite 0 desliga o sinal", () => {
  const cfg = { failedCommands: 0, filesChanged: 0 };
  assert.deepEqual(escalationSignals({ status: "completed", failedCommands: 9, failedFileChanges: 0, filesChanged: 99 }, cfg), []);
});

test("pedido interrompido não sobe o nível", () => {
  const cfg = { failedCommands: 2, filesChanged: 8 };
  assert.deepEqual(escalationSignals({ status: "interrupted", failedCommands: 0, failedFileChanges: 0, filesChanged: 0 }, cfg), []);
});

test("erros resolvidos no meio do pedido não contam (caso real: rg sem resultado e depois sucesso)", () => {
  const stats: TurnStats = { status: "inProgress", failedCommands: 0, failedFileChanges: 0, filesChanged: 0 };
  // Sequência do registro real: Get-ChildItem ok, rg exit 1, Get-ChildItem exit 1, Get-ChildItem ok, python ok.
  for (const failed of [false, true, true, false, false]) trackCommand(stats, failed);
  stats.status = "completed";
  assert.equal(stats.failedCommands, 0);
  assert.deepEqual(escalationSignals(stats, { failedCommands: 2, filesChanged: 8 }), []);
});

test("executar um plano: muitos arquivos não sobe o nível, mas falha e erros sobem (caso real: 12 arquivos)", () => {
  const cfg = signalsForTurn({ failedCommands: 2, filesChanged: 8 }, "execute");
  assert.deepEqual(escalationSignals({ status: "completed", failedCommands: 0, failedFileChanges: 0, filesChanged: 12 }, cfg), []);
  assert.equal(escalationSignals({ status: "completed", failedCommands: 2, failedFileChanges: 0, filesChanged: 12 }, cfg).length, 1);
  assert.deepEqual(escalationSignals({ status: "failed", failedCommands: 0, failedFileChanges: 0, filesChanged: 0 }, cfg), ["o pedido falhou"]);
  assert.equal(escalationSignals({ status: "completed", failedCommands: 0, failedFileChanges: 0, filesChanged: 12 }, signalsForTurn({ failedCommands: 2, filesChanged: 8 }, "normal")).length, 1);
});

test("terminar com erros seguidos sobe o nível", () => {
  const stats: TurnStats = { status: "inProgress", failedCommands: 0, failedFileChanges: 0, filesChanged: 0 };
  for (const failed of [false, true, true]) trackCommand(stats, failed);
  stats.status = "completed";
  assert.equal(stats.failedCommands, 2);
  assert.equal(escalationSignals(stats, { failedCommands: 2, filesChanged: 8 }).length, 1);
});

// ---------- Idiomas e nomes antigos ----------

test("inglês: motivos, sinais e avisos saem em inglês", () => {
  setLocale("en");
  try {
    assert.ok(classify("explain this function", config).reasons.some((r) => r.startsWith("explanation")));
    const d = decide({ ...base, classified: cls("simple"), floor: "medium", floorReasons: [] });
    assert.ok(d.reasons.some((r) => r.includes("kept at medium by the conversation")));
    assert.deepEqual(escalationSignals({ status: "failed", failedCommands: 0, failedFileChanges: 0, filesChanged: 0 }, { failedCommands: 2, filesChanged: 8 }), ["the request failed"]);
    const models: ModelInfo[] = [{ id: "a", isDefault: true, defaultReasoningEffort: "low", supportedReasoningEfforts: ["low"] }];
    assert.equal(resolveTier({ model: "x", effort: "low" }, models).notes[0], 'model "x" not available, using "a"');
  } finally {
    setLocale("pt");
  }
});

test("português: nomes dos níveis traduzidos", () => {
  const d = decide({ ...base, classified: cls("simple"), floor: "complex", floorReasons: [] });
  assert.ok(d.reasons.some((r) => r.includes("mantido em complexa pela conversa")));
});

test("dicionários: inglês e português têm as mesmas chaves e os mesmos parâmetros", async () => {
  setLocale("en");
  const keys = Object.keys(dictionary()) as MessageKey[];
  assert.ok(keys.length > 100);
  for (const key of keys) {
    setLocale("en");
    const en = (t(key).match(/\{\w+\}/g) ?? []).sort();
    setLocale("pt");
    const pt = (t(key).match(/\{\w+\}/g) ?? []).sort();
    assert.deepEqual(pt, en, key);
  }
});

test("nomes antigos dos níveis (simples, media, complexa) continuam valendo", () => {
  assert.equal(toTierName("simples"), "simple");
  assert.equal(toTierName("media"), "medium");
  assert.equal(toTierName("média"), "medium");
  assert.equal(toTierName("complexa"), "complex");
  assert.equal(toTierName("Medium"), "medium");
  assert.equal(toTierName("outro"), undefined);
  assert.deepEqual(normalizeTierKeys({ simples: 1, media: 2, complexa: 3, lixo: 4 }), { simple: 1, medium: 2, complex: 3 });
});

// ---------- Subagentes ----------

const accountModels: ModelInfo[] = [
  { id: "gpt-6.1-sol", isDefault: true, defaultReasoningEffort: "low", supportedReasoningEfforts: ["low", "medium", "high"] },
  { id: "gpt-6-luna", isDefault: false, defaultReasoningEffort: "medium", supportedReasoningEfforts: ["low", "medium"] },
];

test("subagentes usam o modelo do nível escolhido", () => {
  const s = subagentSetup("simple", config.tiers, accountModels);
  assert.deepEqual(s.config, { agents: { default_subagent_model: "gpt-6-luna", default_subagent_reasoning_effort: "low" } });
  assert.equal(s.model, "gpt-6-luna");
  assert.equal(s.effort, "low");
});

test("inherit não envia configuração de subagentes", () => {
  assert.deepEqual(subagentSetup("inherit", config.tiers, accountModels), { notes: [] });
});

test("modelo inexistente para subagentes cai no padrão da conta", () => {
  const s = subagentSetup("simple", { ...config.tiers, simple: { model: "gpt-inexistente", effort: "low" } }, accountModels);
  assert.equal(s.config?.agents.default_subagent_model, "gpt-6.1-sol");
  assert.equal(s.notes.length, 1);
});

test("esforço que o modelo dos subagentes não suporta cai no padrão do modelo", () => {
  const s = subagentSetup("simple", { ...config.tiers, simple: { model: "gpt-6-luna", effort: "xhigh" } }, accountModels);
  assert.equal(s.config?.agents.default_subagent_reasoning_effort, "medium");
  assert.equal(s.notes.length, 1);
});

test("o chip de acesso grava onde a configuração está definida", () => {
  assert.equal(accessTarget({}), "global");
  assert.equal(accessTarget({ globalValue: "read-only" }), "global");
  assert.equal(accessTarget({ workspaceValue: "read-only" }), "workspace");
  assert.equal(accessTarget({ globalValue: "x", workspaceValue: "y", workspaceFolderValue: "z" }), "workspaceFolder");
});

test("toSubagentChoice aceita inherit, nomes antigos e cai em simple", () => {
  assert.equal(toSubagentChoice("inherit"), "inherit");
  assert.equal(toSubagentChoice("complexa"), "complex");
  assert.equal(toSubagentChoice("medium"), "medium");
  assert.equal(toSubagentChoice(undefined), "simple");
  assert.equal(toSubagentChoice("xyz"), "simple");
});

test("usageDelta conta só o gasto desde o início do pedido", () => {
  const start = { inputTokens: 100, cachedInputTokens: 50, totalTokens: 120 };
  const end = { inputTokens: 300, cachedInputTokens: 200, totalTokens: 340 };
  assert.deepEqual(usageDelta(start, end, 2), { total: 220, input: 200, cached: 150, calls: 2 });
  assert.deepEqual(usageDelta(undefined, end, 1), { total: 340, input: 300, cached: 200, calls: 1 });
  assert.deepEqual(usageDelta(start, undefined, 0), { total: 0, input: 0, cached: 0, calls: 0 });
});

test("combineUsage soma subagentes e separa a parte deles", () => {
  const main = { total: 48000, input: 47900, cached: 44000, calls: 3 };
  const sub = { total: 62000, input: 61800, cached: 28700, calls: 3 };
  // O cache mostrado é o da conversa principal: o subagente começa sem cache e ficaria misturado.
  assert.deepEqual(combineUsage(main, [sub]), { total: 110000, calls: 6, cachedPct: 92, sub: { total: 62000, calls: 3 } });
  assert.deepEqual(combineUsage(main, []), { total: 48000, calls: 3, cachedPct: 92 });
  assert.equal(combineUsage({ total: 0, input: 0, cached: 0, calls: 0 }, []).cachedPct, 0);
});

test("eventos de outra conversa durante o pedido são do subagente", () => {
  assert.equal(subagentEvent("thread/tokenUsage/updated", "child", "main", true), "usage");
  assert.equal(subagentEvent("thread/status/changed", "child", "main", true, "active"), "active");
  assert.equal(subagentEvent("thread/status/changed", "child", "main", true, "idle"), "ignore");
  assert.equal(subagentEvent("turn/completed", "child", "main", true), "ignore");
  assert.equal(subagentEvent("item/completed", "child", "main", true), "ignore");
  // Fora de um pedido, o uso ainda atualiza a base do subagente (ver recordSubagentUsage); a atividade não aparece.
  assert.equal(subagentEvent("thread/tokenUsage/updated", "child", "main", false), "usage");
  assert.equal(subagentEvent("thread/status/changed", "child", "main", false, "active"), "ignore");
  assert.equal(subagentEvent("turn/completed", "main", "main", true), "main");
  assert.equal(subagentEvent("error", undefined, "main", true), "main");
});

test("sem conversa atual (depois de Nova conversa), eventos de conversas antigas não aparecem", () => {
  assert.equal(subagentEvent("item/completed", "x", undefined, false), "ignore");
  assert.equal(subagentEvent("item/agentMessage/delta", "x", undefined, true), "ignore");
  // Eventos sem conversa (conta, login) continuam chegando.
  assert.equal(subagentEvent("account/updated", undefined, undefined, false), "main");
});

test("planejamento com explorador pede um subagente", () => {
  setLocale("pt");
  assert.equal(planInstructions(), t("prompt.plan"));
  assert.ok(planInstructions(true).startsWith(t("prompt.plan")));
  assert.match(planInstructions(true), /subagente/);
  setLocale("en");
  assert.match(planInstructions(true), /subagent/);
  setLocale("pt");
});

test("conversa abandonada (nova conversa durante um pedido) não conta como subagente", () => {
  const retired = new Set(["old", "old-child"]);
  assert.equal(subagentEvent("thread/tokenUsage/updated", "old", "new", true, undefined, retired), "ignore");
  assert.equal(subagentEvent("thread/status/changed", "old-child", "new", true, "active", retired), "ignore");
  assert.equal(subagentEvent("thread/tokenUsage/updated", "child", "new", true, undefined, retired), "usage");
  // Entre "nova conversa" e o próximo pedido ainda não há conversa atual: o fim da antiga não pode passar como principal.
  assert.equal(subagentEvent("turn/completed", "old", undefined, false, undefined, retired), "ignore");
});

test("uso de subagente entre pedidos só atualiza a base, sem ir para o pedido seguinte", () => {
  const children = new Map<string, { inputTokens: number; cachedInputTokens: number; totalTokens: number }>();
  const t1 = { inputTokens: 100, cachedInputTokens: 0, totalTokens: 110 };
  const late = { inputTokens: 300, cachedInputTokens: 100, totalTokens: 320 };
  const t3 = { inputTokens: 500, cachedInputTokens: 300, totalTokens: 530 };
  // Pedido 1: o subagente aparece e gasta.
  const turn1 = { childStart: new Map(), childCalls: new Map<string, number>() };
  recordSubagentUsage(children, turn1, "c", t1);
  assert.equal(turn1.childStart.get("c"), undefined);
  assert.equal(turn1.childCalls.get("c"), 1);
  // Entre pedidos: uso atrasado só move a base.
  recordSubagentUsage(children, undefined, "c", late);
  assert.deepEqual(children.get("c"), late);
  // Pedido 2: começa da base atualizada e conta só o que gastou nele.
  const turn2 = { childStart: new Map(children), childCalls: new Map<string, number>() };
  recordSubagentUsage(children, turn2, "c", t3);
  assert.deepEqual(usageDelta(turn2.childStart.get("c"), children.get("c"), turn2.childCalls.get("c") ?? 0), { total: 210, input: 200, cached: 200, calls: 1 });
});

// ---------- Modos de acesso ----------

test("modos de acesso a partir das configurações", () => {
  assert.equal(accessModeOf("read-only", "on-request"), "readOnly");
  assert.equal(accessModeOf("workspace-write", "on-request"), "ask");
  assert.equal(accessModeOf("danger-full-access", "never"), "full");
  assert.equal(accessModeOf("workspace-write", "never"), "custom");
  assert.equal(accessModeOf("read-only", "untrusted"), "custom");
});

test("accessSettings é o inverso de accessModeOf", () => {
  for (const m of ["readOnly", "ask", "full"] as const) {
    const s = accessSettings(m);
    assert.equal(accessModeOf(s.sandbox, s.approvalPolicy), m);
  }
});

test("sandbox de cada turno vem da configuração sandbox", () => {
  const ws = { type: "workspaceWrite", writableRoots: ["C:/x"] };
  assert.deepEqual(turnSandboxPolicy("read-only", ws, false), { type: "readOnly" });
  assert.deepEqual(turnSandboxPolicy("workspace-write", ws, false), ws);
  assert.deepEqual(turnSandboxPolicy("workspace-write", { type: "readOnly" }, false), { type: "workspaceWrite" });
  assert.deepEqual(turnSandboxPolicy("danger-full-access", ws, false), { type: "dangerFullAccess" });
  assert.deepEqual(turnSandboxPolicy("danger-full-access", ws, true), { type: "readOnly" });
  assert.deepEqual(turnSandboxPolicy("outro", ws, false), ws);
});

test("sem escrita liberada (Windows sem sandbox), pedir aprovação fica só leitura", () => {
  const ro = { type: "readOnly" };
  assert.deepEqual(turnSandboxPolicy("workspace-write", ro, false, false), { type: "readOnly" });
  assert.deepEqual(turnSandboxPolicy("danger-full-access", ro, false, false), { type: "dangerFullAccess" });
});

test("combinação personalizada segue o sandbox atual das configurações", () => {
  // Conversa começou em acesso total; nas configurações o sandbox virou só leitura com approval untrusted.
  assert.equal(accessModeOf("read-only", "untrusted"), "custom");
  assert.deepEqual(turnSandboxPolicy("read-only", { type: "dangerFullAccess" }, false), { type: "readOnly" });
});

test("singular e plural das chamadas na linha de uso", () => {
  setLocale("en");
  assert.equal(t("ui.calls.one", { n: 1 }), "1 model call");
  assert.equal(t("ui.calls.other", { n: 4 }), "4 model calls");
  assert.equal(t("ui.subCalls.one", { n: 1 }), "1 call");
  assert.equal(t("ui.subCalls.other", { n: 3 }), "3 calls");
  assert.ok(!t("ui.usage").includes("model calls"));
  setLocale("pt");
  assert.equal(t("ui.calls.one", { n: 1 }), "1 chamada ao modelo");
  assert.equal(t("ui.calls.other", { n: 4 }), "4 chamadas ao modelo");
  assert.equal(t("ui.subCalls.one", { n: 1 }), "1 chamada");
  assert.equal(t("ui.subCalls.other", { n: 3 }), "3 chamadas");
  assert.ok(!t("ui.usageSubagents").includes("chamadas"));
});

test("com imagem, o automático sobe ao mínimo e o forçado só ganha uma nota", () => {
  const up = applyImageFloor({ tier: "simple", auto: true, plan: false, reasons: [] }, "medium");
  assert.equal(up.tier, "medium");
  assert.ok(up.reasons.includes(t("reason.image")));
  const high = applyImageFloor({ tier: "complex", auto: true, plan: false, reasons: [] }, "medium");
  assert.equal(high.tier, "complex");
  assert.equal(high.reasons.length, 0);
  const forced = applyImageFloor({ tier: "simple", auto: false, plan: false, reasons: [] }, "medium");
  assert.equal(forced.tier, "simple");
  assert.ok(forced.reasons.includes(t("decide.imageBelowMin", { tier: tierLabel("medium") })));
  assert.equal(applyImageFloor({ tier: "simple", auto: true, plan: true, reasons: [] }, "medium").tier, "medium");
});

test("modelo aceita imagem pelo inputModalities (sem a informação, aceita)", () => {
  const base = { id: "m", isDefault: false, defaultReasoningEffort: "low", supportedReasoningEfforts: ["low"] };
  assert.equal(acceptsImages({ ...base, inputModalities: ["text"] }), false);
  assert.equal(acceptsImages({ ...base, inputModalities: ["text", "image"] }), true);
  assert.equal(acceptsImages(base), true);
  assert.equal(acceptsImages(undefined), true);
});
