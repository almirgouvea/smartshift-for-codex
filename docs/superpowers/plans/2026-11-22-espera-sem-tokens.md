# Espera sem gastar tokens: plano de implementação

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** o modelo principal acorda uma vez quando o subagente termina, e a conversa é acordada pela extensão (sem modelo) quando um comando em segundo plano termina.

**Architecture:** a lógica pura fica num módulo novo, `src/waiting.ts`, testado com `node:test`:
- configuração de espera dos subagentes;
- modo dos comandos em segundo plano;
- instruções ao modelo;
- quais itens viram espera;
- texto da continuação;
- estado das esperas;
- limite de continuações seguidas.

O `panel.ts` só liga isso aos eventos do Codex e ao webview. O `media/main.js` mostra a faixa de espera e o botão **Continuar**.

**Tech Stack:** TypeScript, VS Code API, Codex app-server (JSON-RPC), `node:test`.

**Spec:** `docs/superpowers/specs/2026-11-22-espera-sem-tokens-design.md`

## Global Constraints

- **Codex.** Só a API estável do app-server: `thread/start`, `turn/start`, `item/started`, `item/completed` e `turn/completed`. Nada de `experimentalApi`.
- **Prazo dos subagentes.** `smartShift.subagentWaitMinutes`: número, padrão `10`, mínimo `0`, máximo `30`. O valor `0` não envia nada. Com N > 0, o Codex recebe:
  - `config.features.multi_agent_v2.min_wait_timeout_ms` = N min;
  - `default_wait_timeout_ms` = N min;
  - `max_wait_timeout_ms` = max(N, 30) min.
- **Modo dos comandos.** `smartShift.backgroundCommands`: `"continue"` (padrão), `"notify"` ou `"off"`.
- **Saída.** Corte em **4000** caracteres (os últimos).
- **Agrupamento.** Fins de comando com menos de **2 s** de diferença viram um pedido só.
- **Limite.** No máximo **5** continuações automáticas seguidas sem mensagem da pessoa. Depois disso, o modo vira `notify` até a próxima mensagem dela.
- **Textos.** Todo texto visível em `src/i18n.ts`, em inglês e português. As instruções ao modelo ficam em inglês nas duas línguas, como `prompt.windows`.
- **Documentação.** Configurações novas no `package.json`, no `package.nls.json` e no `package.nls.pt-br.json`.
- **Commits.** Terminam com `Co-Authored-By: Claude Opus 5.5 <noreply@anthropic.com>`.

## Review Focus

1. **Comando que termina antes do fim do pedido:** não pode virar espera nem gerar continuação. O caso normal precisa continuar igual a hoje.
2. **`item/completed` de uma conversa trocada (Nova conversa) ou depois de ■:** não pode abrir pedido.
3. **Fim de comando chegando durante outro pedido:** a continuação espera o pedido acabar e não pode atropelá-lo (`msg.busy`).
4. **Codex que recusa `features.multi_agent_v2`:** a conversa abre sem essa configuração. A falha não chega à pessoa.
5. **Instrução personalizada vazia (`""`):** desliga a instrução do Windows, mas não a de comandos em segundo plano. Com `off`, nenhuma das duas instruções da extensão é somada à personalizada.

---

### Task 1: Módulo `waiting.ts` (lógica pura)

**Files:**
- Create: `src/waiting.ts`
- Create: `src/test/waiting.test.ts`
- Modify: `src/i18n.ts` (chaves `prompt.background`, `prompt.continuation`, `prompt.continuationItem`, en e pt)

**Interfaces:**
- Produces:
  - `subagentWaitConfig(minutes: unknown): { min_wait_timeout_ms: number; default_wait_timeout_ms: number; max_wait_timeout_ms: number } | undefined`. Retorna `undefined` para 0, valor inválido ou negativo. Valores acima de 30 viram 30.
  - `type BackgroundMode = "continue" | "notify" | "off"` e `toBackgroundMode(value: unknown): BackgroundMode`. Qualquer outra coisa vira `"continue"`.
  - `composeInstructions(custom: string | null, platform: string, mode: BackgroundMode): string`. A base é `custom ?? (platform === "win32" ? t("prompt.windows") : "")`. Com `mode !== "off"`, soma `t("prompt.background")`, separado por uma linha em branco quando a base não é vazia.
  - `isBackgroundCandidate(item: any): boolean`. Verdadeiro para `item.type === "commandExecution"` com `source` igual a `"unifiedExecStartup"` ou ausente.
  - `interface FinishedCommand { command: string; exitCode: number | null; durationMs: number | null; output: string }`.
  - `continuationPrompt(done: FinishedCommand[]): string`. Monta `t("prompt.continuation")` mais um `t("prompt.continuationItem", { command, exitCode, duration, output })` por comando. A saída são os últimos 4000 caracteres, e a duração vem em segundos inteiros, ou `"?"`.
  - `interface WaitOrigin { tier: TierName; model: string; effort: string }`.
  - `class BackgroundWaits`:
    - `add(id: string, command: string, origin: WaitOrigin): void`;
    - `finish(id: string, item: any): { done: FinishedCommand; origin: WaitOrigin } | undefined`. Retorna `undefined` se o id não está esperando, e um id só termina uma vez;
    - `cancelAll(): void`;
    - `pending(): string[]`, com os comandos, na ordem em que foram adicionados.
  - `nextAction(mode: BackgroundMode, autoInARow: number, limit = 5): "continue" | "notify" | "none"`:
    - `off` dá `none`;
    - `notify` dá `notify`;
    - `continue` dá `continue` enquanto `autoInARow < limit`, e `notify` depois.

- [ ] **Step 1: Escrever os testes que falham** em `src/test/waiting.test.ts`. Use `setLocale("pt")` no topo, como `router.test.ts`.
  - `subagentWaitConfig(10)` → `{ min_wait_timeout_ms: 600000, default_wait_timeout_ms: 600000, max_wait_timeout_ms: 1800000 }`
  - `subagentWaitConfig(30)` → mínimo e máximo 1800000. `subagentWaitConfig(45)` → igual a 30.
  - `subagentWaitConfig(0)`, `(-1)`, `("x")` e `(undefined)` → `undefined`.
  - `toBackgroundMode("notify")` → `"notify"`; `toBackgroundMode("off")` → `"off"`; `toBackgroundMode(undefined)` e `("x")` → `"continue"`.
  - `composeInstructions(null, "win32", "continue")` contém `t("prompt.windows")` e `t("prompt.background")`.
  - `composeInstructions(null, "linux", "continue")` é igual a `t("prompt.background")`.
  - `composeInstructions("", "win32", "continue")` é igual a `t("prompt.background")` (Review Focus 5).
  - `composeInstructions("minha regra", "win32", "off")` é igual a `"minha regra"`.
  - `composeInstructions(null, "linux", "off")` é igual a `""`.
  - `isBackgroundCandidate`:
    - verdadeiro para `{ type: "commandExecution", source: "unifiedExecStartup" }` e para `{ type: "commandExecution" }`;
    - falso para `{ type: "commandExecution", source: "userShell" }` e para `{ type: "fileChange" }`.
  - `continuationPrompt([{ command: "npm test", exitCode: 1, durationMs: 123195, output: "x".repeat(5000) + "FIM" }])`:
    - contém `"npm test"`, `"1"`, `"123"` e `"FIM"`;
    - não contém a saída inteira (comprimento menor que 5000 + o tamanho dos textos fixos).
  - `BackgroundWaits`:
    - `add("a", "npm test", o)`, depois `finish("a", { exitCode: 0, durationMs: 5, aggregatedOutput: "ok" })` → `{ done: { command: "npm test", exitCode: 0, durationMs: 5, output: "ok" }, origin: o }`;
    - um segundo `finish("a", …)` → `undefined`;
    - `finish("b", …)` sem `add` → `undefined`;
    - `pending()` acompanha as adições e as conclusões, e `cancelAll()` esvazia.
  - `nextAction("continue", 4)` → `"continue"`; `nextAction("continue", 5)` → `"notify"`; `nextAction("notify", 0)` → `"notify"`; `nextAction("off", 0)` → `"none"`.
  - Os testes de idioma do fim de `router.test.ts` já conferem que en e pt têm as mesmas chaves. Confirme que as três chaves novas entram nas duas línguas.

- [ ] **Step 2: Rodar e ver falhar.** Run: `npm test`. Expected: FAIL, porque o módulo `../waiting` não existe.

- [ ] **Step 3: Implementar `src/waiting.ts` e as chaves de i18n.**
  - `prompt.background` (inglês, nas duas línguas). Diz:
    - para comandos finitos, espere o primeiro retorno normalmente;
    - se o comando ainda estiver rodando e o resto da tarefa só depende do resultado, não consulte de novo: diga que está rodando e encerre o pedido;
    - o SmartShift abre um novo pedido com o código de saída e a saída quando o comando terminar;
    - não use isso para servidores, observadores de arquivos ou comandos interativos.
  - `prompt.continuation`: "Background command(s) you started have finished. Continue the task using these results."
  - `prompt.continuationItem`: um bloco com `{command}`, `{exitCode}`, `{duration}` s e `{output}` entre cercas de código.
  - A chave `en` é `MessageKey`, e a `pt` repete o texto em inglês para as três chaves de prompt.

- [ ] **Step 4: Rodar e ver passar.** Run: `npm test`. Expected: PASS, com todos os testes anteriores e os novos.

- [ ] **Step 5: Commit**
```bash
git add src/waiting.ts src/test/waiting.test.ts src/i18n.ts
git commit -m "Waiting logic: subagent wait config, background command waits and continuation prompt"
```

### Task 2: Prazo mínimo dos subagentes e instruções na abertura da conversa

**Files:**
- Modify: `src/panel.ts` (`ensureThread`)
- Modify: `package.json`, `package.nls.json`, `package.nls.pt-br.json` (configurações `smartShift.subagentWaitMinutes` e `smartShift.backgroundCommands`, com `enumDescriptions`)

**Interfaces:**
- Consumes: `subagentWaitConfig`, `toBackgroundMode` e `composeInstructions` (Task 1), além de `subagentSetup` (`router.ts`).
- Produces:
  - `ensureThread` envia `config = { ...sub.config, features: { multi_agent_v2: wait } }`. Cada parte entra só se existir, e sem nenhuma das duas não vai `config`.
  - O log ganha a linha `subagent wait: N min` ou `subagent wait: Codex default`.

- [ ] **Step 1: Teste da combinação do `config`.** Adicione em `waiting.ts` a função `threadConfig(agents?: object, wait?: object): object | undefined` e o teste em `waiting.test.ts`:
  - `threadConfig(undefined, undefined)` → `undefined`;
  - `threadConfig({ default_subagent_model: "m" } as any, undefined)` → `{ agents: {…} }`;
  - `threadConfig(undefined, w)` → `{ features: { multi_agent_v2: w } }`;
  - com os dois, as duas chaves.

  A função recebe `sub.config?.agents`. Rode `npm test` e veja falhar (`threadConfig` não existe). Implemente e rode de novo até passar.
- [ ] **Step 2: Ligar no `ensureThread`.**
  - `developerInstructions: composeInstructions(custom, process.platform, toBackgroundMode(cfg.get("backgroundCommands", "continue"))) || null`.
  - `config: threadConfig(sub.config?.agents, subagentWaitConfig(cfg.get("subagentWaitMinutes", 10)))`, enviado só quando não for `undefined`.
  - Se `thread/start` lançar erro e o `config` tiver `features`, registre no log `thread/start without features.multi_agent_v2: <motivo>` e repita a chamada com `threadConfig(sub.config?.agents, undefined)` (Review Focus 4).
- [ ] **Step 3: Configurações.**
  - `smartShift.subagentWaitMinutes`: `"type": "number"`, `"default": 10`, `"minimum": 0`, `"maximum": 30`.
  - `smartShift.backgroundCommands`: enum `continue`/`notify`/`off`, padrão `continue`.
  - As descrições, nas duas línguas, dizem que valem para conversas novas e explicam cada modo em uma linha.
- [ ] **Step 4: Rodar.** Run: `npm test`. Expected: PASS.
- [ ] **Step 5: Commit**
```bash
git add src/waiting.ts src/test/waiting.test.ts src/panel.ts package.json package.nls.json package.nls.pt-br.json
git commit -m "Pass subagent wait timeouts and background-command instructions when a conversation starts"
```

### Task 3: Acordar a conversa quando um comando termina (extensão)

**Files:**
- Modify: `src/panel.ts`
- Modify: `src/i18n.ts`. Chaves:
  - `sys.backgroundDone` ("Background command finished → continuing with {model}" / "Comando em segundo plano terminou → continuando com {model}");
  - `note.backgroundNotify` ("Background command finished: {commands}" / "Comando em segundo plano terminou: {commands}");
  - `note.autoLimit` ("{n} automatic continuations in a row: the next one waits for you." / "{n} continuações automáticas seguidas: a próxima espera você.");
  - `msg.taskDone` ("SmartShift: task finished" / "SmartShift: tarefa concluída").

**Interfaces:**
- Consumes: `BackgroundWaits`, `isBackgroundCandidate`, `continuationPrompt`, `nextAction`, `toBackgroundMode` e `FinishedCommand` (Task 1).
- Produces:
  - Mensagens ao webview, usadas na Task 4:
    - `{ type: "waiting", commands: string[] }`, enviada sempre que as esperas mudam;
    - `{ type: "backgroundNotify", text: string }`, no modo `notify` ou depois do limite.
  - Mensagens do webview tratadas no `onMessage`: `"cancelWaits"` e `"continueBackground"`.

Mudanças no estado:
- `TurnKind` ganha `"continue"`.
- `TurnState` ganha `effort: string` (preenchido em `startTurn`) e `running: Map<string, string>` (id do item → comando).
- `ThreadState` ganha `waits: BackgroundWaits`.
- O painel ganha:
  - `finished: { done: FinishedCommand; origin: WaitOrigin }[]`;
  - `flushTimer?`;
  - `autoInARow = 0`;
  - `notified?: { done: FinishedCommand[]; origin: WaitOrigin }`.

- [ ] **Step 1: Registrar os comandos ainda rodando.** No `onItem`, para `commandExecution`:
  - ao começar, se `isBackgroundCandidate(item)` e houver `this.turn`, faça `this.turn.running.set(item.id, item.command)`;
  - ao terminar, faça `this.turn?.running.delete(item.id)` e depois `this.onBackgroundFinished(item)`.

  O cartão do comando continua sendo atualizado como hoje, também fora de um pedido.
- [ ] **Step 2: Fim do pedido.** No `onTurnCompleted`, com `status === "completed"` e modo diferente de `off`, cada entrada que sobrou em `turn.running` vai para `thread.waits.add(id, command, { tier: turn.tier, model: turn.model, effort: turn.effort })`. Com outro status, nada entra (Review Focus 1 e 2). Depois:
  - envie `waiting`;
  - se `finished` não estiver vazio, chame `flushFinished()`, que trata os fins que chegaram durante o pedido (Review Focus 3).

  Para `kind === "continue"`:
  - `turnDone` vai sem `next` e com `canEscalate: false`;
  - os sinais de subida usam `signalsForTurn(cfg, "normal")`;
  - se `this.view?.visible` for falso, mostre `showInformationMessage(t("msg.taskDone"))`.
- [ ] **Step 3: `onBackgroundFinished(item)`.**
  1. Chame `const r = this.thread?.waits.finish(item.id, item)`. Se for `undefined`, termine: o id não estava esperando, já terminou ou é de outra conversa.
  2. Empurre `r` em `finished` e envie `waiting`.
  3. Se não houver `this.turn`, (re)arme um `setTimeout` de 2000 ms para `flushFinished()`.
- [ ] **Step 4: `flushFinished()`.**
  1. Se houver pedido em andamento, termine; o Step 2 chama de novo no fim dele.
  2. Separe o lote e esvazie `finished`.
  3. Use a origem do último item do lote.
  4. Calcule `action = nextAction(mode, this.autoInARow)`.
     - `continue`: incremente `autoInARow`, envie `systemMessage` com `sys.backgroundDone` e chame `startTurn("continue", origin.tier, origin.model, origin.effort, continuationPrompt(done), false)`.
     - `notify`: guarde `notified`, envie `backgroundNotify` com `note.backgroundNotify` e, se o modo configurado for `continue`, envie também `note` com `note.autoLimit` (`{ n: 5 }`).
     - `none`: não faz nada.
- [ ] **Step 5: Mensagens e cancelamentos.**
  - `"continueBackground"`: se houver `notified` e nenhum pedido em andamento, envie `systemMessage` e chame `startTurn("continue", …)` com o lote guardado; depois limpe `notified`.
  - `"cancelWaits"`, `newThread()` e `interrupt()`: `waits.cancelAll()`, esvaziam `finished`, limpam `flushTimer` e `notified`, e enviam `waiting` com lista vazia.
  - `send()`, a mensagem da pessoa: `autoInARow = 0`.
  - A continuação não mexe em `lastPrompt` nem em `pendingPlan`.
- [ ] **Step 6: Compilar e testar.** Run: `npm test`. Expected: PASS. O `tsc` sem erros cobre a fiação, e o comportamento é conferido à mão na Task 5.
- [ ] **Step 7: Commit**
```bash
git add src/panel.ts src/i18n.ts
git commit -m "Wake the conversation when a background command finishes"
```

### Task 4: Painel: faixa de espera e botão Continuar

**Files:**
- Modify: `src/panel.ts` (HTML do `footer`)
- Modify: `media/main.js`
- Modify: `media/main.css`
- Modify: `src/i18n.ts`. Chaves:
  - `ui.waiting.one` ("Waiting in the background: {command}" / "Aguardando em segundo plano: {command}");
  - `ui.waiting.other` ("Waiting for {n} commands in the background" / "Aguardando {n} comandos em segundo plano");
  - `ui.cancelWait` ("Cancel" / "Cancelar");
  - `ui.continue` ("Continue" / "Continuar");
  - `ui.cancelWaitTitle` ("Stop waiting. The command keeps running." / "Parar de esperar. O comando continua rodando.").

**Interfaces:**
- Consumes: as mensagens `waiting` e `backgroundNotify`, que vêm do painel, e as mensagens `cancelWaits` e `continueBackground`, que vão para o painel (Task 3).

- [ ] **Step 1: HTML.** No `footer`, logo antes de `.composer`, acrescente:
  ```html
  <div id="waiting" class="waiting hidden" role="status">
    <span id="waiting-text"></span>
    <button id="cancel-wait" class="link" title="…ui.cancelWaitTitle…">…ui.cancelWait…</button>
  </div>
  ```
- [ ] **Step 2: `main.js`.**
  - `waiting`: esconde a faixa quando a lista está vazia. Com 1 comando, mostra `ui.waiting.one`, com o comando cortado em 60 caracteres e "…". Com mais de um, mostra `ui.waiting.other`.
  - `cancel-wait`: envia `cancelWaits`.
  - `backgroundNotify`: acrescenta ao `log` um `div.note.info` com o texto e um botão `ui.continue`. O botão se remove e envia `continueBackground`.
  - `reset` esconde a faixa.
- [ ] **Step 3: `main.css`.** A `.waiting` fica no estilo dos chips:
  - fonte pequena, cor `descriptionForeground`, flex com o botão à direita;
  - espaçamento de 4px 8px e borda arredondada como `.composer`;
  - a classe `.hidden` já existente esconde a faixa.

  Confira que nada quebra numa barra lateral de 300 px: o texto do comando quebra a linha.
- [ ] **Step 4: Rodar.** Run: `npm test`. Expected: PASS. Os testes de idioma conferem as chaves novas.
- [ ] **Step 5: Commit**
```bash
git add src/panel.ts media/main.js media/main.css src/i18n.ts
git commit -m "Panel: background wait strip with cancel, and Continue button in notify mode"
```

### Task 5: Documentação, versão e verificação manual

**Files:**
- Modify:
  - `README.md` e `README.pt-BR.md`: seção do painel, tabela de configurações e crédito ao `Tim-1e/codex-exec-completion-wake` pela ideia;
  - `CHANGELOG.md`: 1.2.0;
  - `docs/TESTING.md` e `docs/TESTING.pt-BR.md`: seção 8, com o teste rápido e os números da spec, mais a lista de conferência manual;
  - `package.json`: `"version": "1.2.0"`.

- [ ] **Step 1: Documentos.**
  - O README explica, em poucas linhas, como esperas e continuações funcionam, e o que fica de fora (matar o processo, sobreviver ao fechamento do VS Code).
  - A tabela de configurações ganha `subagentWaitMinutes` e `backgroundCommands`.
  - Na TESTING, atualize a contagem de testes com o número que o `npm test` mostrar.
- [ ] **Step 2: Rodar e empacotar.** Run: `npm test` e depois `npx @vscode/vsce package`. Expected: testes passando e `smartshift-for-codex-1.2.0.vsix` gerado, sem `.superpowers` dentro.
- [ ] **Step 3: Lista de conferência manual**, feita pela pessoa com o `.vsix` instalado e registrada na TESTING:
  1. Pedido "rode `python -c "import time; time.sleep(120); print('ok')"`":
     - o pedido acaba com o comando rodando;
     - aparece a faixa de espera;
     - cerca de 2 min depois, a continuação chega sozinha e responde "ok";
     - o log mostra o mesmo modelo.
  2. O mesmo pedido, apertando **Cancelar** na faixa: nada é aberto quando o comando termina.
  3. O mesmo pedido, apertando **Nova conversa** durante a espera: nada é aberto.
  4. Com `backgroundCommands: notify`: aparece o aviso com **Continuar**, e o clique abre a continuação.
  5. Pedido com subagente ("use um subagente para rodar o comando acima"): o log do Codex mostra `wait_agent` com 600000 e uma espera só, e a linha de uso mostra os subagentes.
  6. Um comando curto (`dir`): nenhuma faixa, nenhuma continuação.
- [ ] **Step 4: Commit**
```bash
git add README.md README.pt-BR.md CHANGELOG.md docs/TESTING.md docs/TESTING.pt-BR.md package.json
git commit -m "Docs and version 1.2.0: waiting without tokens"
```
