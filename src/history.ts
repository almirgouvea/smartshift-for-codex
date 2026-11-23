// Histórico de conversas: lógica pura (sem VS Code), para poder ser testada isolada.

import { dictionaryFor, Locale, t } from "./i18n";
import { Tier, TIER_ORDER, TierName } from "./router";

const TITLE_MAX = 80;
const LOCALES: Locale[] = ["en", "pt"];

/** Nível da conversa retomada: o maior nível cujo modelo é o último usado nela (mantém o cache). */
export function tierForModel(model: string | null | undefined, tiers: Record<TierName, Tier>): TierName | undefined {
  if (!model) return undefined;
  let found: TierName | undefined;
  for (const tier of TIER_ORDER) if (tiers[tier]?.model === model) found = tier;
  return found;
}

/** Título na lista: o nome da conversa ou a primeira linha da primeira mensagem. */
export function threadTitle(thread: { name?: string | null; preview?: string | null }): string {
  const raw = thread.name?.trim() || thread.preview?.trim().split(/\r?\n/)[0]?.trim() || "";
  if (!raw) return t("ui.untitled");
  return raw.length > TITLE_MAX ? raw.slice(0, TITLE_MAX - 1) + "…" : raw;
}

const pad = (n: number) => String(n).padStart(2, "0");

/** "hoje 17:58", "ontem 09:05" ou "20/11 14:30", na hora local. */
export function relativeDate(epochSeconds: number, now: Date): string {
  const d = new Date(epochSeconds * 1000);
  const time = `${pad(d.getHours())}:${pad(d.getMinutes())}`;
  const day = (x: Date) => new Date(x.getFullYear(), x.getMonth(), x.getDate()).getTime();
  const diff = Math.round((day(now) - day(d)) / 86_400_000);
  if (diff === 0) return t("ui.today", { time });
  if (diff === 1) return t("ui.yesterday", { time });
  return `${pad(d.getDate())}/${pad(d.getMonth() + 1)} ${time}`;
}

export interface HistoryEntry {
  kind: "user" | "agent" | "system";
  text: string;
}

/**
 * Fala da pessoa como foi gravada, sem o que a extensão anexa ao pedido (instrução de planejamento,
 * trecho selecionado) e reconhecendo os pedidos que a própria extensão abre (continuação, execução do plano).
 * Confere as duas línguas: o pedido pode ter sido feito com o painel em outro idioma.
 */
export function cleanUserText(raw: string): HistoryEntry | undefined {
  let text = raw;
  for (const locale of LOCALES) {
    const d = dictionaryFor(locale);
    if (text.startsWith(d["prompt.continuation"])) return { kind: "system", text: t("sys.historyContinuation") };
    if (text.trim() === d["prompt.execute"].trim()) return { kind: "system", text: t("sys.historyExecute") };
  }
  for (const locale of LOCALES) {
    const d = dictionaryFor(locale);
    for (const suffix of [d["prompt.plan"] + d["prompt.planExplorer"], d["prompt.plan"], d["prompt.planExplorer"]]) {
      if (text.endsWith(suffix)) text = text.slice(0, -suffix.length);
    }
  }
  for (const locale of LOCALES) {
    const head = dictionaryFor(locale)["prompt.selection"].split("{label}")[0];
    // O trecho anexado pela extensão é sempre o último bloco: o texto da pessoa pode citar a mesma frase antes.
    const i = text.lastIndexOf("\n\n" + head);
    if (i >= 0) text = text.slice(0, i);
  }
  text = text.trim();
  return text ? { kind: "user", text } : undefined;
}

/** Pedidos do Codex (do mais novo para o mais antigo) → mensagens em ordem cronológica. */
export function turnsToEntries(turns: any[]): HistoryEntry[] {
  const out: HistoryEntry[] = [];
  for (const turn of [...turns].reverse()) {
    let answered = false;
    for (const item of turn?.items ?? []) {
      if (item?.type === "userMessage") {
        const content: any[] = item.content ?? [];
        let text = content
          .filter((c: any) => c?.type === "text" && typeof c.text === "string")
          .map((c: any) => c.text)
          .join("\n");
        const files = content
          .map((c: any) => (c?.type === "image" || c?.type === "localImage" ? t("ui.historyImage") : c?.type === "mention" ? "📎 " + (c.name ?? c.path ?? "") : ""))
          .filter(Boolean);
        // Um pedido só com anexo levou o texto padrão: mostra só os anexos.
        if (files.length && LOCALES.some((l) => text.trim() === dictionaryFor(l)["prompt.attachmentsOnly"])) text = "";
        const entry = cleanUserText(text);
        if (entry?.kind === "user" || (!entry && files.length)) {
          out.push({ kind: "user", text: [entry?.text, ...files].filter(Boolean).join("\n") });
        } else if (entry) {
          out.push(entry);
        }
      } else if (item?.type === "agentMessage" && typeof item.text === "string" && item.text.trim()) {
        out.push({ kind: "agent", text: item.text });
        answered = true;
      }
    }
    // Sem isso, um pedido interrompido parece ter perdido a resposta.
    if (turn?.status === "interrupted" && !answered) out.push({ kind: "system", text: t("sys.historyInterrupted") });
  }
  return out;
}

/** Mesma pasta? No Windows, sem diferenciar maiúsculas; em todos, sem a barra no fim. */
export function samePath(a: string | null | undefined, b: string | null | undefined, platform: string): boolean {
  if (!a || !b) return false;
  const norm = (p: string) => {
    const s = p.replace(/[\\/]+$/, "");
    return platform === "win32" ? s.replace(/\//g, "\\").toLowerCase() : s;
  };
  return norm(a) === norm(b);
}

/** Nome da pasta (último trecho do caminho), para a lista com todas as pastas. */
export function folderName(cwd: string): string {
  return cwd.replace(/[\\/]+$/, "").split(/[\\/]/).pop() ?? "";
}

/** Retomada pedida por outra janela (a conversa era de outra pasta). */
export interface PendingResume {
  threadId: string;
  cwd: string;
  title: string;
  at: number;
}

const PENDING_MAX_AGE_MS = 120_000;

/** A conversa a retomar nesta janela: só se o pedido for desta pasta e tiver menos de 2 minutos. */
export function pendingResumeFor(pending: PendingResume | undefined, folder: string | undefined, now: number, platform: string): string | undefined {
  if (!pending || !folder) return undefined;
  if (now - pending.at > PENDING_MAX_AGE_MS) return undefined;
  return samePath(pending.cwd, folder, platform) ? pending.threadId : undefined;
}
