import assert from "node:assert/strict";
import test from "node:test";
import { estimateLines, fitItems, fitText, unbreakableUnits } from "./textFit.js";

test("short text gets a larger size than long text in the same box", () => {
  const box = { width: 300, height: 150, max: 64 };
  const short = fitItems([{ label: "企画" }, { label: "投稿" }], box);
  const long = fitItems([{ label: "企画" }, { label: "設計とテストとレビューを自動で進める開発の流れ" }], box);
  assert.equal(short.label, 64);
  assert.ok(long.label < 40, String(long.label));
  assert.ok(long.detail < long.label);
});

test("English words are never split across lines", () => {
  assert.equal(estimateLines("AINovelGenerator", 60, 300), Infinity);
  const size = fitText("AINovelGenerator", { width: 300, lines: 2, max: 60, min: 16 });
  assert.equal(estimateLines("AINovelGenerator", size, 300), 1);
});

test("wide letters are counted as wide", () => {
  assert.equal(estimateLines("小さなMVP", 70, 358), 2);
});

test("a heading shrinks slightly rather than leaving a short phrase alone on a line", () => {
  assert.equal(estimateLines("外のニーズから作る", 92, 600), 3);
  const size = fitText("外のニーズから作る", { width: 600, lines: 2, max: 92, min: 48 });
  assert.ok(size >= 80 && size <= 86, String(size));
});

test("sizes stay inside the given bounds even when nothing fits", () => {
  assert.equal(fitText("あ".repeat(200), { width: 100, lines: 1, max: 60, min: 18 }), 18);
  assert.equal(fitItems([{ label: "あ".repeat(200) }], { width: 100, height: 50, max: 60 }).label, 20);
});

test("short phrases report the width they need on one line", () => {
  assert.equal(unbreakableUnits("自動"), 2);
  assert.equal(unbreakableUnits("人が決める"), 3);
});

test("wrapped text shrinks to the box height", () => {
  const box = { width: 890, lines: 2, max: 84, min: 40 };
  assert.equal(fitText("普及後は規模が変わりうる", box), 84);
  assert.equal(fitText("普及後は規模が変わりうる", { ...box, height: 160 }), 72);
});

test("line estimates cover how Chrome keeps words and okurigana together", () => {
  assert.equal(estimateLines("処理の速さ設計とテストと", 124, 890), 3);
  assert.equal(estimateLines("GBBはグランドビートボックスバトルの略で", 100, 890), 4);
});
