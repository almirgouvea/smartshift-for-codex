# Subagentes leves: plano de implementação

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** os subagentes do Codex rodam no modelo de um nível configurável (padrão *simples*), o painel soma o custo deles, e uma opção experimental faz o planejador delegar a leitura de arquivos a um explorador leve.

**Architecture:** a lógica nova é pura e fica em `src/router.ts`, testada com `node:test`: a configuração dos subagentes, a soma do uso e a classificação dos eventos de outras conversas. `src/panel.ts` só liga essas funções ao app-server: passa `config` no `thread/start` e trata os eventos dos subagentes. Os textos ficam em `src/i18n.ts` (pt e en), e as opções em `package.json` e `package.nls*.json`.

**Tech Stack:** TypeScript, API do VS Code, `codex app-server` (JSON-RPC por stdio), `node:test`.

**Spec:** `docs/superpowers/specs/2026-11-20-subagentes-leves-design.md`

## Global Constraints

- O formato de `thread/start` que funcionou: `config: { agents: { default_subagent_model: "<id>", default_subagent_reasoning_effort: "<esforço>" } }`, com objeto aninhado. Não usar chaves com ponto.
- `smartShift.subagentTier`: `simple` (padrão) | `medium` | `complex` | `inherit`. Os nomes antigos (`simples`, `media`, `complexa`) são aceitos via `toTierName`.
- `smartShift.planExecute.explorer`: booleano, padrão `false`, marcado como experimental.
- O SmartShift é o único cliente do processo `codex app-server` que ele abre. Por isso, toda conversa com `threadId` diferente da atual, durante um pedido, é tratada como subagente.
- Todo texto visível existe em `en` e `pt`, e o teste de paridade dos dicionários continua passando.
- A versão vai para `1.1.0`. Nada é publicado nas lojas sem a confirmação do usuário.
- Os commits terminam com `Co-Authored-By: Claude Opus 5.5 <noreply@anthropic.com>`.

## Review Focus

1. Um `turn/completed` do subagente não pode encerrar o pedido principal. O painel só sai de "ocupado" com o `turn/completed` da conversa principal. (Teste na Task 2: `subagentEvent` devolve `"ignore"` para `turn/completed` de outra conversa.)
2. Os comandos que falham dentro do subagente não contam nos sinais de escalada da conversa principal. (Task 2: os `item/*` de outra conversa devolvem `"ignore"`.)
3. Um subagente retomado em outro pedido só soma o que gastou neste pedido, não o total acumulado. (Task 2: `usageDelta` com `start` diferente de zero.)
4. Um nível de subagente com um modelo que a conta não tem cai no modelo padrão da conta, e não quebra o `thread/start`. (Task 1: o teste do modelo inexistente.)
5. Uso de outra conversa fora de um pedido em andamento, como um subagente que termina atrasado, é ignorado. Isso evita somar tokens ao pedido errado. (Task 2: `subagentEvent` com `turnActive: false` devolve `"ignore"`.)

---

### Task 1: Configuração dos subagentes

**Files:**
- Modify: `src/router.ts` (depois de `resolveTier`)
- Test: `src/test/router.test.ts`

**Interfaces:**
- Consumes: `resolveTier(tier: Tier, models: ModelInfo[]): ResolvedTier`, `toTierName(value: unknown): TierName | undefined`
- Produces:
  - `export type SubagentChoice = TierName | "inherit";`
  - `export function toSubagentChoice(value: unknown): SubagentChoice` (o padrão é `"simple"`; aceita `"inherit"` e os nomes antigos)
  - `export interface SubagentSetup { config?: { agents: { default_subagent_model: string; default_subagent_reasoning_effort: string } }; model?: string; effort?: string; notes: string[] }`
  - `export function subagentSetup(choice: SubagentChoice, tiers: Record<TierName, Tier>, models: ModelInfo[]): SubagentSetup`

- [ ] **Step 1: Escrever os testes que falham**

```ts
// `models` é local ao teste de resolveTier (linha 81); copie para o topo do arquivo e reaproveite:
const models: ModelInfo[] = [
  { id: "gpt-6.1-sol", isDefault: true, defaultReasoningEffort: "low", supportedReasoningEfforts: ["low", "medium", "high"] },
  { id: "gpt-6-luna", isDefault: false, defaultReasoningEffort: "medium", supportedReasoningEfforts: ["low", "medium"] },
];
test("subagentes usam o modelo do nível escolhido", () => {
  const s = subagentSetup("simple", config.tiers, models);
  assert.deepEqual(s.config, { agents: { default_subagent_model: "gpt-6-luna", default_subagent_reasoning_effort: "low" } });
  assert.equal(s.model, "gpt-6-luna");
});
test("inherit não envia configuração", () => {
  assert.deepEqual(subagentSetup("inherit", config.tiers, models), { notes: [] });
});
test("modelo inexistente para subagentes cai no padrão da conta", () => {
  const s = subagentSetup("simple", { ...config.tiers, simple: { model: "gpt-inexistente", effort: "low" } }, models);
  assert.equal(s.config?.agents.default_subagent_model, "gpt-6.1-sol");
  assert.equal(s.notes.length, 1);
});
test("toSubagentChoice aceita inherit, nomes antigos e cai em simple", () => {
  assert.equal(toSubagentChoice("inherit"), "inherit");
  assert.equal(toSubagentChoice("complexa"), "complex");
  assert.equal(toSubagentChoice(undefined), "simple");
  assert.equal(toSubagentChoice("xyz"), "simple");
});
```

- [ ] **Step 2: Rodar e ver falhar.** `npm test`: falha de compilação, porque `subagentSetup` não existe.
- [ ] **Step 3: Implementar `toSubagentChoice` e `subagentSetup` em `src/router.ts`.** `subagentSetup` chama `resolveTier(tiers[choice], models)` e monta `config` com o modelo e o esforço resolvidos.
- [ ] **Step 4: Rodar `npm test`.** Esperado: todos passam.
- [ ] **Step 5: Commit.** `git commit -m "Subagent model setup from a tier"`

### Task 2: Uso dos subagentes e eventos de outras conversas

**Files:**
- Modify: `src/router.ts` (`TokenTotals` sai de `panel.ts` e vem para cá, exportado)
- Modify: `src/panel.ts:54-58` (remover a interface local e importar a de `router.ts`)
- Test: `src/test/router.test.ts`

**Interfaces:**
- Produces:
  - `export interface TokenTotals { inputTokens: number; cachedInputTokens: number; totalTokens: number }`
  - `export interface UsageDelta { total: number; input: number; cached: number; calls: number }`
  - `export function usageDelta(start: TokenTotals | undefined, end: TokenTotals | undefined, calls: number): UsageDelta`. Sem `end`, devolve tudo zero. Sem `start`, conta a partir de zero.
  - `export interface TurnUsage { total: number; calls: number; cachedPct: number; sub?: { total: number; calls: number } }`
  - `export function combineUsage(main: UsageDelta, subs: UsageDelta[]): TurnUsage`. `cachedPct` arredonda (cache somado / entrada somada) × 100, ou 0 quando a entrada é zero. `sub` só existe quando a soma dos subagentes tem `total > 0`.
  - `export type SubagentEvent = "main" | "usage" | "active" | "ignore";`
  - `export function subagentEvent(method: string, threadId: string | undefined, mainThreadId: string | undefined, turnActive: boolean, statusType?: string): SubagentEvent`. Sem `threadId`, ou com `threadId === mainThreadId`, devolve `"main"`. Para outra conversa com `turnActive`: `thread/tokenUsage/updated` → `"usage"`; `thread/status/changed` com `statusType === "active"` → `"active"`; qualquer outro evento → `"ignore"`. Para outra conversa sem `turnActive` → `"ignore"`.

- [ ] **Step 1: Escrever os testes que falham**

```ts
test("usageDelta conta só o gasto desde o início do pedido", () => {
  const start = { inputTokens: 100, cachedInputTokens: 50, totalTokens: 120 };
  const end = { inputTokens: 300, cachedInputTokens: 200, totalTokens: 340 };
  assert.deepEqual(usageDelta(start, end, 2), { total: 220, input: 200, cached: 150, calls: 2 });
  assert.deepEqual(usageDelta(undefined, end, 1), { total: 340, input: 300, cached: 200, calls: 1 });
});
test("combineUsage soma subagentes e separa a parte deles", () => {
  const main = { total: 48000, input: 47900, cached: 44000, calls: 3 };
  const sub = { total: 62000, input: 61800, cached: 28700, calls: 3 };
  assert.deepEqual(combineUsage(main, [sub]), { total: 110000, calls: 6, cachedPct: 66, sub: { total: 62000, calls: 3 } });
  assert.equal(combineUsage(main, []).sub, undefined);
});
test("eventos de outra conversa durante o pedido são do subagente", () => {
  assert.equal(subagentEvent("thread/tokenUsage/updated", "child", "main", true), "usage");
  assert.equal(subagentEvent("thread/status/changed", "child", "main", true, "active"), "active");
  assert.equal(subagentEvent("turn/completed", "child", "main", true), "ignore");
  assert.equal(subagentEvent("item/completed", "child", "main", true), "ignore");
  assert.equal(subagentEvent("thread/tokenUsage/updated", "child", "main", false), "ignore");
  assert.equal(subagentEvent("turn/completed", "main", "main", true), "main");
  assert.equal(subagentEvent("error", undefined, "main", true), "main");
});
```

- [ ] **Step 2: Rodar `npm test` e ver falhar.**
- [ ] **Step 3: Implementar em `src/router.ts`** e trocar a interface local de `panel.ts` pelo import.
- [ ] **Step 4: Rodar `npm test`.** Esperado: todos passam.
- [ ] **Step 5: Commit.** `git commit -m "Pure helpers for subagent usage and events"`

### Task 3: Instrução do explorador e textos novos

**Files:**
- Modify: `src/router.ts:249` (`planInstructions`)
- Modify: `src/i18n.ts` (`en` e `pt`)
- Modify: `src/panel.ts:511` (chamada de `planInstructions`)
- Test: `src/test/router.test.ts`

**Interfaces:**
- Produces:
  - `export const planInstructions = (explorer = false): string` → `t("prompt.plan")`, mais `t("prompt.planExplorer")` quando `explorer` é verdadeiro
  - chaves novas: `prompt.planExplorer`, `activity.subagent` (`{model}`), `ui.usageSubagents` (`{calls}`, `{tokens}`), `log.subagents` (`{model}`, `{effort}`)

Textos (en / pt):
- `prompt.planExplorer`:
  - en: `"\nBefore planning, spawn exactly one subagent to read the files relevant to this request and return a concise summary: file paths, main functions and classes, dependencies and anything that constrains the change. Do not read files yourself, except to confirm one specific detail. Wait for the subagent, then write the plan from its summary."`
  - pt: a mesma instrução em português.
- `activity.subagent`: en `"subagent working ({model})"` / pt `"subagente trabalhando ({model})"`
- `ui.usageSubagents`: en `" · subagents: {calls} calls, {tokens} tokens"` / pt `" · subagentes: {calls} chamadas, {tokens} tokens"`
- `log.subagents`: en `"subagents: {model} ({effort})"` / pt `"subagentes: {model} ({effort})"`. É só para o log; se o arquivo não tiver chaves de log, a linha pode ficar fixa em inglês, como as outras do `appendLine`.

- [ ] **Step 1: Escrever o teste que falha**

```ts
test("planejamento com explorador pede um subagente", () => {
  assert.equal(planInstructions(), t("prompt.plan"));
  assert.ok(planInstructions(true).startsWith(t("prompt.plan")));
  assert.match(planInstructions(true), /subagente/);
});
```

- [ ] **Step 2: Rodar `npm test` e ver falhar.**
- [ ] **Step 3: Implementar.** Acrescentar as chaves nos dois dicionários e mudar `planInstructions`. Em `panel.ts:511`, passar `this.planConfig().explorer` (o campo vem da Task 4; até lá, `false`).
- [ ] **Step 4: Rodar `npm test`.** Esperado: todos passam, inclusive o teste de paridade dos dicionários.
- [ ] **Step 5: Commit.** `git commit -m "Explorer instruction and subagent texts"`

### Task 4: Ligar no painel e nas configurações

**Files:**
- Modify: `src/panel.ts`: `ThreadState`, `TurnState`, `planConfig`, `ensureThread`, `startTurn`, `onNotification`, `postUsage`
- Modify: `media/main.js:207-208` (linha de uso)
- Modify: `package.json` (`smartShift.subagentTier`; `explorer` em `planExecute`, no default e nas propriedades), `package.nls.json`, `package.nls.pt-br.json` (`cfg.subagentTier`, `cfg.planExecute` mencionando `explorer` como experimental)

**Interfaces:**
- Consumes: `subagentSetup`, `toSubagentChoice` (Task 1); `TokenTotals`, `usageDelta`, `combineUsage`, `subagentEvent` (Task 2); `planInstructions(explorer)` e as chaves novas (Task 3)
- Produces:
  - `ThreadState.subagentModel?: string`
  - `ThreadState.children: Map<string, TokenTotals>`, com o último total de cada subagente
  - `TurnState.childStart: Map<string, TokenTotals | undefined>` e `TurnState.childCalls: Map<string, number>`
  - `PlanExecuteConfig.explorer: boolean`
  - mensagem `usage` para o webview: `{ type: "usage", model, total, cachedPct, calls, sub?: { total, calls } }`

- [ ] **Step 1: `ensureThread`.** Calcular `subagentSetup(toSubagentChoice(cfg.get("subagentTier")), this.routerConfig().tiers, this.models)`. Mandar `config` no `thread/start` quando existir, guardar `subagentModel`, iniciar `children` vazio e escrever no log o modelo e o esforço dos subagentes.
- [ ] **Step 2: `startTurn`.** Copiar `thread.children` para `turn.childStart` e iniciar `childCalls` vazio.
- [ ] **Step 3: `onNotification`.** Trocar o filtro da linha 598 por `subagentEvent(method, p?.threadId, this.thread?.id, !!this.turn, p?.status?.type)`:
  - `"usage"`: se o subagente ainda não está em `turn.childStart`, registrar com `undefined`. Gravar `children.set(id, p.tokenUsage.total)` e somar 1 em `childCalls` dele.
  - `"active"`: postar `activity` com `t("activity.subagent", { model: thread.subagentModel ?? turn.model })`.
  - `"ignore"`: sair.
  - `"main"`: o `switch` atual, sem mudanças.
- [ ] **Step 4: `postUsage`.** Calcular `combineUsage(usageDelta(turn.startTotals, thread.totals, turn.modelCalls), [um usageDelta por subagente em childStart])` e postar `total`, `cachedPct`, `calls` e `sub`. Manter a regra atual de não postar nada quando `total <= 0`.
- [ ] **Step 5: `main.js`.** Quando houver `m.sub`, acrescentar `t("ui.usageSubagents", { calls: m.sub.calls, tokens: fmtTokens(m.sub.total) })` ao texto de `ui.usage`.
- [ ] **Step 6: Configurações.**
  - `smartShift.subagentTier`: enum `simple`, `medium`, `complex`, `inherit`, com padrão `simple`. Usar `enumDescriptions` via nls, como a opção `language`.
  - `planExecute.explorer`: booleano, padrão `false`.
  - `planConfig()` lê `explorer: !!raw.explorer`.
- [ ] **Step 7: Rodar `npm test`.** Esperado: compila e todos os testes passam.
- [ ] **Step 8: Teste manual rápido (F5, em `test-workspace`).** Numa conversa nova, pedir `use um subagente para rodar node -e "setTimeout(()=>console.log('ok'),20000)" e me diga a saída`. Esperado:
  - aparece "subagente trabalhando (gpt-6-luna)";
  - o painel fica ocupado até a resposta final;
  - a linha de uso mostra "· subagentes: N chamadas, X tokens";
  - o log de saída do SmartShift mostra "subagents: gpt-6-luna (low)".
- [ ] **Step 9: Commit.** `git commit -m "Run Codex subagents on a light tier and count their usage"`

### Task 5: Documentação e versão 1.1.0

**Files:**
- Modify: `README.md`, `README.pt-BR.md`: tabela de configurações (`smartShift.subagentTier`, `explorer` dentro de `planExecute`) e, em "Como decide", um item curto sobre subagentes, com o aviso de que eles começam sem cache e por isso só são usados quando você pede
- Modify: `CHANGELOG.md`: seção `1.1.0`
- Modify: `docs/TESTING.md`, `docs/TESTING.pt-BR.md`: seção nova "Subagentes" com os números do teste de 2026-11-20 (110 mil contra 32 mil tokens) e a análise das sessões (a tabela do spec); o roteiro do teste manual da Task 4; um espaço para o experimento da Task 6
- Modify: `package.json`: `"version": "1.1.0"`

- [ ] **Step 1: Escrever os textos** nos dois idiomas, no tom dos documentos atuais.
- [ ] **Step 2: Rodar `npm test` e `npm run package`.** Esperado: gera `smartshift-for-codex-1.1.0.vsix`.
- [ ] **Step 3: Commit e push.** `git commit -m "Document subagents, release notes for 1.1.0"`, depois `git push`, e conferir o CI.

### Task 6: Experimento do explorador (manual, com tokens)

**Files:**
- Modify: `docs/TESTING.md`, `docs/TESTING.pt-BR.md`: resultados
- Modify: `docs/superpowers/specs/2026-11-20-subagentes-leves-design.md`: decisão final

Pré-condição: o projeto RAG em `C:\repos\teste`, o mesmo das sessões de 2026-11-16, num estado inicial que dá para restaurar: um commit, ou uma cópia da pasta. Cada execução começa desse estado e numa conversa nova.

- [ ] **Step 1: Execução A (sem explorador).** Com `planExecute.explorer: false`, pedir `redesenhe a arquitetura do projeto, migre o código existente e crie testes`, executar o plano e anotar a linha de uso do planejamento e a da execução.
- [ ] **Step 2: Restaurar o projeto.**
- [ ] **Step 3: Execução B (com explorador).** Com `planExecute.explorer: true`, o mesmo pedido e o mesmo registro.
- [ ] **Step 4: Analisar os registros.** Rodar o script de decomposição em `~/.codex/sessions`, nas sessões A e B, e anotar:
  - as chamadas e os tokens do principal e do subagente;
  - o cache;
  - a fatia "saída de buscas e leituras";
  - se os testes passaram nos dois.
- [ ] **Step 5: Decidir e registrar.** B só vira padrão se custar menos no total e chegar ao mesmo resultado. Registrar a tabela A × B nos dois `TESTING` e a decisão no spec.
- [ ] **Step 6: Commit e push.** `git commit -m "Explorer experiment results"`

A publicação da 1.1.0 no Marketplace e no Open VSX fica fora deste plano e só acontece com a confirmação do usuário.
