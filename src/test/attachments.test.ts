import { test } from "node:test";
import assert from "node:assert/strict";
import { setLocale, t } from "../i18n";
import { acceptAttachment, Attachment, buildInput, hasImage, isImageName, parseAttachments } from "../attachments";

setLocale("pt");

const pasted: Attachment = { kind: "image", name: "a.png", dataUrl: "data:image/png;base64,AA==" };
const picked: Attachment = { kind: "image", name: "b.png", path: "C:/b.png" };
const file: Attachment = { kind: "file", name: "c.pdf", path: "C:/c.pdf" };

test("pedido sem anexos continua só com o texto", () => {
  assert.deepEqual(buildInput("oi", []), [{ type: "text", text: "oi" }]);
});

test("anexos viram imagem embutida, imagem pelo caminho e menção, na ordem", () => {
  assert.deepEqual(buildInput("veja", [pasted, picked, file]), [
    { type: "text", text: "veja" },
    { type: "image", url: "data:image/png;base64,AA==" },
    { type: "localImage", path: "C:/b.png" },
    { type: "mention", name: "c.pdf", path: "C:/c.pdf" },
  ]);
});

test("pedido só com anexo ganha um texto padrão", () => {
  assert.deepEqual(buildInput("  ", [pasted])[0], { type: "text", text: t("prompt.attachmentsOnly") });
});

test("tem imagem e nomes de imagem", () => {
  assert.equal(hasImage([pasted]), true);
  assert.equal(hasImage([file]), false);
  assert.equal(isImageName("x.PNG"), true);
  assert.equal(isImageName("y.jpeg"), true);
  assert.equal(isImageName("z.webp"), true);
  assert.equal(isImageName("a.pdf"), false);
});

test("limites: quantidade, vazio e tamanho só para imagem", () => {
  assert.equal(acceptAttachment("a.png", 100, true, 10), t("attach.tooMany", { n: 10 }));
  assert.equal(acceptAttachment("a.png", 0, true, 0), t("attach.empty", { name: "a.png" }));
  assert.equal(acceptAttachment("a.png", 11 * 1024 * 1024, true, 0), t("attach.tooBig", { name: "a.png", mb: 10 }));
  assert.equal(acceptAttachment("a.pdf", 50 * 1024 * 1024, false, 0), undefined);
  assert.equal(acceptAttachment("a.png", 100, true, 0), undefined);
});

test("anexos vindos do painel são conferidos", () => {
  assert.deepEqual(parseAttachments([pasted, { kind: "x" }, null, { kind: "file", name: "b" }, { kind: "image", name: "c" }]), [pasted]);
  assert.deepEqual(parseAttachments([picked, file]), [picked, file]);
  assert.deepEqual(parseAttachments("nada"), []);
});

test("o painel confere de novo as imagens coladas: tipo e tamanho", () => {
  const svg = { kind: "image", name: "x.svg", dataUrl: "data:image/svg+xml;base64,PHN2Zz4=" };
  const big = { kind: "image", name: "big.png", dataUrl: "data:image/png;base64," + "A".repeat(14_000_000) };
  const ok = { kind: "image", name: "ok.png", dataUrl: "data:image/png;base64,iVBORw0KGgo=" };
  assert.deepEqual(parseAttachments([svg, big, ok]), [ok]);
});

test("mais de 10 anexos são recusados inteiros, não cortados", () => {
  const many = Array.from({ length: 11 }, (_, i) => ({ kind: "file", name: `f${i}.txt`, path: `C:/f${i}.txt` }));
  assert.equal(parseAttachments(many).length, 0);
  assert.equal(parseAttachments(many.slice(0, 10)).length, 10);
});
