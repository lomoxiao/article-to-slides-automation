import assert from "node:assert/strict";
import test from "node:test";
import { emphasizeCaption, selectEmphasis } from "./captionEmphasis.js";

const words = (text: string, display: string) => selectEmphasis(text, display).map(([start, end]) => text.slice(start, end));

test("emphasizes at most two words that also appear on screen, numbers first", () => {
  assert.deepEqual(words("作業時間を30%減らすAI活用の開発手順です。", "AI活用で30%短縮 開発手順"), ["30%", "AI活用"]);
  assert.deepEqual(words("画面にない言葉だけの字幕です。", "別の見出し"), []);
});

test("caption emphasis keeps text intact and escapes HTML", () => {
  assert.equal(emphasizeCaption("A&B<開発>の話", "開発"), "A&amp;B&lt;<em>開発</em>&gt;の話");
});
