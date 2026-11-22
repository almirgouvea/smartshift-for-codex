# Histórico de conversas: plano de implementação

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** abrir uma conversa anterior da pasta pelo 🕘 (ou comando) e continuar nela, com o painel mostrando as últimas mensagens e o nível restaurado.

**Architecture:**
- As partes puras ficam em `src/history.ts`, testadas com `node:test`:
  - nível pelo modelo;
  - item da lista;
  - data relativa;
  - limpeza da fala da pessoa;
  - conversão de pedidos em mensagens.
- O `panel.ts` usa o QuickPick do VS Code, monta os parâmetros comuns de `thread/start` e `thread/resume` numa função só, retoma a conversa e envia as mensagens ao webview.
- O `media/main.js` desenha as mensagens antigas e o botão "Carregar mensagens anteriores".

**Tech Stack:** TypeScript, VS Code API (QuickPick), Codex app-server (JSON-RPC), `node:test`.

**Spec:** `docs/superpowers/specs/2026-11-22-historico-design.md`

## Global Constraints

- **API do Codex:** só a parte estável, sem `experimentalApi`.
  - `thread/list`: `cwd`, `limit: 20`, `sortKey: "updated_at"`, `cursor`.
  - `thread/turns/list`: `limit: 20`, `itemsView: "summary"`, `cursor`.
  - `thread/resume`: `threadId`, `excludeTurns: true`, mais os mesmos parâmetros do `thread/start`.
- **Página:** 20 conversas por página na lista e 20 pedidos por página nas mensagens.
- **Título:** `name`, ou a primeira linha de `preview`, cortada em 80 caracteres e terminando em "…". Sem os dois: `ui.untitled`.
- **Comando:** `smartShift.history` ("SmartShift: Conversation history" / "SmartShift: Histórico de conversas").
- **Botão:** `🕘` no cabeçalho, com o ícone em `aria-hidden`.
- **Textos visíveis:** em `src/i18n.ts`, em en e pt. Os comandos ficam em `package.nls*.json`.
- **Commits:** terminam com `Co-Authored-By: Claude Opus 5.5 <noreply@anthropic.com>`.

## Review Focus

1. **Retomar uma conversa que a pessoa deixou com ＋ New** (está em `retired`): os eventos dela voltam a aparecer. Eventos da conversa que estava aberta não aparecem.
2. **Pedido feito com o painel em outro idioma:** a instrução de planejamento e o bloco de seleção em pt somem mesmo com o painel em en, e vice-versa.
3. **Escolher a conversa atual na lista:** nada acontece. O painel não é limpo, e não há retomada.
4. **Retomada que falha:** o painel fica numa conversa vazia, com uma nota de erro, sem `busy` preso.
5. **Modo de acesso:** com o chip em "Pedir aprovação", a conversa retomada recebe `sandbox: workspace-write`. Ela não volta só leitura como no teste.

---

### Task 1: Módulo `history.ts` (lógica pura)

**Files:**
- Create: `src/history.ts`
- Create: `src/test/history.test.ts`
- Modify: `src/i18n.ts`. Chaves:
  - `ui.untitled` ("(untitled)" / "(sem título)");
  - `ui.today` ("today {time}" / "hoje {time}");
  - `ui.yesterday` ("yesterday {time}" / "ontem {time}");
  - `sys.historyContinuation` ("Background command finished" / "Comando em segundo plano terminou");
  - `sys.historyExecute` ("Executing the plan" / "Executando o plano").

**Interfaces:**
- Produces:
  - `tierForModel(model: string | null | undefined, tiers: Record<TierName, Tier>): TierName | undefined`. Devolve o maior nível cujo `model` é igual; `undefined` se nenhum usar o modelo.
  - `threadTitle(t: { name?: string | null; preview?: string | null }): string`. Usa a regra de Global Constraints e `t("ui.untitled")`.
  - `relativeDate(epochSeconds: number, now: Date): string`.
    - Mesmo dia: `t("ui.today", { time: "HH:MM" })`.
    - Dia anterior: `t("ui.yesterday", { time })`.
    - Antes disso: `"DD/MM HH:MM"`.
    - Usa a hora local.
  - `type HistoryEntry = { kind: "user" | "agent" | "system"; text: string }`.
  - `cleanUserText(text: string): HistoryEntry | undefined`. Aplica as regras da spec nas **duas** línguas, usando `dictionaryFor("en")` e `dictionaryFor("pt")`. Exporte de `i18n.ts`: `dictionaryFor(locale: Locale): Record<MessageKey, string>`.
    - **Continuação:** começa com `prompt.continuation` → `{ kind: "system", text: t("sys.historyContinuation") }`.
    - **Execução do plano:** igual (após `trim`) a `prompt.execute` → `{ kind: "system", text: t("sys.historyExecute") }`.
    - **Instrução de planejamento:** remove do fim `prompt.plan`, `prompt.plan + prompt.planExplorer` e o equivalente com `prompt.planExplorer` sozinho no fim.
    - **Seleção:** corta a partir de `"\n\n" + <texto de prompt.selection antes de "{label}">`.
    - **Vazio:** se o texto ficar vazio, devolve `undefined`.
    - Senão: `{ kind: "user", text }`.
  - `turnsToEntries(turns: any[]): HistoryEntry[]`.
    - Recebe os pedidos do Codex na ordem em que chegam (do mais novo para o mais antigo) e devolve as mensagens em ordem cronológica.
    - Para cada pedido:
      - `userMessage`: junta o `text` das entradas `content[]` com `type: "text"` e passa por `cleanUserText`;
      - depois cada `agentMessage` com `text` não vazio vira `{ kind: "agent", text }`.

- [ ] **Step 1: Escrever os testes que falham** em `src/test/history.test.ts`, com `setLocale("pt")`.
  - **`tierForModel`:**
    - `("gpt-6-astra", tiers)` → `"complex"`;
    - `("gpt-6-luna", …)` → `"simple"`;
    - `("gpt-x", …)` → `undefined`;
    - com `simple` e `medium` no mesmo modelo `"m"` → `"medium"`;
    - `(null, …)` → `undefined`.
  - **`threadTitle`:**
    - `({ name: "Meu título", preview: "x" })` → `"Meu título"`;
    - `({ name: null, preview: "linha 1\nlinha 2" })` → `"linha 1"`;
    - preview de 100 caracteres → 80 caracteres terminando em `"…"`;
    - `({})` → `"(sem título)"`.
  - **`relativeDate`,** com `now = new Date(2026, 10, 22, 18, 0)`:
    - o mesmo dia às 17:58 → `"hoje 17:58"`;
    - o dia 21 às 09:05 → `"ontem 09:05"`;
    - o dia 20 às 14:30 → `"20/11 14:30"`.
  - **`cleanUserText`:**
    - `"rode os testes"` → user `"rode os testes"`;
    - `"refatore x" + planInstructions(false)` → user `"refatore x"`;
    - o mesmo com o texto en de `prompt.plan` (via `dictionaryFor("en")`), com o locale em pt → user `"refatore x"` (Review Focus 2);
    - `"explique isto\n\nTrecho selecionado (a.ts:1-3):\n```\ncode\n```"` → user `"explique isto"`;
    - o mesmo com `"Selected code (a.ts:1-3):"` → user `"explique isto"`;
    - `dictionaryFor("en")["prompt.continuation"] + "\n\n$ npm test…"` → system `"Comando em segundo plano terminou"`;
    - `dictionaryFor("pt")["prompt.execute"]` → system `"Executando o plano"`;
    - `"   "` → `undefined`.
  - **`turnsToEntries`:** com dois pedidos na ordem do Codex, o mais novo primeiro:
    ```ts
    [
      { items: [{ type: "userMessage", content: [{ type: "text", text: "B" }] }, { type: "agentMessage", text: "rb" }] },
      { items: [{ type: "userMessage", content: [{ type: "text", text: "A" }] }, { type: "agentMessage", text: "ra" }] },
    ]
    ```
    → `[{user A}, {agent ra}, {user B}, {agent rb}]`.
  - `agentMessage` com `text` vazio é ignorado, e um pedido sem itens não quebra.
- [ ] **Step 2: Rodar e ver falhar.** Run: `npm test`. Expected: FAIL, porque `../history` não existe.
- [ ] **Step 3: Implementar** `src/history.ts`, `dictionaryFor` em `i18n.ts` e as chaves de i18n.
- [ ] **Step 4: Rodar e ver passar.** Run: `npm test`. Expected: PASS.
- [ ] **Step 5: Commit**
```bash
git add src/history.ts src/test/history.test.ts src/i18n.ts
git commit -m "History logic: tier from model, list item text, relative date, cleaned user messages"
```

### Task 2: Lista e retomada no painel

**Files:**
- Modify: `src/panel.ts`, `src/extension.ts`, `package.json`, `package.nls.json`, `package.nls.pt-br.json`
- Modify: `src/i18n.ts`. Chaves:
  - `ui.history` ("History" / "Histórico");
  - `ui.historyTitle` ("Open a previous conversation" / "Abrir uma conversa anterior");
  - `history.placeholder` ("Search conversations in this folder" / "Buscar conversas desta pasta");
  - `history.current` ("current" / "atual");
  - `history.more` ("Load more…" / "Carregar mais…");
  - `history.empty` ("No previous conversations in this folder." / "Nenhuma conversa anterior nesta pasta.");
  - `sys.resumed` ("Conversation resumed: {title}" / "Conversa retomada: {title}");
  - `note.resumeFailed` ("Could not resume the conversation: {error}" / "Não foi possível retomar a conversa: {error}");
  - `note.unknownModelTier` ("The conversation's model ({model}) isn't in any tier; the tier starts at simple." / "O modelo da conversa ({model}) não está em nenhum nível; o nível começa em simples.");
  - `command.history` nos `package.nls*.json`.

**Interfaces:**
- Consumes: `tierForModel`, `threadTitle`, `relativeDate`, `turnsToEntries` e `HistoryEntry` (Task 1).
- Produces:
  - o método público `RouterPanel.showHistory(): Promise<void>`;
  - a mensagem ao webview `{ type: "history", items: HistoryEntry[], more: boolean, prepend: boolean }`, usada na Task 3;
  - a mensagem do webview `"historyMore"` e a mensagem `"history"` do botão 🕘, que chama `showHistory()`.

- [ ] **Step 1: Parâmetros comuns.** Extraia de `ensureThread` a função `private threadParams(): { params: Json; wait?: SubagentWait; sub: SubagentSetup; backgroundMode: BackgroundMode }`.
  - Os parâmetros são `cwd`, `sandbox`, `approvalPolicy`, `developerInstructions` e `config`.
  - `ensureThread` passa a usar essa função, sem mudar o comportamento. Rode `npm test` (PASS).
  - Extraia também `private async requestWithWaitFallback(method: "thread/start" | "thread/resume", extra: Json, setup)`. Ela faz a chamada e, se falhar com `wait`, repete sem `features`, registrando no log.
- [ ] **Step 2: `showHistory()`.**
  1. Faça `await this.ensureServer()`. Se não houver `client`, termine.
  2. Crie um `vscode.window.createQuickPick()` com `placeholder = t("history.placeholder")`, `matchOnDescription = true` e `busy = true` enquanto busca.
  3. Busque `thread/list` com `{ cwd: pasta, limit: 20, sortKey: "updated_at", cursor }`.
  4. Monte os itens:
     - `label = threadTitle(t)`;
     - `description = relativeDate(t.updatedAt, new Date()) + " · " + (t.model ?? "")`, mais `" · " + t("history.current")` se `t.id === this.thread?.id`;
     - com `nextCursor`, o último item é `t("history.more")`. Ao escolhê-lo, busca a próxima página, junta à lista e mantém a caixa aberta.
  5. Sem conversas: mostre `showInformationMessage(t("history.empty"))`.
  6. Ao aceitar uma conversa: se for a atual, apenas feche (Review Focus 3); senão, chame `this.resumeThread(item.thread)`.
  7. Erros de listagem: `showErrorMessage`.
- [ ] **Step 3: `resumeThread(info)`.**
  1. Chame `this.newThread()`, que interrompe, aposenta, limpa o painel e zera o `busy`. Depois faça `this.retired.delete(info.id)` (Review Focus 1).
  2. Mostre `busy` com a atividade `starting` enquanto retoma.
  3. Use `threadParams()` e chame `requestWithWaitFallback("thread/resume", { threadId: info.id, excludeTurns: true })`.
  4. Monte o `ThreadState` como na spec:
     - `floor = tierForModel(res.model, tiers) ?? "simple"`; se for `undefined` e houver modelo, envie `note.unknownModelTier`;
     - `lastModel = res.model`;
     - `sandbox = res.sandbox`;
     - o resto como no `ensureThread`.

     Atribua `this.thread` só depois da resposta. Se a geração mudou no meio, porque a pessoa clicou em ＋ New, descarte o resultado.
  5. Envie `systemMessage` com `sys.resumed` e chame `postFloor()`.
  6. Busque `thread/turns/list` com `{ threadId, limit: 20, itemsView: "summary" }`, guarde `nextCursor` em `this.historyCursor` e envie `history` com `turnsToEntries(data)`, `more: !!nextCursor` e `prepend: false`.
  7. Em erro, envie `note` de erro `note.resumeFailed`, deixe `this.thread = undefined` e tire o `busy` (Review Focus 4). Tire o `busy` também no fim normal.
- [ ] **Step 4: `historyMore`.** Com `this.thread` e `this.historyCursor`, busque a próxima página com `cursor` e envie `history` com `prepend: true`. `newThread()` limpa `historyCursor`.
- [ ] **Step 5: Comando e botão.**
  - Em `extension.ts`, registre `smartShift.history` → `panel.showHistory()`.
  - No `package.json`, declare o comando com `%command.history%`.
  - No HTML do cabeçalho, antes de `#new`:
    ```html
    <button id="history" class="chip-btn" title="…ui.historyTitle…" aria-label="…ui.history…"><span aria-hidden="true">🕘</span></button>
    ```
  - Em `onMessage`, trate `"history"` → `showHistory()` e `"historyMore"`.
- [ ] **Step 6: Rodar.** Run: `npm test`. Expected: PASS, com compilação sem erros.
- [ ] **Step 7: Commit**
```bash
git add src/panel.ts src/extension.ts src/i18n.ts package.json package.nls.json package.nls.pt-br.json
git commit -m "Conversation history: list this folder's conversations and resume one"
```

### Task 3: Mensagens antigas no webview

**Files:**
- Modify: `media/main.js`, `media/main.css`
- Modify: `src/i18n.ts`, chave `ui.loadEarlier` ("Load earlier messages" / "Carregar mensagens anteriores").

**Interfaces:**
- Consumes: a mensagem `history`, que vem do painel, e a mensagem `historyMore`, que vai para o painel (Task 2).

- [ ] **Step 1: `main.js`.**
  - O botão `#history` envia `{ type: "history" }`.
  - **Mensagem `history`:** monte um fragmento com uma `div` por mensagem:
    - `kind === "user"` → `div.msg.user.past`, com `div.text`;
    - `"agent"` → `div.msg.agent`;
    - `"system"` → `div.msg.system`.
  - **Com `prepend`:** insira o fragmento no começo do `log`, depois do botão "carregar", e mantenha a posição de rolagem (`scrollTop` mais a diferença de `scrollHeight`). **Sem `prepend`:** acrescente no fim e role até o fim.
  - **Botão do topo:** com `more`, garanta um `button.link.load-earlier` com `t("ui.loadEarlier")` como primeiro filho do `log`, que envia `historyMore` e se remove no clique. Sem `more`, remova o botão.
  - `reset` já limpa o `log`.
- [ ] **Step 2: `main.css`.**
  - `.load-earlier`: `display: block` e `margin: 4px auto 8px`.
  - `.msg.user.past`: sem a linha de rota, igual ao `.msg.user` atual.
- [ ] **Step 3: Rodar.** Run: `node --check media/main.js` e `npm test`. Expected: sem erro de sintaxe e todos os testes passando.
- [ ] **Step 4: Commit**
```bash
git add media/main.js media/main.css src/i18n.ts
git commit -m "Panel: show resumed conversation messages and load earlier ones"
```

### Task 4: Documentação, versão e verificação manual

**Files:**
- Modify:
  - `README.md` e `README.pt-BR.md`: o histórico na seção do painel, mais a limitação de não abrir a mesma conversa no chat oficial ao mesmo tempo;
  - `CHANGELOG.md`: 1.3.0;
  - `docs/TESTING.md` e `docs/TESTING.pt-BR.md`: seção 9, com o teste da API e a lista manual, e a contagem de testes;
  - `package.json`: versão `1.3.0`.

- [ ] **Step 1: Documentos.**
- [ ] **Step 2: Rodar e empacotar.** Run: `npm test` e `npx @vscode/vsce package`. Expected: testes passando e `smartshift-for-codex-1.3.0.vsix`.
- [ ] **Step 3: Lista de conferência manual,** feita pela pessoa:
  1. 🕘 mostra as conversas da pasta, com título, data e modelo, e a atual marcada.
  2. Escolher uma conversa antiga mostra "Conversa retomada", as mensagens e o nível certo. Um pedido novo ("o que fizemos aqui?") responde com o contexto dela.
  3. "Carregar mensagens anteriores" numa conversa com mais de 20 pedidos.
  4. Retomar a conversa que acabou de ser deixada com ＋ New: os eventos aparecem.
  5. Retomar uma conversa com plano: a instrução de planejamento não aparece na mensagem.
  6. Com o chip em "Pedir aprovação", pedir para criar um arquivo na conversa retomada: o arquivo é criado depois da aprovação.
  7. "Carregar mais…" na lista, numa pasta com mais de 20 conversas.
- [ ] **Step 4: Commit**
```bash
git add README.md README.pt-BR.md CHANGELOG.md docs/TESTING.md docs/TESTING.pt-BR.md package.json
git commit -m "Docs and version 1.3.0: conversation history"
```
