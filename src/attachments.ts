// Anexos: imagens coladas, imagens e arquivos com caminho. Lógica pura (sem VS Code), testada isolada.

import { t } from "./i18n";

export type Attachment =
  | { kind: "image"; name: string; dataUrl: string }
  | { kind: "image"; name: string; path: string }
  | { kind: "file"; name: string; path: string };

export const MAX_ATTACHMENTS = 10;
export const MAX_IMAGE_BYTES = 10 * 1024 * 1024;

const IMAGE_EXT = /\.(png|jpe?g|gif|webp)$/i;

export function isImageName(name: string): boolean {
  return IMAGE_EXT.test(name);
}

export function hasImage(attachments: Attachment[]): boolean {
  return attachments.some((a) => a.kind === "image");
}

/**
 * Entrada do `turn/start`: o texto primeiro, depois cada anexo. Imagem colada vai embutida (data URL),
 * imagem com caminho vai como `localImage` e outros arquivos como menção (o Codex lê o arquivo).
 */
export function buildInput(text: string, attachments: Attachment[]): any[] {
  const body = text.trim() || !attachments.length ? text : t("prompt.attachmentsOnly");
  const input: any[] = [{ type: "text", text: body }];
  for (const a of attachments) {
    if (a.kind === "image" && "dataUrl" in a) input.push({ type: "image", url: a.dataUrl });
    else if (a.kind === "image") input.push({ type: "localImage", path: a.path });
    else input.push({ type: "mention", name: a.name, path: a.path });
  }
  return input;
}

/** Motivo da recusa de um anexo, ou undefined se ele pode entrar. O limite de tamanho vale só para imagens. */
export function acceptAttachment(name: string, bytes: number, isImage: boolean, current: number): string | undefined {
  if (current >= MAX_ATTACHMENTS) return t("attach.tooMany", { n: MAX_ATTACHMENTS });
  if (bytes <= 0) return t("attach.empty", { name });
  if (isImage && bytes > MAX_IMAGE_BYTES) return t("attach.tooBig", { name, mb: MAX_IMAGE_BYTES / (1024 * 1024) });
  return undefined;
}

const str = (v: unknown): v is string => typeof v === "string" && v.length > 0;
const DATA_URL = /^data:image\/(png|jpeg|gif|webp);base64,/;

/** Bytes de um data URL em base64 (sem decodificar). */
const dataUrlBytes = (url: string) => Math.floor(((url.length - url.indexOf(",") - 1) * 3) / 4);

/**
 * Anexos vindos do webview: só os bem formados passam. A imagem colada é conferida de novo (tipo e tamanho).
 * Mais anexos que o limite: a lista inteira é recusada, para nada ser cortado sem aviso (o webview já avisa antes).
 */
export function parseAttachments(raw: unknown): Attachment[] {
  if (!Array.isArray(raw) || raw.length > MAX_ATTACHMENTS) return [];
  const out: Attachment[] = [];
  for (const a of raw) {
    if (!a || typeof a !== "object" || !str(a.name)) continue;
    if (a.kind === "image" && str(a.dataUrl)) {
      if (DATA_URL.test(a.dataUrl) && dataUrlBytes(a.dataUrl) <= MAX_IMAGE_BYTES) out.push({ kind: "image", name: a.name, dataUrl: a.dataUrl });
    } else if (a.kind === "image" && str(a.path)) out.push({ kind: "image", name: a.name, path: a.path });
    else if (a.kind === "file" && str(a.path)) out.push({ kind: "file", name: a.name, path: a.path });
  }
  return out;
}
