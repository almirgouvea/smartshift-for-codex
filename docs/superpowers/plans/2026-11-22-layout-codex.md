# Layout no estilo do Codex: plano de implementação

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** o painel ganha o layout B: topo enxuto, uma caixa única com a prévia no topo e uma linha de controles com acesso, modo, editor e o botão redondo. Também ganha o chip de modos de acesso do Codex.

**Architecture:**
- A lógica dos modos de acesso é pura e fica em `src/router.ts`, com testes.
- `src/panel.ts` liga essa lógica às configurações e ao `turn/start`, e gera o HTML novo.
- `media/main.js` e `media/main.css` desenham o layout. Os textos ficam em `src/i18n.ts`.
- Tudo continua no ramo `feature/subagentes-leves`, que já tem os subagentes.

**Tech Stack:** TypeScript, webview do VS Code (`<select>` nativos estilizados), `codex app-server`, `node:test`.

**Spec:** `docs/superpowers/specs/2026-11-22-layout-codex-design.md`

## Global Constraints

- A tabela de modos é a do spec:

  | Modo | `sandbox` | `approvalPolicy` | `sandboxPolicy` no turno |
  |---|---|---|---|
  | `readOnly` | `read-only` | `on-request` | `{ type: "readOnly" }` |
  | `ask` | `workspace-write` | `on-request` | o da conversa se for `workspaceWrite`, senão `{ type: "workspaceWrite" }` |
  | `full` | `danger-full-access` | `never` | `{ type: "dangerFullAccess" }` |

- Uma combinação fora da tabela é `"custom"`: o chip mostra "Personalizado" e mantém o sandbox da conversa.
- O turno de planejamento é sempre `{ type: "readOnly" }`, em qualquer modo.
- A escolha do modo vai para as configurações **globais** (`vscode.ConfigurationTarget.Global`).
- Enter envia, Shift+Enter quebra a linha, e Enter durante uma composição de IME (`e.isComposing`) não envia.
- O ＋ de anexar **não** entra nesta etapa.
- O indicador "subagente trabalhando (…)" e a parte "· subagentes" na linha de uso continuam funcionando.
- Todo texto visível existe em `en` e `pt`, e o teste de paridade continua passando.
- Os commits terminam com `Co-Authored-By: Claude Opus 5.5 <noreply@anthropic.com>`.

## Review Focus

1. **Trocar o modo no meio da conversa** vale para o próximo pedido. O sandbox passado num `turn/start` continua valendo nos seguintes, então todo turno passa `sandboxPolicy` e `approvalPolicy` explícitos. (Task 1: `turnSandboxPolicy` em cada modo.)
2. **O planejamento continua só leitura** mesmo em Acesso total. (Task 1: `turnSandboxPolicy("full", …, true)` devolve `readOnly`.)
3. **Cancelar a confirmação do Acesso total** deixa as configurações como estavam e volta o chip ao modo anterior. (Task 4: teste manual.)
4. **Mudar o sandbox pela tela de configurações** atualiza o chip. Uma combinação personalizada aparece como "Personalizado" e não é sobrescrita. (Task 1: `accessModeOf` com a combinação personalizada. Task 4: teste manual.)
5. **Enter durante a composição de IME** (acentos no teclado internacional, japonês) não envia o pedido pela metade. (Task 4: teste manual.)

---

### Task 1: Modos de acesso (lógica pura)

**Files:**
- Modify: `src/router.ts` (no fim)
- Test: `src/test/router.test.ts`

**Interfaces:**
- Produces:
  - `export type AccessMode = "readOnly" | "ask" | "full";`
  - `export function accessModeOf(sandbox: string, approvalPolicy: string): AccessMode | "custom"`
  - `export function accessSettings(mode: AccessMode): { sandbox: string; approvalPolicy: string }`
  - `export function turnSandboxPolicy(mode: AccessMode | "custom", threadSandbox: unknown, plan: boolean): unknown`

- [ ] **Step 1: Escrever os testes que falham**

```ts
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
test("sandbox de cada turno conforme o modo", () => {
  const ws = { type: "workspaceWrite", writableRoots: ["C:/x"] };
  assert.deepEqual(turnSandboxPolicy("readOnly", ws, false), { type: "readOnly" });
  assert.deepEqual(turnSandboxPolicy("ask", ws, false), ws);
  assert.deepEqual(turnSandboxPolicy("ask", { type: "readOnly" }, false), { type: "workspaceWrite" });
  assert.deepEqual(turnSandboxPolicy("full", ws, false), { type: "dangerFullAccess" });
  assert.deepEqual(turnSandboxPolicy("custom", ws, false), ws);
  assert.deepEqual(turnSandboxPolicy("full", ws, true), { type: "readOnly" });
});
```

- [ ] **Step 2: Rodar `npm test` e ver falhar.** Esperado: erro de compilação, porque as funções não existem.
- [ ] **Step 3: Implementar em `src/router.ts`** seguindo a tabela das Global Constraints.
- [ ] **Step 4: Rodar `npm test`.** Esperado: todos passam.
- [ ] **Step 5: Commit.** `git commit -m "Access modes like Codex: pure mapping"`

### Task 2: Modos de acesso e contexto do editor no painel

**Files:**
- Modify: `src/panel.ts`: `onMessage`, `startServer` (estado inicial), `ensureThread`, `startTurn`, `send`, `route`/`selection`, e um método `postAccess()`
- Modify: `src/extension.ts:26-30`: no `onDidChangeConfiguration`, quando mudar `smartShift.sandbox` ou `smartShift.approvalPolicy`, chamar `panel.postAccess()`
- Modify: `src/i18n.ts`: chaves novas (en e pt)

**Interfaces:**
- Consumes: `AccessMode`, `accessModeOf`, `accessSettings`, `turnSandboxPolicy` (Task 1)
- Produces:
  - mensagens do webview para o painel:
    - `{ type: "setAccess", mode: AccessMode }`;
    - `preview` e `send` ganham `useSelection: boolean`.
  - mensagem do painel para o webview: `{ type: "access", mode: AccessMode | "custom" }`, enviada no `ready` e em `postAccess()`.
  - `public postAccess(): void`
  - chaves de texto:

    | Chave | en | pt |
    |---|---|---|
    | `access.confirmFull` | "Full access: Codex will be able to change any file and run commands without asking." | "Acesso total: o Codex poderá alterar qualquer arquivo e rodar comandos sem perguntar." |
    | `access.enable` | "Enable" | "Ativar" |

- [ ] **Step 1: `setAccess`.**
  - Se o modo for `"full"`, mostrar `showWarningMessage(t("access.confirmFull"), { modal: true }, t("access.enable"))`. Sem confirmação, chamar `postAccess()` e sair, o que devolve o chip ao modo atual.
  - Caso contrário, gravar `accessSettings(mode)` com `cfg.update(..., Global)` nas duas chaves e chamar `postAccess()`.
  - Se o modo for `"ask"`, chamar `checkWindowsSandbox()`, com o mesmo tratamento de erro de `startServer`.
- [ ] **Step 2: `startTurn`.** Calcular `mode = accessModeOf(cfg sandbox, cfg approvalPolicy)` e passar:
  - `sandboxPolicy: turnSandboxPolicy(mode, thread.sandbox, kind === "plan")`;
  - `approvalPolicy: cfg.get("approvalPolicy", "on-request")`.
- [ ] **Step 3: `useSelection`.** `preview` e `send` repassam `m.useSelection !== false`. `selection()` só é lido quando o valor é verdadeiro. O `escalate` usa o mesmo comportamento de hoje (`forced`, sem seleção).
- [ ] **Step 4: `ready`.** Além do que já faz, chamar `postAccess()`. Ligar o `onDidChangeConfiguration` em `extension.ts`.
- [ ] **Step 5: Rodar `npm test`.** Esperado: compila e todos passam, inclusive a paridade dos dicionários.
- [ ] **Step 6: Commit.** `git commit -m "Access mode and editor context wired to the panel"`

### Task 3: Layout novo do webview

**Files:**
- Modify: `src/panel.ts` (`html()`)
- Modify: `media/main.js`, `media/main.css`
- Modify: `src/i18n.ts`

**Interfaces:**
- Consumes: as mensagens `access`, `setAccess` e `useSelection` (Task 2), e as mensagens que já existem (`status`, `floor`, `preview`, `busy`, `activity`, `usage`…)
- Produces: o DOM novo, com os mesmos `id`s onde a função não mudou:

```
header:
  #floor (chip)
  #status-dot
  #new

#status
#status-actions          (só fora de ready)
main#log

footer:
  #working
  .composer
    #preview
    textarea#input
    .controls
      select#access
      select#override
      .spacer
      button#editor (aria-pressed)
      button#send (redondo; vira ■ quando ocupado)
```

Textos novos e alterados (en / pt):

| Chave | en | pt |
|---|---|---|
| `ui.placeholder` | "Ask anything" | "Peça qualquer coisa" |
| `ui.sendTitle` | "Send (Enter) · new line: Shift+Enter" | "Enviar (Enter) · nova linha: Shift+Enter" |
| `ui.floor` | "Tier: {tier}" | "Nível: {tier}" |
| `ui.accessTitle` | "What Codex can do. Applies from the next request." | "O que o Codex pode fazer. Vale a partir do próximo pedido." |
| `ui.access.readOnly` | "Read-only" | "Só leitura" |
| `ui.access.ask` | "Ask for approval" | "Pedir aprovação" |
| `ui.access.full` | "Full access" | "Acesso total" |
| `ui.access.custom` | "Custom" | "Personalizado" |
| `ui.editor` | "Editor" | "Editor" |
| `ui.editorTitle` | "Send the code selected in the editor with the request" | "Enviar junto o trecho selecionado no editor" |

- `ui.send` e `ui.stop` passam a ser tooltips.
- O botão mostra "↑" e "■".

- [ ] **Step 1: HTML (`html()`).**
  - Montar a estrutura acima.
  - `#access` tem as opções `readOnly`, `ask`, `full` e uma opção `custom` desabilitada, que só aparece quando o modo é `custom`.
  - `#override` mantém as opções de hoje.
- [ ] **Step 2: `main.js`.**
  - **Envio:** Enter sem Shift e sem `isComposing` envia; Shift+Enter quebra a linha.
  - **`busy`:** troca o botão entre enviar e interromper (`interrupt`), em vez de mostrar e esconder `#stop`.
  - **`access`:** seleciona a opção e mostra ou esconde `custom`. O `change` de `#access` manda `setAccess`.
  - **`#editor`:** alterna `aria-pressed`, é guardado em `vscode.setState` (padrão ligado), é enviado como `useSelection` e pede a prévia de novo.
  - **`status`:** com `state === "ready"`, esconde `#status` e mostra `#status-dot` com `title = message`. Nos outros estados, mostra `#status` e `#status-actions` como hoje e esconde a bolinha.
- [ ] **Step 3: `main.css`.**
  - `.composer` com borda arredondada (`border-radius: 12px`) e `focus-within` com a cor de foco do VS Code.
  - Os `select` dos chips ficam sem borda, com fundo `--vscode-badge-background` ou similar.
  - O botão redondo tem 26 px.
  - O layout cabe em cerca de 300 px: os chips encolhem com `text-overflow: ellipsis` e não quebram a linha de controles.
  - Remover os estilos que ficarem sem uso.
- [ ] **Step 4: Rodar `npm test` e `npm run package`.** Esperado: os testes passam e o `.vsix` é gerado.
- [ ] **Step 5: Commit.** `git commit -m "Codex-style panel layout"`

### Task 4: Documentação e teste manual

**Files:**
- Modify:
  - `README.md` e `README.pt-BR.md`: em "Como usar", o envio passa a ser Enter; uma linha sobre a caixa (acesso, modo, editor); a seção "No painel" atualizada.
  - `CHANGELOG.md`: em `1.1.0`, o layout no estilo do Codex, os modos de acesso e o botão Editor.
  - `docs/TESTING.md` e `docs/TESTING.pt-BR.md`: seção "7. Layout no estilo do Codex", com o roteiro abaixo e os resultados.

- [ ] **Step 1: Escrever os textos** nos dois idiomas.
- [ ] **Step 2: Teste manual (F5, `test-workspace`, feito pelo usuário).** Esperado em cada item:
  1. Enter envia e Shift+Enter quebra a linha. Digitar acentos (por exemplo `´` + `a`) não envia.
  2. Durante o pedido, o botão vira ■ e interrompe.
  3. Em Só leitura, um pedido para criar um arquivo não cria o arquivo.
  4. Acesso total pede confirmação. Cancelar volta o chip ao modo anterior, e as configurações não mudam.
  5. Mudar `smartShift.approvalPolicy` para `never` com sandbox `workspace-write`, pela tela de configurações, faz o chip mostrar "Personalizado".
  6. Com o Editor desligado e um trecho selecionado, o pedido não mostra "Seleção incluída".
  7. Um pedido com subagente mostra "subagente trabalhando (gpt-6-luna)" na linha de trabalho e "· subagentes" na linha de uso.
  8. Numa barra lateral de cerca de 300 px, a linha de controles cabe sem quebrar.
- [ ] **Step 3: Registrar os resultados** nos `TESTING`, depois rodar `npm test` e fazer commit: `git commit -m "Document the Codex-style layout"`
