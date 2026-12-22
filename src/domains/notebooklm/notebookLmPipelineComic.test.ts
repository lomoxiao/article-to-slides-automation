import test from "node:test";
import assert from "node:assert/strict";
import { mkdir, mkdtemp } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";

// config は import 時に process.env を parse するため、動的 import の前に設定する。
process.env.NOTEBOOKLM_NOTEBOOK_ID = "0b7d8a1c-1111-4222-8333-444455556666";
process.env.MANGA_NBLM_GENERATOR = "comic";

// ロックは cwd 相対のため、実データの jobs/ に触れないよう一時ディレクトリへ chdir する。
process.chdir(await mkdtemp(path.join(tmpdir(), "nblm-comic-test-")));
await mkdir(path.join("jobs", "manga"), { recursive: true });

const { runNotebookLmSourceSync } = await import("./notebookLmPipeline.js");
type NotebookLmSession = import("./notebookLmDriver.js").NotebookLmSession;
type DriverFailure = import("./notebookLmDriver.js").DriverFailure;
type MangaJob = import("../../types/manga.js").MangaJob;

const ARTIFACT_A = "aaaaaaaa-1111-4222-8333-444455556666";

async function makeJob(): Promise<MangaJob> {
  const jobDir = await mkdtemp(path.join(tmpdir(), "nblm-comic-test-"));
  return {
    id: "test-job",
    url: "https://example.com/article",
    pages: 5,
    artStyle: "F",
    treatment: "B",
    createdAt: new Date().toISOString(),
    updatedAt: new Date().toISOString(),
    jobDir
  };
}

type TriggerResult = { ok: true; value: undefined } | { ok: false; failure: DriverFailure };

function fakeSession(
  calls: { comic: number; chat: number; beforeIds?: string[] },
  triggerComic?: () => Promise<TriggerResult>
) {
  const ok = async () => ({ ok: true as const, value: undefined });
  return {
    syncSources: ok,
    snapshotArtifacts: async () => ({
      ok: true as const,
      value: { studioFound: true, items: [{ id: ARTIFACT_A, text: "既存コミック" }] }
    }),
    triggerComic: async (beforeIds: string[]) => {
      calls.comic += 1;
      calls.beforeIds = beforeIds;
      return triggerComic ? triggerComic() : ok();
    },
    triggerStep3: async () => {
      calls.chat += 1;
      return ok();
    },
    reload: ok,
    close: async () => {}
  } as unknown as NotebookLmSession;
}

const noRecord = async () => {};
const noNotify = async () => {};

test("comic mode presses the comic tile once and never sends the chat trigger", async () => {
  const job = await makeJob();
  const calls = { comic: 0, chat: 0 };
  const outcome = await runNotebookLmSourceSync(
    { job },
    {
      openSession: async () => ({ ok: true, value: fakeSession(calls) }),
      recordExpired: noRecord,
      notifyFallback: noNotify
    }
  );

  assert.equal(outcome.status, "executed");
  assert.equal(outcome.job.nblmPhase, "deck_wait");
  assert.deepEqual(outcome.job.nblmArtifactsBefore, [ARTIFACT_A]);
  assert.deepEqual(calls, { comic: 1, chat: 0, beforeIds: [ARTIFACT_A] });
});

test("comic mode does not reopen or press again when the press was not accepted", async () => {
  const job = await makeJob();
  const calls = { comic: 0, chat: 0 };
  let opens = 0;
  const outcome = await runNotebookLmSourceSync(
    { job },
    {
      openSession: async () => {
        opens += 1;
        return {
          ok: true,
          value: fakeSession(calls, async () => ({
            ok: false,
            failure: { kind: "generation_failed", detail: "「生成」を押した後 60 秒以内にコミック生成が始まりませんでした" }
          }))
        };
      },
      recordExpired: noRecord,
      notifyFallback: noNotify
    }
  );

  assert.equal(outcome.status, "failed");
  assert.equal(outcome.failureKind, "generation_failed");
  assert.equal(outcome.job.nblmPhase, "failed");
  assert.equal(opens, 1);
  assert.equal(calls.comic, 1);
});

test("comic mode precondition failure neither retries nor falls back to claude --chrome", async () => {
  const job = await makeJob();
  const calls = { comic: 0, chat: 0 };
  let opens = 0;
  let legacy = 0;
  let notified = 0;
  const outcome = await runNotebookLmSourceSync(
    { job },
    {
      openSession: async () => {
        opens += 1;
        return {
          ok: true,
          value: fakeSession(calls, async () => ({
            ok: false,
            failure: { kind: "ui_mismatch", detail: "チェックされていないソースがあります" }
          }))
        };
      },
      legacySync: async () => {
        legacy += 1;
        return { status: "executed", detail: "NOTEBOOKLM_DONE" };
      },
      recordExpired: noRecord,
      notifyFallback: async () => {
        notified += 1;
      }
    }
  );

  assert.equal(outcome.status, "failed");
  assert.equal(outcome.failureKind, "ui_mismatch");
  assert.equal(outcome.job.nblmPhase, "failed");
  assert.equal(opens, 1);
  assert.deepEqual(calls, { comic: 1, chat: 0, beforeIds: [ARTIFACT_A] });
  assert.equal(legacy, 0);
  assert.equal(notified, 0);
});
