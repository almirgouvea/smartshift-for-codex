# Etapas dependentes: plano de implementação

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:executing-plans to implement this plan task-by-task.

**Goal:** instrução de comandos longos em 3 passos, com a regra de etapas dependentes na forma certa para o terminal.

**Spec:** `docs/superpowers/specs/2026-11-29-etapas-dependentes-design.md`

## Global Constraints

- O texto do Windows em inglês tem que sair **igual** ao validado nos experimentos (`scratchpad/dev_steps.txt`, sem a parte da instrução do Windows).
- No Windows, a regra de etapas não sugere `&&`. No Linux e no macOS, não fala em `$LASTEXITCODE`.
- **Commits:** terminam com `Co-Authored-By: Claude Opus 5.5 <noreply@anthropic.com>`.

### Task 1: instrução em passos

**Files:** `src/i18n.ts`, `src/waiting.ts`, `src/test/waiting.test.ts`, docs (`CHANGELOG.md`, `README*.md`, `docs/TESTING*.md`), `package.json`

- [ ] **Step 1: Testes que falham** em `waiting.test.ts`.
  - **Windows, inglês:** `composeInstructions(null, "win32", "continue")` contém `$LASTEXITCODE`, não contém `` `&&` `` como sugestão (só a frase "`&&` does not work") e contém `write_stdin`.
  - **Linux, inglês:** `composeInstructions(null, "linux", "continue")` contém `` `&&` `` e não contém `LASTEXITCODE`.
  - **`notify` no Linux:** o texto contém "decides whether you continue" e a regra de etapas.
  - **Português:** com `setLocale("pt")`, contém "etapa1" no Windows.
  - **Ajustes nos testes antigos:** os que comparam com `t("prompt.background")` passam a usar uma função auxiliar `bg(mode, platform)`.
- [ ] **Step 2: Rodar e ver falhar.** Run: `npm test`. Expected: FAIL.
- [ ] **Step 3: Implementar.**
  - Textos novos com `{chain}`, mais `prompt.chainWindows` e `prompt.chainPosix`.
  - `composeInstructions` passa `chain` conforme `platform`.
  - Exporte `backgroundInstruction(mode, platform)` para os testes.
- [ ] **Step 4: Rodar e ver passar.** Run: `npm test`. Confira também, com `node`, que o texto do Windows em inglês é igual ao de `dev_steps.txt`.
- [ ] **Step 5: Documentos.**
  - CHANGELOG 1.4.1, com o agradecimento ao Dmitriy Solodukha.
  - README: uma seção de agradecimentos, em en e pt.
  - TESTING: os resultados na seção 8 e a nova contagem de testes.
  - `package.json`: versão 1.4.1.
- [ ] **Step 6: Empacotar e fazer commit.** Run: `npm test` e `npm run package`.
