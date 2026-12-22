import test from "node:test";
import assert from "node:assert/strict";
import {
  ARTIFACT_SNAPSHOT_SCRIPT,
  COMIC_ACCEPT_PROBE_SCRIPT,
  SOURCE_CHECK_SCRIPT,
  artifactUrl,
  checkComicPreconditions,
  classifyComicAcceptance,
  classifyArtifactItem,
  diffNewArtifacts,
  isArtifactComplete,
  isNotebookPage
} from "./notebookLmDriver.js";

const NOTEBOOK_ID = "0b7d8a1c-1111-4222-8333-444455556666";
const ARTIFACT_A = "aaaaaaaa-1111-4222-8333-444455556666";
const ARTIFACT_B = "bbbbbbbb-1111-4222-8333-444455556666";

test("diffNewArtifacts returns only artifacts absent from the before snapshot", () => {
  const after = [
    { id: ARTIFACT_B, text: "新しいデック" },
    { id: ARTIFACT_A, text: "古いデック" },
    { id: null, text: "ID不明の項目" }
  ];

  const diff = diffNewArtifacts([ARTIFACT_A], after);

  assert.deepEqual(diff, [{ id: ARTIFACT_B, text: "新しいデック" }]);
});

test("diffNewArtifacts compares IDs case-insensitively", () => {
  const after = [{ id: ARTIFACT_A.toUpperCase(), text: "既存" }];

  assert.deepEqual(diffNewArtifacts([ARTIFACT_A], after), []);
});

test("diffNewArtifacts with empty before returns all identified artifacts", () => {
  const after = [
    { id: ARTIFACT_A, text: "a" },
    { id: null, text: "b" }
  ];

  assert.deepEqual(diffNewArtifacts([], after), [{ id: ARTIFACT_A, text: "a" }]);
});

test("classifyArtifactItem detects generating state", () => {
  assert.equal(classifyArtifactItem({ id: ARTIFACT_A, text: "スライドデックを生成中..." }), "generating");
  assert.equal(classifyArtifactItem({ id: ARTIFACT_A, text: "作成中です" }), "generating");
});

test("classifyArtifactItem detects generation failure over generating text", () => {
  assert.equal(classifyArtifactItem({ id: ARTIFACT_A, text: "生成に失敗しました(生成中に中断)" }), "generation_failed");
  assert.equal(classifyArtifactItem({ id: ARTIFACT_A, text: "生成エラー" }), "generation_failed");
});

test("classifyArtifactItem treats other text as ready", () => {
  assert.equal(classifyArtifactItem({ id: ARTIFACT_A, text: "漫画デック 12スライド" }), "ready");
});

test("ARTIFACT_SNAPSHOT_SCRIPT is a callable IIFE expression (not a bare function)", () => {
  // page.evaluate(string) は式評価なので、関数定義のままだと呼ばれず undefined を返す。
  // IIFE であること = 式全体が呼び出しで終わることを構文で保証する。
  assert.doesNotThrow(() => new Function(`return (${ARTIFACT_SNAPSHOT_SCRIPT})`));
  assert.match(ARTIFACT_SNAPSHOT_SCRIPT.trimEnd(), /\)\(\)$/);
});

test("classifyArtifactItem treats the comic in-progress label as generating", () => {
  assert.equal(
    classifyArtifactItem({ id: ARTIFACT_A, text: "progress_activity コミックを生成しています... 5 件のソースに基づく" }),
    "generating"
  );
});

test("isArtifactComplete strict mode rejects empty text and panel-wide generating", () => {
  const titled = { id: ARTIFACT_A, text: "なぜSuicaアプリ予算の7割は「裏側」なのか？" };
  const blank = { id: ARTIFACT_A, text: "" };
  const idle = { studioFound: true, items: [titled], generating: false };
  const busy = { studioFound: true, items: [titled], generating: true };

  assert.equal(isArtifactComplete(titled, idle, true), true);
  assert.equal(isArtifactComplete(blank, idle, true), false);
  assert.equal(isArtifactComplete(titled, busy, true), false);
  // 非 strict(スライドデック)は従来どおり項目テキストだけで判定する。
  assert.equal(isArtifactComplete(blank, busy, false), true);
});

test("checkComicPreconditions passes only when all sources are checked and the dialog count matches", () => {
  const sources = [
    { title: "step1-output", checked: true },
    { title: "step2-output", checked: true },
    { title: "キャラクターシート_ハル.png", checked: true }
  ];

  assert.equal(checkComicPreconditions(sources), undefined);
  assert.equal(checkComicPreconditions(sources, "3 件のソース"), undefined);
  assert.match(checkComicPreconditions(sources, "2 件のソース") ?? "", /一致しません/);
  assert.match(checkComicPreconditions(sources, null) ?? "", /読み取れません/);
  assert.match(
    checkComicPreconditions([...sources.slice(0, 2), { title: "README_使い方.md", checked: false }]) ?? "",
    /README_使い方\.md/
  );
  assert.match(checkComicPreconditions(sources.slice(1)) ?? "", /step1-output/);
  assert.match(checkComicPreconditions([{ title: "step1-output", checked: null }, sources[1]]) ?? "", /チェック/);
  assert.match(checkComicPreconditions([]) ?? "", /読み取れません/);
});

test("classifyComicAcceptance needs the dialog closed and a new item or generating label", () => {
  const base = { dialogOpen: false, ids: [ARTIFACT_A], generating: false, messages: [] };

  assert.equal(classifyComicAcceptance([ARTIFACT_A], base), "not_yet");
  assert.equal(classifyComicAcceptance([ARTIFACT_A], { ...base, ids: [ARTIFACT_B, ARTIFACT_A] }), "accepted");
  assert.equal(classifyComicAcceptance([ARTIFACT_A], { ...base, generating: true }), "accepted");
  assert.equal(classifyComicAcceptance([ARTIFACT_A.toUpperCase()], base), "not_yet");
  // ダイアログが開いたままなら、新しい項目が見えていても受付とみなさない。
  assert.equal(classifyComicAcceptance([ARTIFACT_A], { ...base, dialogOpen: true, generating: true }), "not_yet");
});

test("COMIC_ACCEPT_PROBE_SCRIPT is a callable IIFE expression", () => {
  assert.doesNotThrow(() => new Function(`return (${COMIC_ACCEPT_PROBE_SCRIPT})`));
  assert.match(COMIC_ACCEPT_PROBE_SCRIPT.trimEnd(), /\)\(\)$/);
});

test("SOURCE_CHECK_SCRIPT is a callable IIFE expression", () => {
  assert.doesNotThrow(() => new Function(`return (${SOURCE_CHECK_SCRIPT})`));
  assert.match(SOURCE_CHECK_SCRIPT.trimEnd(), /\)\(\)$/);
});

test("isNotebookPage accepts only the target notebook, not the notebook list", () => {
  assert.equal(isNotebookPage(`https://notebook.google.com/notebook/${NOTEBOOK_ID}`, NOTEBOOK_ID), true);
  assert.equal(isNotebookPage(`https://notebook.google.com/notebook/${NOTEBOOK_ID}/artifact/${ARTIFACT_A}`, NOTEBOOK_ID), true);
  assert.equal(isNotebookPage(`https://notebooklm.google.com/notebook/${NOTEBOOK_ID}?hl=ja`, NOTEBOOK_ID), true);
  assert.equal(isNotebookPage("https://notebook.google.com/", NOTEBOOK_ID), false);
  assert.equal(isNotebookPage(`https://notebook.google.com/notebook/${ARTIFACT_A}`, NOTEBOOK_ID), false);
  assert.equal(isNotebookPage("https://accounts.google.com/ServiceLogin", NOTEBOOK_ID), false);
  assert.equal(isNotebookPage("not a url", NOTEBOOK_ID), false);
});

test("artifactUrl builds the shareable base URL", () => {
  assert.equal(
    artifactUrl(NOTEBOOK_ID, ARTIFACT_A),
    `https://notebook.google.com/notebook/${NOTEBOOK_ID}/artifact/${ARTIFACT_A}`
  );
});
