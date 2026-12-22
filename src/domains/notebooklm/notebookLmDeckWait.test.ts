import test from "node:test";
import assert from "node:assert/strict";
import { mkdtemp } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";

// config は import 時に process.env を parse するため、動的 import の前に設定する。
// ポーリング間隔を 1ms にして waitForNewArtifact の打ち切りロジックを高速に検証する。
process.env.NOTEBOOKLM_NOTEBOOK_ID = "0b7d8a1c-1111-4222-8333-444455556666";
process.env.MANGA_DECK_POLL_INTERVAL_MS = "1";

const { NotebookLmSession, NEW_ARTIFACT_APPEAR_RETRIES, artifactUrl } =
  await import("./notebookLmDriver.js");

const NOTEBOOK_ID = "0b7d8a1c-1111-4222-8333-444455556666";
const ARTIFACT_NEW = "aaaaaaaa-1111-4222-8333-444455556666";

type Snapshot = { studioFound: boolean; items: { id: string | null; text: string }[]; generating?: boolean };

/**
 * ブラウザ無しで waitForNewArtifact を駆動するテスト用セッション。
 * snapshots を順に返し、最後の要素は以降も返し続ける。
 */
async function makeSession(snapshots: Snapshot[]) {
  const jobDir = await mkdtemp(path.join(tmpdir(), "nblm-deckwait-test-"));
  // page はスクリーンショット失敗(=保存スキップ)だけできれば十分。
  const fakePage = { screenshot: async () => { throw new Error("no browser in test"); } };
  const session = new NotebookLmSession(
    null as never,
    fakePage as never,
    NOTEBOOK_ID,
    jobDir,
    () => {}
  );

  const calls = { snapshot: 0, reload: 0, unavailable: 0 };
  session.snapshotArtifacts = async () => {
    const value = snapshots[Math.min(calls.snapshot, snapshots.length - 1)];
    calls.snapshot += 1;
    return { ok: true as const, value };
  };
  session.reload = async () => {
    calls.reload += 1;
    return { ok: true as const, value: undefined };
  };
  (session as unknown as { isUnavailableVisible: () => Promise<boolean> }).isUnavailableVisible = async () => {
    calls.unavailable += 1;
    return false;
  };

  return { session, calls };
}

const empty: Snapshot = { studioFound: true, items: [] };
const generating: Snapshot = { studioFound: true, items: [{ id: ARTIFACT_NEW, text: "生成中..." }] };
const ready: Snapshot = { studioFound: true, items: [{ id: ARTIFACT_NEW, text: "漫画デック 12スライド" }] };

test("waitForNewArtifact fails after initial check + 3 re-checks with no new deck", async () => {
  const { session, calls } = await makeSession([empty]);
  const result = await session.waitForNewArtifact([]);

  assert.ok(!result.ok);
  assert.equal(result.failure.kind, "generation_failed");
  assert.match(result.failure.detail, /新規デックが出現しません/);
  // 初回 + NEW_ARTIFACT_APPEAR_RETRIES 回の確認で打ち切る(それ以上ポーリングしない)。
  assert.equal(calls.snapshot, 1 + NEW_ARTIFACT_APPEAR_RETRIES);
  assert.equal(calls.reload, NEW_ARTIFACT_APPEAR_RETRIES);
});

test("waitForNewArtifact keeps waiting once a generating deck appears, then succeeds", async () => {
  const { session } = await makeSession([empty, empty, generating, generating, ready]);
  const result = await session.waitForNewArtifact([]);

  assert.ok(result.ok);
  assert.equal(result.value, artifactUrl(NOTEBOOK_ID, ARTIFACT_NEW));
});

test("strict (comic) wait does not register a blank or still-generating comic", async () => {
  const blankBusy: Snapshot = { studioFound: true, generating: true, items: [{ id: ARTIFACT_NEW, text: "" }] };
  const titledBusy: Snapshot = { studioFound: true, generating: true, items: [{ id: ARTIFACT_NEW, text: "Suica" }] };
  const blankIdle: Snapshot = { studioFound: true, generating: false, items: [{ id: ARTIFACT_NEW, text: "" }] };
  const done: Snapshot = { studioFound: true, generating: false, items: [{ id: ARTIFACT_NEW, text: "Suica" }] };
  const { session, calls } = await makeSession([blankBusy, titledBusy, blankIdle, done]);

  const result = await session.waitForNewArtifact([], { strict: true });

  assert.ok(result.ok);
  assert.equal(result.value, artifactUrl(NOTEBOOK_ID, ARTIFACT_NEW));
  assert.equal(calls.snapshot, 4);
  // コミックはチャットを使わないので回答不能表示は見ない。
  assert.equal(calls.unavailable, 0);
});

test("strict wait keeps waiting while the panel shows generating without an identifiable item", async () => {
  const before = "bbbbbbbb-1111-4222-8333-444455556666";
  const panelBusy: Snapshot = { studioFound: true, generating: true, items: [{ id: before, text: "既存" }] };
  const done: Snapshot = {
    studioFound: true,
    generating: false,
    items: [{ id: ARTIFACT_NEW, text: "JPYC" }, { id: before, text: "既存" }]
  };
  // 未出現の打ち切り(初回+3回)を超える回数だけ、ID の無い生成中表示が続く。
  const { session } = await makeSession([panelBusy, panelBusy, panelBusy, panelBusy, panelBusy, done]);

  const result = await session.waitForNewArtifact([before], { strict: true });

  assert.ok(result.ok);
  assert.equal(result.value, artifactUrl(NOTEBOOK_ID, ARTIFACT_NEW));
});

/** goto のたびに landings を順に「着地先 URL」とする偽ページ。ノートブック UI 要素は常に見える扱い。 */
async function makeReloadSession(landings: string[]) {
  const jobDir = await mkdtemp(path.join(tmpdir(), "nblm-reload-test-"));
  const gotos: string[] = [];
  let current = "about:blank";
  const fakePage = {
    screenshot: async () => {
      throw new Error("no browser in test");
    },
    goto: async (url: string) => {
      gotos.push(url);
      current = landings[Math.min(gotos.length - 1, landings.length - 1)];
    },
    url: () => current,
    locator: () => ({ first: () => ({ isVisible: async () => true }) })
  };
  const session = new NotebookLmSession(null as never, fakePage as never, NOTEBOOK_ID, jobDir, () => {});
  return { session, gotos };
}

const NOTEBOOK_PAGE = `https://notebook.google.com/notebook/${NOTEBOOK_ID}`;
const LIST_PAGE = "https://notebook.google.com/";

test("reload opens the notebook URL directly instead of reloading the current page", async () => {
  const { session, gotos } = await makeReloadSession([NOTEBOOK_PAGE]);

  const result = await session.reload();

  assert.ok(result.ok);
  assert.deepEqual(gotos, [NOTEBOOK_PAGE]);
});

test("reload opens the notebook URL once more when it lands on the notebook list", async () => {
  const { session, gotos } = await makeReloadSession([LIST_PAGE, NOTEBOOK_PAGE]);

  const result = await session.reload();

  assert.ok(result.ok);
  assert.deepEqual(gotos, [NOTEBOOK_PAGE, NOTEBOOK_PAGE]);
});

test("reload gives up as ui_mismatch after the second landing is still not the notebook", async () => {
  const { session, gotos } = await makeReloadSession([LIST_PAGE, LIST_PAGE, NOTEBOOK_PAGE]);

  const result = await session.reload();

  assert.ok(!result.ok);
  assert.equal(result.failure.kind, "ui_mismatch");
  assert.equal(gotos.length, 2);
});

type Probe ={ dialogOpen: boolean; ids: string[]; generating: boolean; messages: string[] };

async function makeAcceptSession(probes: Probe[]) {
  const { session } = await makeSession([empty]);
  let calls = 0;
  (session as unknown as { probeComicAccept: () => Promise<Probe> }).probeComicAccept = async () => {
    const probe = probes[Math.min(calls, probes.length - 1)];
    calls += 1;
    return probe;
  };
  return { session, probeCalls: () => calls };
}

test("waitForComicAccepted succeeds once the dialog closes and a new comic item appears", async () => {
  const before = "bbbbbbbb-1111-4222-8333-444455556666";
  const { session, probeCalls } = await makeAcceptSession([
    { dialogOpen: true, ids: [before], generating: false, messages: [] },
    { dialogOpen: false, ids: [before], generating: false, messages: [] },
    { dialogOpen: false, ids: [ARTIFACT_NEW, before], generating: true, messages: [] }
  ]);

  const result = await session.waitForComicAccepted([before], { timeoutMs: 1_000, pollMs: 1 });

  assert.ok(result.ok);
  assert.equal(probeCalls(), 3);
});

test("waitForComicAccepted fails as generation_failed with on-screen messages when nothing starts", async () => {
  const before = "bbbbbbbb-1111-4222-8333-444455556666";
  const { session } = await makeAcceptSession([
    { dialogOpen: false, ids: [before], generating: false, messages: ["本日の生成上限に達しました"] }
  ]);

  const result = await session.waitForComicAccepted([before], { timeoutMs: 20, pollMs: 1 });

  assert.ok(!result.ok);
  assert.equal(result.failure.kind, "generation_failed");
  assert.match(result.failure.detail, /押し直しはしません/);
  assert.match(result.failure.detail, /本日の生成上限に達しました/);
});

test("non-strict wait still treats a blank new item as ready (slide deck behavior unchanged)", async () => {
  const blankBusy: Snapshot = { studioFound: true, generating: true, items: [{ id: ARTIFACT_NEW, text: "" }] };
  const { session, calls } = await makeSession([blankBusy]);

  const result = await session.waitForNewArtifact([]);

  assert.ok(result.ok);
  assert.equal(calls.snapshot, 1);
});
