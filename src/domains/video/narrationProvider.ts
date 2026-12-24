import { access, readFile, writeFile } from "node:fs/promises";
import path from "node:path";
import { config } from "../../config.js";
import { spawnCli } from "../../shared/cliProcess.js";
import { normalizeNarrationForTts } from "./japaneseNarration.js";
import {
  GEMINI_TTS_PROVIDER_ID,
  GeminiQuotaError,
  addUsage,
  fileUsageStore,
  jstDate,
  synthesizeChunk,
  synthesizeWithGemini,
  withinDailyLimit,
  type FetchLike,
  type GeminiTtsSettings,
  type UsageStore
} from "./geminiNarration.js";

export const KOKORO_JA_PROVIDER_ID = "kokoro-misaki-ja";

export type NarrationSynthesisInput = {
  textFile: string;
  outputPath: string;
};

export type NarrationSynthesisResult = { providerId: string };

export interface NarrationProvider {
  readonly id: string;
  /** 戻り値は実際に使った合成方法(控えに切り替えた場合は控えの ID)。 */
  synthesize(input: NarrationSynthesisInput): Promise<NarrationSynthesisResult | void>;
}

class KokoroMisakiJaNarrationProvider implements NarrationProvider {
  readonly id = KOKORO_JA_PROVIDER_ID;

  async synthesize(input: NarrationSynthesisInput): Promise<NarrationSynthesisResult> {
    const sourceText = await readFile(input.textFile, "utf8");
    const normalizedText = normalizeNarrationForTts(sourceText);
    if (!normalizedText) throw new Error("Japanese narration is empty after normalization");

    const parsed = path.parse(input.textFile);
    const ttsTextFile = path.join(parsed.dir, `${parsed.name}.tts.txt`);
    await writeFile(ttsTextFile, normalizedText, "utf8");

    const python = path.resolve(config.video.ttsPython);
    const script = path.resolve("scripts", "kokoro-ja-tts.py");
    await access(python);
    await access(script);
    const result = await spawnCli(python, [
      script,
      "--text-file", ttsTextFile,
      "--output", input.outputPath,
      "--voice", config.video.ttsVoice,
      "--speed", String(config.video.ttsSpeed)
    ], {
      timeoutMs: config.video.jobTimeoutMs,
      killTree: true,
      shell: false,
      timeoutError: () => new Error(`Kokoro Japanese TTS timed out after ${config.video.jobTimeoutMs}ms`)
    });
    if (result.exitCode !== 0) {
      throw new Error(`Kokoro Japanese TTS failed with exit code ${result.exitCode}: ${result.stderr.trim()}`);
    }
    await access(input.outputPath);
    return { providerId: this.id };
  }
}

export type GeminiNarrationDeps = {
  settings: GeminiTtsSettings;
  maxCharsPerDay: number;
  fetchImpl: FetchLike;
  usage: UsageStore;
  fallback: NarrationProvider;
  now: () => Date;
  log: (message: string) => void;
};

/**
 * Gemini で合成し、失敗したとき・1日の上限を超えるときは控え(Kokoro)で作る。
 * 音声が作れないことより、合成方法が変わることを選ぶ。
 */
export class GeminiNarrationProvider implements NarrationProvider {
  readonly id = GEMINI_TTS_PROVIDER_ID;

  constructor(private readonly deps: GeminiNarrationDeps) {}

  async synthesize(input: NarrationSynthesisInput): Promise<NarrationSynthesisResult> {
    const text = (await readFile(input.textFile, "utf8")).trim();
    const today = jstDate(this.deps.now());
    const usage = await this.deps.usage.read();
    if (!withinDailyLimit(usage, today, text.length, this.deps.maxCharsPerDay)) {
      this.deps.log(`daily limit reached (${usage[today] ?? 0}/${this.deps.maxCharsPerDay} chars); using ${this.deps.fallback.id}`);
      return this.useFallback(input);
    }
    try {
      const { chars } = await synthesizeWithGemini({ text, outputPath: input.outputPath }, this.deps.settings, this.deps.fetchImpl);
      await this.deps.usage.write(addUsage(usage, today, chars)).catch(() => {});
      return { providerId: this.id };
    } catch (error) {
      this.deps.log(`failed; using ${this.deps.fallback.id}: ${error instanceof Error ? error.message : String(error)}`);
      return this.useFallback(input);
    }
  }

  private async useFallback(input: NarrationSynthesisInput): Promise<NarrationSynthesisResult> {
    const result = await this.deps.fallback.synthesize(input);
    return result ?? { providerId: this.deps.fallback.id };
  }
}

export type SceneNarratorDeps = Omit<GeminiNarrationDeps, "fallback"> & { sleep: (ms: number) => Promise<void> };

const MAX_QUOTA_WAITS = 3;
const MAX_QUOTA_WAIT_SEC = 90;

/** 合成済みの場面を残しておく場所。やり直しのときに同じ場面へ二重に課金しない。 */
export type SceneAudioStore = {
  load: (sceneIndex: number, text: string) => Promise<Buffer | undefined>;
  save: (sceneIndex: number, text: string, wav: Buffer) => Promise<void>;
};

/**
 * 動画のナレーションを場面ごとに Gemini で合成する。途中で声が変わらないように、
 * 1 場面でも作れなければ例外にし、控えへの切り替えは動画全体の単位で呼び出し側が行う。
 */
export class GeminiSceneNarrator {
  readonly id = GEMINI_TTS_PROVIDER_ID;

  constructor(private readonly deps: SceneNarratorDeps) {}

  get model(): string {
    return this.deps.settings.model;
  }

  get voice(): string {
    return this.deps.settings.voice;
  }

  async synthesizeScenes(texts: string[], store?: SceneAudioStore): Promise<Buffer[]> {
    const today = jstDate(this.deps.now());
    const wavs = await Promise.all(texts.map((text, index) => store?.load(index, text)));
    const total = texts.reduce((sum, text, index) => sum + (wavs[index] ? 0 : text.length), 0);
    const usage = await this.deps.usage.read();
    if (!withinDailyLimit(usage, today, total, this.deps.maxCharsPerDay)) {
      throw new Error(`Gemini TTS daily limit reached (${usage[today] ?? 0}/${this.deps.maxCharsPerDay} chars)`);
    }
    let sent = 0;
    try {
      for (const [index, text] of texts.entries()) {
        if (wavs[index]) continue;
        const wav = await this.synthesizeWithRetry(text);
        sent += text.length;
        wavs[index] = wav;
        await store?.save(index, text, wav);
      }
    } finally {
      if (sent > 0) await this.deps.usage.write(addUsage(await this.deps.usage.read(), today, sent)).catch(() => {});
    }
    return wavs as Buffer[];
  }

  private async synthesizeWithRetry(text: string): Promise<Buffer> {
    let failures = 0;
    let waits = 0;
    for (;;) {
      try {
        return await synthesizeChunk(text, this.deps.settings, this.deps.fetchImpl);
      } catch (error) {
        const message = error instanceof Error ? error.message : String(error);
        if (error instanceof GeminiQuotaError) {
          const waitSec = error.retryAfterSec ?? 60;
          if (error.daily || waitSec > MAX_QUOTA_WAIT_SEC || waits >= MAX_QUOTA_WAITS) throw error;
          waits += 1;
          this.deps.log(`${message}; waiting ${Math.ceil(waitSec) + 1}s`);
          await this.deps.sleep((Math.ceil(waitSec) + 1) * 1_000);
          continue;
        }
        if (failures >= 1) throw error;
        failures += 1;
        this.deps.log(`scene failed; retrying once: ${message}`);
      }
    }
  }
}

// HyperFrames remains the video renderer, but its generic eSpeak-based TTS path is intentionally unused.
export const kokoroProvider: NarrationProvider = new KokoroMisakiJaNarrationProvider();
let geminiProvider: NarrationProvider | undefined;
let warnedMissingKey = false;

function geminiDeps(): SceneNarratorDeps | undefined {
  const tts = config.tts;
  if (tts.provider !== "gemini") return undefined;
  if (!tts.gemini.apiKey) {
    if (!warnedMissingKey) {
      console.warn("[tts] TTS_PROVIDER=gemini but GEMINI_API_KEY is not set; using Kokoro");
      warnedMissingKey = true;
    }
    return undefined;
  }
  return {
    settings: {
      apiKey: tts.gemini.apiKey,
      model: tts.gemini.model,
      voice: tts.gemini.voice,
      style: tts.gemini.style,
      timeoutMs: tts.gemini.timeoutMs
    },
    maxCharsPerDay: tts.gemini.maxCharsPerDay,
    fetchImpl: (url, init) => fetch(url, init),
    usage: fileUsageStore(path.resolve(".runtime", "tts-usage.json")),
    now: () => new Date(),
    sleep: (ms) => new Promise((resolve) => setTimeout(resolve, ms)),
    log: (message) => console.warn(`[tts] gemini ${message}`)
  };
}

/**
 * 1日のまとめ・束などの音声の合成方法。TTS_PROVIDER=gemini かつ API キーがあれば Gemini
 * (失敗時は Kokoro に切り替わる)。それ以外は Kokoro。
 */
export function getNarrationProvider(): NarrationProvider {
  const deps = geminiDeps();
  if (!deps) return kokoroProvider;
  geminiProvider ??= new GeminiNarrationProvider({ ...deps, fallback: kokoroProvider });
  return geminiProvider;
}

/** 動画のナレーションを Gemini で作るときだけ返す。undefined なら Kokoro で句ごとに作る。 */
export function getSceneNarrator(): GeminiSceneNarrator | undefined {
  if (config.tts.gemini.scope !== "all") return undefined;
  const deps = geminiDeps();
  return deps && new GeminiSceneNarrator(deps);
}
