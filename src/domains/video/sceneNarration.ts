import { buildWav, parseWav } from "./geminiNarration.js";
import { normalizeNarrationForTts } from "./japaneseNarration.js";

const FRAME_SEC = 0.01;
const MIN_PAUSE_SEC = 0.05;
const MIN_PHRASE_SEC = 0.4;
const LEAD_SEC = 0.1;
const TAIL_SEC = 0.35;

/** 読み上げの長さの目安。英字はカタカナ読みに直してから数える。 */
export function speechWeight(text: string): number {
  let weight = 0;
  for (const char of normalizeNarrationForTts(text)) {
    if (/[。！？!?]/.test(char)) weight += 3;
    else if (/[、，,；;：:]/.test(char)) weight += 2;
    else if (/[ゃゅょャュョぁぃぅぇぉァィゥェォ\s「」『』（）()]/.test(char)) continue;
    else if (/[一-龠々0-9]/.test(char)) weight += 1.8;
    else if (/[A-Za-z]/.test(char)) weight += 0.7;
    else weight += 1;
  }
  return Math.max(weight, 1);
}

/** 1 場面分の音声を字幕の句ごとに分ける。境目は、文字数から見込んだ位置に近い声の間に置く。 */
export function splitSceneAudio(wav: Buffer, phrases: string[]): Buffer[] {
  const audio = parseWav(wav);
  if (audio.channels !== 1 || audio.bitsPerSample !== 16) throw new Error("Scene narration must be 16-bit mono WAV");
  const frameBytes = Math.round(audio.sampleRate * FRAME_SEC) * 2;
  const levels = frameLevels(audio.data, frameBytes);
  const threshold = Math.max(...levels, 0) * 0.04;
  const first = levels.findIndex((level) => level > threshold);
  if (first < 0) throw new Error("Scene narration is silent");
  let last = levels.length - 1;
  while (levels[last] <= threshold) last -= 1;
  const start = Math.max(0, first - Math.round(LEAD_SEC / FRAME_SEC));
  const end = Math.min(levels.length, last + 1 + Math.round(TAIL_SEC / FRAME_SEC));

  const pauses = findPauses(levels, first, last, threshold);
  const weights = phrases.map(speechWeight);
  const cuts = [start];
  let from = first;
  for (let index = 0; index < phrases.length - 1; index += 1) {
    const remaining = weights.slice(index).reduce((sum, value) => sum + value, 0);
    const expected = from + ((last - from) * weights[index]) / remaining;
    from = chooseCut({ levels, pauses, expected, from, last, punctuated: /[。、！？!?，,]$/.test(phrases[index].trim()), left: phrases.length - 1 - index });
    cuts.push(from);
  }
  cuts.push(end);
  return phrases.map((_, index) => buildWav({ ...audio, data: audio.data.subarray(cuts[index] * frameBytes, cuts[index + 1] * frameBytes) }));
}

function frameLevels(data: Buffer, frameBytes: number): number[] {
  const levels: number[] = [];
  for (let offset = 0; offset + frameBytes <= data.length; offset += frameBytes) {
    let sum = 0;
    for (let position = offset; position < offset + frameBytes; position += 2) sum += data.readInt16LE(position) ** 2;
    levels.push(Math.sqrt(sum / (frameBytes / 2)));
  }
  return levels;
}

type Pause = { start: number; end: number };

function findPauses(levels: number[], first: number, last: number, threshold: number): Pause[] {
  const pauses: Pause[] = [];
  let start: number | undefined;
  for (let index = first; index <= last; index += 1) {
    if (levels[index] <= threshold) start ??= index;
    else if (start !== undefined) {
      if (index - start >= MIN_PAUSE_SEC / FRAME_SEC) pauses.push({ start, end: index });
      start = undefined;
    }
  }
  return pauses;
}

function chooseCut(input: {
  levels: number[]; pauses: Pause[]; expected: number; from: number; last: number; punctuated: boolean; left: number;
}): number {
  const { levels, pauses, expected, from, last, punctuated, left } = input;
  const minimum = MIN_PHRASE_SEC / FRAME_SEC;
  const earliest = Math.round(from + minimum);
  const latest = Math.round(last - minimum * left);
  const reach = Math.max(60, Math.min(expected - from, last - expected) * (punctuated ? 0.5 : 0.25));
  let best: { cut: number; score: number } | undefined;
  for (const pause of pauses) {
    const cut = Math.max(pause.start, pause.end - 5);
    const distance = Math.abs((pause.start + pause.end) / 2 - expected);
    if (cut < earliest || cut > latest || distance > reach) continue;
    const score = Math.min(pause.end - pause.start, 60) * (punctuated ? 3 : 1) - distance;
    if (!best || score > best.score) best = { cut, score };
  }
  if (best) return best.cut;
  let quietest = Math.min(latest, Math.max(earliest, Math.round(expected)));
  for (let index = Math.max(earliest, quietest - 20); index <= Math.min(latest, quietest + 20); index += 1) {
    if (levels[index] < levels[quietest]) quietest = index;
  }
  return quietest;
}
