import type { CaptionCue } from "./types.js";

export type CaptionPhraseTiming = {
  text: string;
  durationSec: number;
};

export function findShortCaptionMerge(
  phrases: CaptionPhraseTiming[],
  tempoFactor: number,
  minimumDurationSec = 1.5
): [number, number] | undefined {
  const index = phrases.findIndex((phrase) => phrase.durationSec / tempoFactor < minimumDurationSec);
  if (index < 0 || phrases.length < 2) return undefined;
  return index < phrases.length - 1 ? [index, index + 1] : [index - 1, index];
}

export function findLongCaption(
  phrases: CaptionPhraseTiming[],
  tempoFactor: number,
  maximumDurationSec = 5.9
): number | undefined {
  const index = phrases.findIndex((phrase) => phrase.durationSec / tempoFactor > maximumDurationSec);
  return index < 0 ? undefined : index;
}

export function captionBreakScore(before: string, after: string): number {
  if (/[。！？!?]/.test(before)) return 30;
  if (/[、，,；;：:]/.test(before)) return 18;
  if (/[。、！？!?」』）)ーぁぃぅぇぉっゃゅょァィゥェォッャュョ]/.test(after)) return -30;
  if (/[はがをにでともへ]/.test(before) && !/[ぁ-ん]/.test(after)) return 6;
  const sameRun = [/[ァ-ヶー]/, /[A-Za-z0-9.]/, /[一-龠々]/, /[ぁ-ん]/].some((run) => run.test(before) && run.test(after));
  return sameRun ? -12 : 0;
}

export function splitCaptionText(text: string): [string, string] | undefined {
  const minimum = Math.max(4, Math.ceil(text.length * 0.35));
  let best: { end: number; score: number } | undefined;
  for (let end = minimum; end <= text.length - minimum; end += 1) {
    const score = captionBreakScore(text[end - 1], text[end]) - Math.abs(end - text.length / 2);
    if (!best || score > best.score) best = { end, score };
  }
  return best ? [text.slice(0, best.end), text.slice(best.end)] : undefined;
}

export function calculateCaptionTimeline(
  scenes: CaptionPhraseTiming[][],
  maximumDurationSec = 6
): { cues: CaptionCue[]; sceneDurations: number[]; phraseDurations: number[][] } {
  const cues: CaptionCue[] = [];
  const sceneDurations: number[] = [];
  const phraseDurations: number[][] = [];
  let cursorMs = 0;
  for (let sceneIndex = 0; sceneIndex < scenes.length; sceneIndex += 1) {
    const durations: number[] = [];
    for (let phraseIndex = 0; phraseIndex < scenes[sceneIndex].length; phraseIndex += 1) {
      const phrase = scenes[sceneIndex][phraseIndex];
      if (!phrase.text.trim() || !Number.isFinite(phrase.durationSec) || phrase.durationSec <= 0) {
        throw new Error(`Invalid caption phrase at scene ${sceneIndex + 1}, phrase ${phraseIndex + 1}`);
      }
      if (phrase.durationSec > maximumDurationSec) {
        throw new Error(`CAPTION_DURATION_INVALID: scene ${sceneIndex + 1}, phrase ${phraseIndex + 1} is ${phrase.durationSec.toFixed(2)}s`);
      }
      const startMs = cursorMs;
      cursorMs += Math.round(phrase.durationSec * 1_000);
      cues.push({
        id: `cue-${String(sceneIndex + 1).padStart(2, "0")}-${String(phraseIndex + 1).padStart(2, "0")}`,
        sceneIndex,
        text: phrase.text,
        startMs,
        endMs: cursorMs
      });
      durations.push(phrase.durationSec);
    }
    phraseDurations.push(durations);
    sceneDurations.push(durations.reduce((sum, value) => sum + value, 0));
  }
  if (cues.length === 0) throw new Error("Caption timeline contains no cues");
  return { cues, sceneDurations, phraseDurations };
}
