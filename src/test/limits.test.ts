import { test } from "node:test";
import assert from "node:assert/strict";
import { setLocale } from "../i18n";
import { limitNote, limitsView, windowLabel } from "../limits";

setLocale("pt");

const now = new Date(2026, 10, 23, 18, 0);
const at = (h: number, m: number) => new Date(2026, 10, 23, h, m).getTime() / 1000;

test("rótulo da janela pela duração", () => {
  assert.equal(windowLabel(300), "5h");
  assert.equal(windowLabel(10080), "7d");
  assert.equal(windowLabel(2880), "2d");
  assert.equal(windowLabel(90), "2h");
  assert.equal(windowLabel(undefined), "");
});

test("quanto resta de cada janela e quando renova", () => {
  const items = limitsView(
    { primary: { usedPercent: 66, windowDurationMins: 300, resetsAt: at(22, 16) }, secondary: { usedPercent: 10, windowDurationMins: 10080 } },
    now,
  );
  assert.deepEqual(items, [
    { label: "5h", leftPct: 34, level: "ok", resets: "hoje 22:16", fiveHour: true },
    { label: "7d", leftPct: 90, level: "ok", resets: undefined, fiveHour: false },
  ]);
});

test("nível do medidor: amarelo abaixo de 20%, vermelho abaixo de 10%", () => {
  const level = (used: number) => limitsView({ primary: { usedPercent: used, windowDurationMins: 300 } }, now)[0];
  assert.equal(level(85).level, "warn");
  assert.equal(level(95).level, "low");
  assert.deepEqual([level(120).leftPct, level(120).level], [0, "low"]);
  assert.deepEqual(limitsView(undefined, now), []);
  assert.deepEqual(limitsView({ primary: { windowDurationMins: 300 } }, now), []);
});

test("aviso na prévia só para a janela de 5h abaixo de 20%", () => {
  const low = limitsView({ primary: { usedPercent: 85, windowDurationMins: 300, resetsAt: at(22, 16) } }, now);
  const note = limitNote(low);
  assert.ok(note && note.includes("15") && note.includes("5h"));
  assert.equal(limitNote(limitsView({ primary: { usedPercent: 66, windowDurationMins: 300 } }, now)), undefined);
  assert.equal(limitNote(limitsView({ secondary: { usedPercent: 95, windowDurationMins: 10080 } }, now)), undefined);
});
