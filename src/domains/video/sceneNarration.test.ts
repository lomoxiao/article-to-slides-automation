import assert from "node:assert/strict";
import test from "node:test";
import { buildWav, parseWav } from "./geminiNarration.js";
import { speechWeight, splitSceneAudio } from "./sceneNarration.js";

const RATE = 24000;

function scene(parts: Array<{ speech?: number; silence?: number }>): Buffer {
  const samples = parts.flatMap(({ speech = 0, silence = 0 }) => [
    ...Array.from({ length: Math.round(speech * RATE) }, (_, index) => Math.round(8000 * Math.sin(index / 10))),
    ...Array.from({ length: Math.round(silence * RATE) }, () => 0)
  ]);
  return buildWav({ sampleRate: RATE, channels: 1, bitsPerSample: 16, data: Buffer.from(Int16Array.from(samples).buffer) });
}

const seconds = (wav: Buffer) => parseWav(wav).data.length / 2 / RATE;

test("scene audio is cut at the pause that matches each caption phrase", () => {
  const audio = scene([{ silence: 0.5 }, { speech: 2 }, { silence: 0.3 }, { speech: 3 }, { silence: 1 }]);
  const [first, second] = splitSceneAudio(audio, ["あいうえおかきくけこ、", "さしすせそたちつてとなにぬねの。"]).map(seconds);
  assert.ok(Math.abs(first - 2.35) < 0.03, String(first));
  assert.ok(Math.abs(second - 3.4) < 0.03, String(second));
});

test("cuts are contiguous even when speech has no pause at the phrase boundary", () => {
  const parts = splitSceneAudio(scene([{ speech: 4 }]), ["あいうえおかきくけこ", "さしすせそたちつてと"]).map(seconds);
  assert.ok(Math.abs(parts[0] - 2) < 0.4, String(parts[0]));
  assert.ok(Math.abs(parts[0] + parts[1] - 4) < 0.02);
});

test("Latin words are weighted by their Japanese reading", () => {
  assert.equal(speechWeight("Codex"), speechWeight("コーデックス"));
});

test("silent or non-mono audio is rejected", () => {
  assert.throws(() => splitSceneAudio(scene([{ silence: 1 }]), ["あ"]), /silent/);
  const stereo = buildWav({ sampleRate: RATE, channels: 2, bitsPerSample: 16, data: Buffer.alloc(400) });
  assert.throws(() => splitSceneAudio(stereo, ["あ"]), /mono/);
});
