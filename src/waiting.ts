// Esperar sem gastar tokens: prazo dos subagentes e comandos que continuam depois do fim do pedido.
// Lógica pura (sem VS Code), para poder ser testada isolada.

import { t } from "./i18n";
import { defaultWindowsInstructions, TierName } from "./router";

const MINUTE = 60_000;
const MAX_WAIT_MINUTES = 30;
const OUTPUT_TAIL = 4000;

export interface SubagentWait {
  min_wait_timeout_ms: number;
  default_wait_timeout_ms: number;
  max_wait_timeout_ms: number;
}

/**
 * Prazo mínimo de espera pelos subagentes (`config.features.multi_agent_v2`). A espera termina assim que
 * o subagente acaba, então um prazo alto não atrasa nada: só evita que o modelo acorde para nada.
 * 0 ou valor inválido: undefined (fica o padrão do Codex).
 */
export function subagentWaitConfig(minutes: unknown): SubagentWait | undefined {
  if (typeof minutes !== "number" || !Number.isFinite(minutes) || minutes <= 0) return undefined;
  const ms = Math.round(Math.min(minutes, MAX_WAIT_MINUTES) * MINUTE);
  return { min_wait_timeout_ms: ms, default_wait_timeout_ms: ms, max_wait_timeout_ms: Math.max(ms, MAX_WAIT_MINUTES * MINUTE) };
}

/** Junta as partes do `config` de `thread/start`; undefined quando não há nada para enviar. */
export function threadConfig(agents?: object, wait?: SubagentWait): Record<string, unknown> | undefined {
  if (!agents && !wait) return undefined;
  return { ...(agents ? { agents } : {}), ...(wait ? { features: { multi_agent_v2: wait } } : {}) };
}

/** continue: abre a continuação sozinho; notify: avisa e espera o clique; off: desligado. */
export type BackgroundMode = "continue" | "notify" | "off";

export function toBackgroundMode(value: unknown): BackgroundMode {
  return value === "notify" || value === "off" ? value : "continue";
}

/**
 * Instruções da conversa. A base é a personalizada (`""` desliga a automática do Windows) ou a automática;
 * a de comandos em segundo plano é somada mesmo à personalizada, senão a função para sem aviso.
 */
export function composeInstructions(custom: string | null, platform: string, mode: BackgroundMode): string {
  const base = custom ?? (platform === "win32" ? defaultWindowsInstructions() : "");
  if (mode === "off") return base;
  const bg = backgroundInstruction(mode, platform);
  return base ? `${base}\n\n${bg}` : bg;
}

/**
 * Regra de comandos longos em 3 passos (esperar uma vez, encerrar se ainda roda, encadear etapas dependentes).
 * A forma de encadear vem do terminal: no Windows o Codex usa o PowerShell 5.1, onde `&&` não existe.
 * Mostrar as duas formas fez o modelo mais fraco tentar a errada primeiro.
 */
export function backgroundInstruction(mode: BackgroundMode, platform: string): string {
  const chain = t(platform === "win32" ? "prompt.chainWindows" : "prompt.chainPosix");
  return t(mode === "notify" ? "prompt.backgroundNotify" : "prompt.background", { chain });
}

/**
 * Comando para mostrar no painel: sem o invólucro com que o Codex roda os comandos
 * (`powershell.exe -Command "..."` no Windows, `bash -lc '...'` no Linux e no macOS).
 */
export function displayCommand(command: string): string {
  const m = /^(?:"[^"]*(?:powershell|pwsh)(?:\.exe)?"|\S*(?:powershell|pwsh)(?:\.exe)?)\s+(?:-\w+\s+)*?-Command\s+"([\s\S]*)"$/i.exec(command.trim());
  if (m) return m[1].replace(/\\"/g, '"');
  const sh = /^(?:\/(?:usr\/)?bin\/)?(?:ba|z)?sh\s+-l?c\s+(['"])([\s\S]*)\1$/.exec(command.trim());
  if (sh) return sh[2];
  return command;
}

/** Fim da saída para o aviso do modo notify: as últimas linhas, com um limite de tamanho. */
export function outputTail(output: string, maxLines: number, maxChars: number): string {
  const tail = output.trimEnd().split(/\r?\n/).slice(-maxLines).join("\n");
  return tail.length > maxChars ? "…" + tail.slice(-maxChars) : tail;
}

/** Comando iniciado pelo modelo (não um comando do usuário), que pode continuar depois do fim do pedido. */
export function isBackgroundCandidate(item: any): boolean {
  return item?.type === "commandExecution" && (item.source === undefined || item.source === null || item.source === "unifiedExecStartup");
}

export interface FinishedCommand {
  command: string;
  exitCode: number | null;
  durationMs: number | null;
  output: string;
}

/** Texto do pedido de continuação: os resultados já vão nele, o modelo não precisa buscá-los. */
export function continuationPrompt(done: FinishedCommand[]): string {
  return (
    t("prompt.continuation") +
    done
      .map((d) =>
        t("prompt.continuationItem", {
          command: d.command,
          exitCode: d.exitCode ?? "?",
          duration: typeof d.durationMs === "number" ? Math.round(d.durationMs / 1000) : "?",
          output: d.output.slice(-OUTPUT_TAIL),
        }),
      )
      .join("")
  );
}

/** Pedido que iniciou o comando: a continuação usa o mesmo modelo, para aproveitar o cache. */
export interface WaitOrigin {
  tier: TierName;
  model: string;
  effort: string;
  /** Sinais de subida da continuação: os da execução de um plano (sem contar arquivos) ou os normais. */
  signalKind: SignalKind;
}

export type SignalKind = "normal" | "execute";

/**
 * Comandos que seguem rodando só viram espera num pedido concluído e fora do planejamento:
 * a continuação de um plano rodaria com escrita liberada antes de a pessoa aprovar o plano.
 */
export function shouldRegisterWaits(kind: string, status: string, mode: BackgroundMode): boolean {
  return status === "completed" && kind !== "plan" && mode !== "off";
}

/** "Tarefa concluída" fora do painel: só quando a continuação concluiu e não ficou esperando outro comando. */
export function shouldNotifyDone(status: string, pending: number, panelVisible: boolean): boolean {
  return !panelVisible && status === "completed" && pending === 0;
}

/** Comandos que seguiam rodando quando o pedido terminou. Cada um termina (ou é cancelado) uma vez. */
export class BackgroundWaits {
  private readonly waits = new Map<string, { command: string; origin: WaitOrigin }>();

  add(id: string, command: string, origin: WaitOrigin): void {
    this.waits.set(id, { command, origin });
  }

  finish(id: string, item: any): { done: FinishedCommand; origin: WaitOrigin } | undefined {
    const w = this.waits.get(id);
    if (!w) return undefined;
    this.waits.delete(id);
    return {
      done: {
        command: w.command,
        exitCode: typeof item?.exitCode === "number" ? item.exitCode : null,
        durationMs: typeof item?.durationMs === "number" ? item.durationMs : null,
        output: String(item?.aggregatedOutput ?? ""),
      },
      origin: w.origin,
    };
  }

  cancelAll(): void {
    this.waits.clear();
  }

  pending(): string[] {
    return [...this.waits.values()].map((w) => w.command);
  }
}

/** Espera acima disso (um servidor deixado rodando que caiu, por exemplo) não continua sozinha. */
const LONG_WAIT_MS = 30 * MINUTE;

/**
 * O que fazer quando comandos terminam. Depois de `limit` continuações seguidas sem a pessoa, ou quando
 * o comando rodou por mais de 30 min, só avisa: provavelmente não é a tarefa que a pessoa deixou rodando.
 */
export function nextAction(mode: BackgroundMode, autoInARow: number, longestMs = 0, limit = 5): "continue" | "notify" | "none" {
  if (mode === "off") return "none";
  if (mode === "notify" || longestMs > LONG_WAIT_MS) return "notify";
  return autoInARow < limit ? "continue" : "notify";
}
