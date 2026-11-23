// Limites de uso da conta (janelas de 5 h e 7 d do Codex): só leitura, para mostrar e avisar.

import { relativeDate } from "./history";
import { t } from "./i18n";

const WARN_BELOW = 20;
const LOW_BELOW = 10;
const FIVE_HOURS = 300;

export interface LimitItem {
  label: string;
  /** Porcentagem que ainda resta da janela. */
  leftPct: number;
  level: "ok" | "warn" | "low";
  resets?: string;
  fiveHour: boolean;
}

/** "5h", "7d", "2d"…: dias quando a duração é múltipla de um dia, senão horas. */
export function windowLabel(mins: number | null | undefined): string {
  if (!mins || mins <= 0) return "";
  return mins % 1440 === 0 ? `${mins / 1440}d` : `${Math.round(mins / 60)}h`;
}

export function limitsView(rateLimits: any, now: Date): LimitItem[] {
  const items: LimitItem[] = [];
  for (const w of [rateLimits?.primary, rateLimits?.secondary]) {
    if (!w || typeof w.usedPercent !== "number") continue;
    const leftPct = Math.max(0, Math.min(100, Math.round(100 - w.usedPercent)));
    items.push({
      label: windowLabel(w.windowDurationMins),
      leftPct,
      level: leftPct < LOW_BELOW ? "low" : leftPct < WARN_BELOW ? "warn" : "ok",
      resets: typeof w.resetsAt === "number" ? relativeDate(w.resetsAt, now) : undefined,
      fiveHour: w.windowDurationMins === FIVE_HOURS,
    });
  }
  return items;
}

/** Aviso para a prévia: só a janela de 5 h, abaixo de 20%. */
export function limitNote(items: LimitItem[]): string | undefined {
  const w = items.find((i) => i.fiveHour && i.leftPct < WARN_BELOW);
  if (!w) return undefined;
  return t("note.limitLow", { pct: w.leftPct, label: w.label, resets: w.resets ?? "?" });
}
