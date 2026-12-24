import assert from "node:assert/strict";
import { access } from "node:fs/promises";
import test from "node:test";
import { buildMixFilter, soundEffectTimes } from "./programAudio.js";

const base = { durationSec: 60, voiceGainDb: 4, bgmGainDb: -10, sceneStarts: [0, 10, 20] };

test("sound effects follow scene boundaries and skip the opening transition", () => {
  const times = soundEffectTimes([0, 10, 20]);
  assert.deepEqual(times.whoosh, [9.92, 19.92]);
  assert.equal(times.pop.length, 3);
});

test("mix keeps narration length and leaves out BGM when disabled", () => {
  assert.match(buildMixFilter({ ...base, bgm: true }), /\[3:a\].*amix=inputs=7:duration=first:normalize=0/);
  const withoutBgm = buildMixFilter({ ...base, bgm: false });
  assert.doesNotMatch(withoutBgm, /\[3:a\]|\[bgm\]/);
  assert.match(withoutBgm, /amix=inputs=6:duration=first/);
});

test("bundled audio ships with its credits", async () => {
  for (const name of ["bgm.mp3", "whoosh.mp3", "pop.mp3", "CREDITS.md"]) {
    await access(new URL(`../../../assets/video/audio/${name}`, import.meta.url));
  }
});
