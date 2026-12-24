import { GeminiQuotaError, synthesizeChunk, type FetchLike, type GeminiTtsSettings } from "./geminiNarration.js";

const MAX_QUOTA_WAITS = 3;
const MAX_QUOTA_WAIT_SEC = 90;
const DAILY_RETRY_SEC = 60 * 60;

export type GeminiClientDeps = {
  /** apiKey は無料枠のプロジェクトのキー。 */
  settings: GeminiTtsSettings;
  /** 課金を有効にした別プロジェクトのキー。無ければ無料枠だけで動く。 */
  paidApiKey?: string;
  fetchImpl: FetchLike;
  now: () => Date;
  sleep: (ms: number) => Promise<void>;
  log: (message: string) => void;
};

/**
 * 無料枠のキーを先に使い、1 日の上限に当たったときだけ有料のキーで合成する。
 * 1 分あたりの上限は、待てば無料のまま続けられるので待つ。
 */
export class GeminiTtsClient {
  private freeBlockedUntil = 0;

  constructor(private readonly deps: GeminiClientDeps) {}

  async synthesize(text: string): Promise<{ wav: Buffer; paid: boolean }> {
    const { settings, paidApiKey } = this.deps;
    if (!paidApiKey) return { wav: await this.request(text, settings), paid: false };
    if (this.deps.now().getTime() >= this.freeBlockedUntil) {
      try {
        return { wav: await this.request(text, settings), paid: false };
      } catch (error) {
        if (!(error instanceof GeminiQuotaError)) throw error;
        const blockedSec = error.retryAfterSec ?? (error.daily ? DAILY_RETRY_SEC : 60);
        this.freeBlockedUntil = this.deps.now().getTime() + blockedSec * 1_000;
        this.deps.log(`free tier is exhausted; using the paid key: ${error.message}`);
      }
    }
    return { wav: await this.request(text, { ...settings, apiKey: paidApiKey }), paid: true };
  }

  private async request(text: string, settings: GeminiTtsSettings): Promise<Buffer> {
    let failures = 0;
    let waits = 0;
    for (;;) {
      try {
        return await synthesizeChunk(text, settings, this.deps.fetchImpl);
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
        if (failures >= 1 || /HTTP 40[0-4]/.test(message)) throw error;
        failures += 1;
        this.deps.log(`request failed; retrying once: ${message}`);
      }
    }
  }
}
