# Limites de uso no painel: plano de implementação

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:executing-plans to implement this plan task-by-task.

**Goal:** mostrar no cabeçalho quanto resta dos limites de 5 h e 7 d, com aviso na prévia abaixo de 20%.

**Spec:** `docs/superpowers/specs/2026-11-23-limites-de-uso-design.md`

## Global Constraints

- **Leitura:** `account/rateLimits/read` ao conectar e a notificação `account/rateLimits/updated`. Nada de consulta periódica e nenhuma ação na conta.
- **Limites dos avisos:** amarelo abaixo de 20% restando; vermelho abaixo de 10%. O aviso da prévia vale só para a janela de 5 h (`windowDurationMins` 300), abaixo de 20%.
- **Textos:** em `src/i18n.ts`, en e pt.
- **Commits:** terminam com `Co-Authored-By: Claude Opus 5.5 <noreply@anthropic.com>`.

### Task 1: `limits.ts` e o medidor

**Files:**
- Create: `src/limits.ts`, `src/test/limits.test.ts`
- Modify: `src/panel.ts`, `media/main.js`, `media/main.css`, `src/i18n.ts`, documentação, `CHANGELOG.md`

**Interfaces:**
- `windowLabel(mins: number | null | undefined): string`
  - 300 → `"5h"`, 10080 → `"7d"`;
  - outras durações: múltiplos de 1440 viram `"<n>d"`; senão, `"<n>h"`, arredondado;
  - ausente → `""`.
- `limitsView(rateLimits: any, now: Date): LimitItem[]`, com `LimitItem = { label: string; leftPct: number; level: "ok" | "warn" | "low"; resets?: string; fiveHour: boolean }`.
  - Usa `primary` e depois `secondary`.
  - `leftPct = clamp(100 - usedPercent, 0, 100)`.
  - `resets = relativeDate(resetsAt, now)` quando houver `resetsAt`.
  - Janela sem `usedPercent` numérico é ignorada.
- `limitNote(items: LimitItem[]): string | undefined`. Devolve a nota da janela de 5 h abaixo de 20%: `t("note.limitLow", { pct, label, resets })`.

- [ ] **Step 1: Testes que falham.**
  - `windowLabel`: 300 → `"5h"`, 10080 → `"7d"`, 2880 → `"2d"`, 90 → `"2h"`, `undefined` → `""`.
  - `limitsView` com `{ primary: { usedPercent: 66, windowDurationMins: 300, resetsAt }, secondary: { usedPercent: 10, windowDurationMins: 10080 } }` devolve:
    - 5h: 34%, `ok`, com `resets`;
    - 7d: 90%, `ok`, sem `resets`.
  - Os níveis por `usedPercent`: 85 → `warn`; 95 → `low`; 120 → restante 0, `low`.
  - `limitsView(undefined)` → `[]`.
  - `limitNote`: com 5h a 15% → contém `"15"` e `"5h"`. Com 5h a 34% → `undefined`. Com só a janela de 7d a 5% → `undefined`.
- [ ] **Step 2: Rodar e ver falhar.** Run: `npm test`. Expected: FAIL.
- [ ] **Step 3: Implementar `src/limits.ts` e as chaves.**
  - `note.limitLow`: "{pct}% of the {label} limit left (resets {resets})" / "Restam {pct}% do limite de {label} (renova {resets})".
  - `ui.limitTitle`: "{label} limit: {pct}% left · resets {resets}" / "Limite de {label}: restam {pct}% · renova {resets}".
- [ ] **Step 4: Rodar e ver passar.** Run: `npm test`. Expected: PASS.
- [ ] **Step 5: Painel.**
  - Guarde `this.rateLimits`.
  - No `refreshAccount`, depois dos modelos, chame `account/rateLimits/read` dentro de um try/catch (em erro, registra no log e o medidor some).
  - Em `onNotification`, trate `account/rateLimits/updated`.
  - Os dois chamam `postLimits()`, que envia `{ type: "limits", items: limitsView(this.rateLimits, new Date()) }`. Ela também é chamada no `ready`.
  - Em `route()`, acrescente `limitNote(...)` às `notes`, quando existir.
- [ ] **Step 6: Webview.**
  - Coloque `<span id="limits" class="limits"></span>` depois de `#floor`.
  - A mensagem `limits` desenha, para cada item: o rótulo, uma barra de 6 blocos (cheios = `round(leftPct / 100 × 6)`), a porcentagem e a classe do nível.
  - O `title` vem de `ui.limitTitle`.
  - Sem itens, o `span` fica vazio e escondido.
- [ ] **Step 7: CSS.**
  - `.limits`: fonte pequena, cor `descriptionForeground` e `gap`.
  - `.limits .warn`: `--vscode-charts-yellow`.
  - `.limits .low`: `--vscode-errorForeground`.
  - Numa barra estreita (300 px) o cabeçalho quebra a linha sem esconder os botões.
- [ ] **Step 8: Documentos.**
  - README: o medidor na seção do painel.
  - CHANGELOG: 1.4.0.
  - TESTING: seção 10, com o teste da API e a conferência manual "o medidor bate com a tela de status do Codex".
- [ ] **Step 9: Rodar e empacotar.** Run: `npm test`, `node --check media/main.js` e `npm run package`. Expected: tudo passando.
- [ ] **Step 10: Commit.**
