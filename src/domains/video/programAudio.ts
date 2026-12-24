import path from "node:path";
import { measureLoudness, probeDuration, runFfmpeg } from "./media.js";

const TARGET_LUFS = -15;
const VOICE_LUFS = -16;
const BGM_LUFS = -33;
const PEAK_LIMIT_DB = -2;
const BGM_START_SEC = 0.07;
const BGM_END_SEC = 44.6;
const BGM_CROSSFADE_SEC = 3;
const BGM_FADE_OUT_SEC = 2.5;
const WHOOSH_LEAD_SEC = 0.08;
const POP_DELAY_SEC = 0.74;

const audioAsset = (name: string) => path.resolve("assets", "video", "audio", name);

export function soundEffectTimes(sceneStarts: number[]): { whoosh: number[]; pop: number[] } {
  return {
    whoosh: sceneStarts.slice(1).map((start) => Math.max(0, start - WHOOSH_LEAD_SEC)),
    pop: sceneStarts.map((start) => start + POP_DELAY_SEC)
  };
}

export function buildMixFilter(input: {
  durationSec: number; voiceGainDb: number; bgmGainDb: number; sceneStarts: number[]; bgm: boolean;
}): string {
  const { whoosh, pop } = soundEffectTimes(input.sceneStarts);
  const format = "aresample=48000,aformat=sample_fmts=fltp:channel_layouts=stereo";
  const effects = (source: string, name: string, times: number[], gainDb: number) => times.length === 0 ? [] : [
    `[${source}]${format},volume=${gainDb}dB,asplit=${times.length}${times.map((_, index) => `[${name}s${index}]`).join("")}`,
    ...times.map((time, index) => `[${name}s${index}]adelay=${Math.round(time * 1_000)}:all=1[${name}${index}]`)
  ];
  const chains = [
    `[0:a]${format},volume=${input.voiceGainDb.toFixed(2)}dB[voice]`,
    ...effects("1:a", "whoosh", whoosh, -9),
    ...effects("2:a", "pop", pop, -14)
  ];
  const labels = ["voice", ...whoosh.map((_, index) => `whoosh${index}`), ...pop.map((_, index) => `pop${index}`)];
  if (input.bgm) {
    const fadeOutStart = Math.max(0, input.durationSec - BGM_FADE_OUT_SEC);
    chains.push(
      `[3:a]${format},atrim=${BGM_START_SEC}:${BGM_END_SEC},asetpts=PTS-STARTPTS,asplit=2[bgma][bgmb]`,
      `[bgma][bgmb]acrossfade=d=${BGM_CROSSFADE_SEC}:c1=qsin:c2=qsin,atrim=0:${input.durationSec.toFixed(3)},volume=${input.bgmGainDb.toFixed(2)}dB,afade=t=in:d=1,afade=t=out:st=${fadeOutStart.toFixed(3)}:d=${BGM_FADE_OUT_SEC}[bgm]`
    );
    labels.push("bgm");
  }
  chains.push(`${labels.map((name) => `[${name}]`).join("")}amix=inputs=${labels.length}:duration=first:normalize=0[mix]`);
  return chains.join(";");
}

export async function mixProgramAudio(input: {
  narrationPath: string; outputPath: string; sceneDurations: number[]; bgm: boolean;
}): Promise<{ integratedLufs: number; truePeakDb: number }> {
  const bgmPath = audioAsset("bgm.mp3");
  const [durationSec, voice, music] = await Promise.all([
    probeDuration(input.narrationPath),
    measureLoudness(input.narrationPath),
    input.bgm ? measureLoudness(bgmPath) : undefined
  ]);
  let cursor = 0;
  const sceneStarts = input.sceneDurations.map((duration) => { const start = cursor; cursor += duration; return start; });
  const filter = buildMixFilter({
    durationSec, sceneStarts, bgm: input.bgm,
    voiceGainDb: VOICE_LUFS - voice.integratedLufs,
    bgmGainDb: music ? BGM_LUFS - music.integratedLufs : 0
  });
  const premixPath = path.join(path.dirname(input.outputPath), "program.premix.wav");
  await runFfmpeg([
    "-y", "-i", input.narrationPath, "-i", audioAsset("whoosh.mp3"), "-i", audioAsset("pop.mp3"), ...(input.bgm ? ["-i", bgmPath] : []),
    "-filter_complex", filter, "-map", "[mix]", "-t", durationSec.toFixed(6), "-c:a", "pcm_f32le", premixPath
  ]);
  const premix = await measureLoudness(premixPath);
  // alimiter はサンプルピークしか見ないため、192kHz に上げて true peak に近づける。
  await runFfmpeg([
    "-y", "-i", premixPath, "-af",
    `volume=${(TARGET_LUFS - premix.integratedLufs).toFixed(2)}dB,aresample=192000,alimiter=limit=${PEAK_LIMIT_DB}dB:level=disabled,aresample=48000`,
    "-c:a", "pcm_s16le", input.outputPath
  ]);
  return measureLoudness(input.outputPath);
}
