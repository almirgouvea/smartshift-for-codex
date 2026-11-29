import { test } from "node:test";
import assert from "node:assert/strict";
import { setLocale, t } from "../i18n";
import {
  BackgroundWaits,
  backgroundInstruction,
  composeInstructions,
  continuationPrompt,
  displayCommand,
  isBackgroundCandidate,
  nextAction,
  outputTail,
  shouldNotifyDone,
  shouldRegisterWaits,
  subagentWaitConfig,
  threadConfig,
  toBackgroundMode,
  WaitOrigin,
} from "../waiting";

setLocale("pt");

const origin: WaitOrigin = { tier: "complex", model: "gpt-6-astra", effort: "high", signalKind: "execute" };

test("prazo dos subagentes em milissegundos, com máximo de pelo menos 30 min", () => {
  assert.deepEqual(subagentWaitConfig(10), { min_wait_timeout_ms: 600000, default_wait_timeout_ms: 600000, max_wait_timeout_ms: 1800000 });
  assert.deepEqual(subagentWaitConfig(30), { min_wait_timeout_ms: 1800000, default_wait_timeout_ms: 1800000, max_wait_timeout_ms: 1800000 });
  assert.deepEqual(subagentWaitConfig(45), subagentWaitConfig(30));
});

test("prazo 0 ou inválido deixa o padrão do Codex", () => {
  for (const v of [0, -1, "x", undefined, null, NaN]) assert.equal(subagentWaitConfig(v), undefined, String(v));
});

test("modo dos comandos em segundo plano", () => {
  assert.equal(toBackgroundMode("notify"), "notify");
  assert.equal(toBackgroundMode("off"), "off");
  assert.equal(toBackgroundMode("continue"), "continue");
  assert.equal(toBackgroundMode(undefined), "continue");
  assert.equal(toBackgroundMode("x"), "continue");
});

test("instruções: Windows automático mais comandos em segundo plano", () => {
  const s = composeInstructions(null, "win32", "continue");
  assert.ok(s.includes(t("prompt.windows")));
  assert.ok(s.includes(backgroundInstruction("continue", "win32")));
  assert.equal(composeInstructions(null, "linux", "continue"), backgroundInstruction("continue", "linux"));
});

test("instrução personalizada vazia desliga a do Windows, mas não a de segundo plano", () => {
  assert.equal(composeInstructions("", "win32", "continue"), backgroundInstruction("continue", "win32"));
});

test("modo off não soma nada à instrução personalizada", () => {
  assert.equal(composeInstructions("minha regra", "win32", "off"), "minha regra");
  assert.equal(composeInstructions(null, "linux", "off"), "");
  assert.equal(composeInstructions("minha regra", "linux", "continue"), "minha regra\n\n" + backgroundInstruction("continue", "linux"));
});

test("só comandos iniciados pelo modelo podem virar espera", () => {
  assert.equal(isBackgroundCandidate({ type: "commandExecution", source: "unifiedExecStartup" }), true);
  assert.equal(isBackgroundCandidate({ type: "commandExecution" }), true);
  assert.equal(isBackgroundCandidate({ type: "commandExecution", source: "userShell" }), false);
  assert.equal(isBackgroundCandidate({ type: "fileChange" }), false);
  assert.equal(isBackgroundCandidate(undefined), false);
});

test("texto da continuação traz comando, código de saída, duração e só o fim da saída", () => {
  const output = "x".repeat(5000) + "FIM";
  const s = continuationPrompt([{ command: "npm test", exitCode: 1, durationMs: 123195, output }]);
  assert.ok(s.startsWith(t("prompt.continuation")));
  for (const part of ["npm test", "1", "123", "FIM"]) assert.ok(s.includes(part), part);
  assert.ok(!s.includes(output));
  assert.ok(s.includes("x".repeat(3997) + "FIM"));
});

test("continuação com vários comandos e valores ausentes", () => {
  const s = continuationPrompt([
    { command: "a", exitCode: 0, durationMs: 1000, output: "ok" },
    { command: "b", exitCode: null, durationMs: null, output: "" },
  ]);
  assert.ok(s.includes("a") && s.includes("b") && s.includes("?"));
});

test("esperas: cada comando termina uma vez, e só os que estavam esperando", () => {
  const w = new BackgroundWaits();
  w.add("a", "npm test", origin);
  w.add("c", "pytest", origin);
  assert.deepEqual(w.pending(), ["npm test", "pytest"]);
  assert.deepEqual(w.finish("a", { exitCode: 0, durationMs: 5, aggregatedOutput: "ok" }), {
    done: { command: "npm test", exitCode: 0, durationMs: 5, output: "ok" },
    origin,
  });
  assert.equal(w.finish("a", { exitCode: 0 }), undefined);
  assert.equal(w.finish("b", { exitCode: 0 }), undefined);
  assert.deepEqual(w.pending(), ["pytest"]);
  w.cancelAll();
  assert.deepEqual(w.pending(), []);
  assert.equal(w.finish("c", { exitCode: 0 }), undefined);
});

test("limite de continuações automáticas seguidas", () => {
  assert.equal(nextAction("continue", 0), "continue");
  assert.equal(nextAction("continue", 4), "continue");
  assert.equal(nextAction("continue", 5), "notify");
  assert.equal(nextAction("notify", 0), "notify");
  assert.equal(nextAction("off", 0), "none");
});

test("config da conversa junta subagentes e prazo, e some quando não há nada", () => {
  const agents = { default_subagent_model: "m", default_subagent_reasoning_effort: "low" };
  const w = subagentWaitConfig(10)!;
  assert.equal(threadConfig(undefined, undefined), undefined);
  assert.deepEqual(threadConfig(agents, undefined), { agents });
  assert.deepEqual(threadConfig(undefined, w), { features: { multi_agent_v2: w } });
  assert.deepEqual(threadConfig(agents, w), { agents, features: { multi_agent_v2: w } });
});

test("planejamento não deixa esperas: a continuação rodaria fora do modo só leitura", () => {
  assert.equal(shouldRegisterWaits("plan", "completed", "continue"), false);
  assert.equal(shouldRegisterWaits("normal", "completed", "continue"), true);
  assert.equal(shouldRegisterWaits("execute", "completed", "notify"), true);
  assert.equal(shouldRegisterWaits("continue", "completed", "continue"), true);
  assert.equal(shouldRegisterWaits("normal", "interrupted", "continue"), false);
  assert.equal(shouldRegisterWaits("normal", "failed", "continue"), false);
  assert.equal(shouldRegisterWaits("normal", "completed", "off"), false);
});

test("aviso de tarefa concluída só quando concluiu de fato e o painel não está à vista", () => {
  assert.equal(shouldNotifyDone("completed", 0, false), true);
  assert.equal(shouldNotifyDone("completed", 0, true), false);
  assert.equal(shouldNotifyDone("completed", 1, false), false);
  assert.equal(shouldNotifyDone("failed", 0, false), false);
  assert.equal(shouldNotifyDone("interrupted", 0, false), false);
});

test("comando exibido sem o invólucro do PowerShell ou do shell", () => {
  assert.equal(
    displayCommand(String.raw`"X:\Windows\System32\WindowsPowerShell\v1.0\powershell.exe" -Command "python -c \"import time; print('ok')\""`),
    `python -c "import time; print('ok')"`,
  );
  assert.equal(displayCommand(`powershell.exe -NoProfile -Command "npm test"`), "npm test");
  assert.equal(displayCommand(String.raw`"C:\Program Files\PowerShell\7\pwsh.exe" -Command "dotnet test"`), "dotnet test");
  assert.equal(displayCommand(`/bin/bash -lc 'npm run build'`), "npm run build");
  assert.equal(displayCommand(`bash -lc "pytest -q"`), "pytest -q");
  assert.equal(displayCommand("npm test"), "npm test");
});

test("modo notify instrui o modelo de que a pessoa decide continuar", () => {
  assert.equal(composeInstructions(null, "linux", "notify"), backgroundInstruction("notify", "linux"));
  assert.notEqual(backgroundInstruction("notify", "linux"), backgroundInstruction("continue", "linux"));
});

test("espera muito longa (servidor que caiu, por exemplo) só avisa", () => {
  assert.equal(nextAction("continue", 0, 29 * 60_000), "continue");
  assert.equal(nextAction("continue", 0, 31 * 60_000), "notify");
  assert.equal(nextAction("off", 0, 31 * 60_000), "none");
});

test("fim da saída para o aviso: últimas linhas, com limite de tamanho", () => {
  assert.equal(outputTail("a\nb\nc\n", 2, 100), "b\nc");
  assert.equal(outputTail("", 5, 100), "");
  assert.equal(outputTail("x".repeat(500), 5, 100), "…" + "x".repeat(100));
});

test("etapas dependentes no Windows: forma do PowerShell, sem sugerir &&", () => {
  setLocale("en");
  try {
    const s = composeInstructions(null, "win32", "continue");
    assert.ok(s.includes("$LASTEXITCODE"));
    assert.ok(s.includes("`&&` does not work"));
    assert.ok(!s.includes("with `&&`"));
    assert.ok(s.includes("write_stdin"));
    assert.ok(s.includes("pytest -x"));
  } finally {
    setLocale("pt");
  }
});

test("etapas dependentes no Linux e no macOS: &&, sem PowerShell", () => {
  setLocale("en");
  try {
    const s = composeInstructions(null, "linux", "continue");
    assert.ok(s.includes("with `&&`"));
    assert.ok(!s.includes("LASTEXITCODE"));
    assert.ok(composeInstructions(null, "darwin", "continue").includes("with `&&`"));
    const notify = composeInstructions(null, "linux", "notify");
    assert.ok(notify.includes("decides whether you continue"));
    assert.ok(notify.includes("with `&&`"));
  } finally {
    setLocale("pt");
  }
});

test("instrução em passos também em português", () => {
  const s = composeInstructions(null, "win32", "continue");
  assert.ok(s.includes("etapa1; if ($LASTEXITCODE -eq 0) { etapa2 }"));
  assert.ok(s.includes("write_stdin"));
});
