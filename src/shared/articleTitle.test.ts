import test from "node:test";
import assert from "node:assert/strict";
import type { Database } from "firebase-admin/database";
import { hasJapanese, isPlaceholderTitle, resolveTitleChange } from "./articleTitle.js";
import {
  registerArticle,
  replacePlaceholderTitle,
  upsertMangaArtifact,
  upsertSlideArtifact,
  upsertVideoArtifact
} from "./firebaseArticleStore.js";

const X_URL = "https://x.com/someone/status/1234567890?s=12";
const WEB_URL = "https://example.com/post";
const JA = "AI時代の10X思考";

type Article = Record<string, unknown>;

/** 記事1件だけの疑似データベース。transaction は実物と同じく、初回は手元の値なし(null)で呼ぶ。 */
function fakeDb(initial?: Article) {
  const state = { article: initial ? { ...initial } : undefined as Article | undefined, updates: [] as Article[] };
  const hooks: { afterGet?: () => void } = {};
  const ref = {
    get: async () => {
      const value = state.article ? { ...state.article } : null;
      hooks.afterGet?.();
      return { exists: () => value !== null, val: () => value };
    },
    update: async (patch: Article) => {
      state.updates.push(patch);
      state.article = { ...state.article, ...patch };
    },
    child: (key: string) => ({
      transaction: async (fn: (current: unknown) => unknown) => {
        if (fn(null) === undefined) return { committed: false };
        const actual = state.article?.[key] ?? null;
        const next = fn(actual);
        if (next === undefined) return { committed: false };
        state.article = { ...state.article, [key]: next };
        return { committed: true };
      }
    })
  };
  return { db: { ref: () => ref } as unknown as Database, state, hooks };
}

const manga = (url: string, title?: string) => ({ articleUrl: url, deckUrl: "", status: "processing" as const, title });
const video = (url: string, title?: string) => ({ articleUrl: url, videoUrl: "", status: "processing" as const, title });
const slides = (url: string, title?: string, completed?: boolean) => ({
  originalUrl: url,
  slidesStatus: completed ? ("completed" as const) : ("processing" as const),
  title,
  replaceNonJapaneseTitle: completed
});

test("空・サイト名・URL は仮のタイトルとして扱う", () => {
  for (const title of [undefined, null, "", "  ", "x.com", X_URL, "https://x.com/someone/status/1234567890"]) {
    assert.equal(isPlaceholderTitle(title, X_URL), true, String(title));
  }
  for (const title of [JA, "How the team uses Artifacts", "https://example.com を読み解く", "https://example.comの使い方"]) {
    assert.equal(isPlaceholderTitle(title, X_URL), false, title);
  }
  assert.equal(isPlaceholderTitle("text:txt_0123456789ab", "text:txt_0123456789ab"), true);
});

test("URL の候補は、上書き指定があっても書かない", () => {
  assert.equal(resolveTitleChange({ current: JA, candidate: X_URL, canonicalUrl: X_URL, overwrite: "always" }), undefined);
  assert.equal(
    resolveTitleChange({ current: "English title", candidate: X_URL, canonicalUrl: X_URL, overwrite: "unless-japanese" }),
    undefined
  );
  assert.equal(resolveTitleChange({ current: "x.com", candidate: X_URL, canonicalUrl: X_URL }), undefined);
  assert.equal(resolveTitleChange({ current: "", candidate: X_URL, canonicalUrl: X_URL }), "x.com");
});

test("漫画・動画・スライド開始時は、日本語タイトルを変えず、更新にも含めない", async () => {
  for (const candidate of [X_URL, "元記事のタイトル", undefined]) {
    const { db, state } = fakeDb({ title: JA });
    await upsertMangaArtifact(manga(X_URL, candidate), db);
    await upsertVideoArtifact(video(X_URL, candidate), db);
    await upsertSlideArtifact(slides(X_URL, candidate), db);
    assert.equal(state.article?.title, JA);
    assert.equal(state.updates.length, 3);
    assert.ok(state.updates.every((patch) => !("title" in patch)));
  }
});

test("仮のタイトルなら、漫画・動画・スライド開始時に元記事のタイトルで埋める", async () => {
  for (const current of ["", "example.com", WEB_URL]) {
    for (const write of [
      (db: Database) => upsertMangaArtifact(manga(WEB_URL, "元記事"), db),
      (db: Database) => upsertVideoArtifact(video(WEB_URL, "元記事"), db),
      (db: Database) => upsertSlideArtifact(slides(WEB_URL, "元記事"), db)
    ]) {
      const { db, state } = fakeDb({ title: current });
      await write(db);
      assert.equal(state.article?.title, "元記事");
    }
  }
});

test("ひらがな・カタカナ・漢字が1文字でもあれば日本語とみなす", () => {
  for (const title of ["まとめ", "ガイド", "入門", "ｶﾞｲﾄﾞ", "Claude Code × Codex 入門", "国内AIエージェント動向｜Yasuhito Morimoto"]) {
    assert.equal(hasJapanese(title), true, title);
  }
  for (const title of ["", "How the team uses Artifacts", "GPT-5.6 — What's new? 🚀", "Ｆｕｌｌ ｗｉｄｔｈ"]) {
    assert.equal(hasJapanese(title), false, title);
  }
});

test("スライド完成時: 英語・URL・空・サイト名は、スライドのタイトルに置き換える", async () => {
  for (const current of ["How the Claude Code team uses Artifacts", X_URL, "", "x.com"]) {
    const { db, state } = fakeDb({ title: current });
    await upsertSlideArtifact(slides(X_URL, JA, true), db);
    assert.equal(state.article?.title, JA, current);
  }
  const created = fakeDb();
  await upsertSlideArtifact(slides(X_URL, JA, true), created.db);
  assert.equal(created.state.article?.title, JA);
});

test("スライド完成時: 日本語の元タイトルは、英字が多くても残す", async () => {
  for (const current of [
    "みずほFGがAIエージェント3000体構想",
    "Claude Codeを2時間おきに回してVS Code拡張mdエディタを育てるLoop Engineering実践",
    "Claude Code × Codex 入門"
  ]) {
    const { db, state } = fakeDb({ title: current });
    await upsertSlideArtifact(slides(WEB_URL, JA, true), db);
    assert.equal(state.article?.title, current);
    assert.ok(!("title" in state.updates[0]));
    assert.equal((state.article?.slides as { status: string }).status, "completed");
  }
});

test("スライドにタイトルが無ければ、完成時も今のタイトルを変えない", async () => {
  const { db, state } = fakeDb({ title: "Original title" });
  await upsertSlideArtifact(slides(WEB_URL, undefined, true), db);
  assert.equal(state.article?.title, "Original title");
});

test("同時に生成: スライド完成の書き込み中に日本語の元タイトルが入ったら、それを残す", async () => {
  const { db, state, hooks } = fakeDb({ title: "example.com" });
  hooks.afterGet = () => {
    state.article = { ...state.article, title: "元記事" };
  };
  await upsertSlideArtifact(slides(WEB_URL, JA, true), db);
  assert.equal(state.article?.title, "元記事");
});

test("依頼から完成まで: 日本語の記事は元タイトル、英語と X の記事はスライドのタイトルになる", async () => {
  for (const [url, source, expected] of [
    [WEB_URL, "元記事のタイトル", "元記事のタイトル"],
    [WEB_URL, "Original title", JA],
    [X_URL, X_URL, JA]
  ]) {
    const { db, state } = fakeDb();
    await registerArticle({ url, registeredFrom: "viewer-url" }, db);
    await upsertVideoArtifact(video(url), db);
    await upsertMangaArtifact(manga(url), db);
    await upsertSlideArtifact(slides(url, source), db);
    await upsertSlideArtifact(slides(url, JA, true), db);
    await upsertVideoArtifact(video(url), db);
    await upsertMangaArtifact(manga(url, source), db);
    assert.equal(state.article?.title, expected);
  }
});

test("同時に生成: 漫画が読んだ直後にスライドが完成しても、日本語タイトルが残る", async () => {
  for (const write of [
    (db: Database) => upsertMangaArtifact(manga(WEB_URL, "元記事"), db),
    (db: Database) => upsertVideoArtifact(video(WEB_URL, "元記事"), db)
  ]) {
    const { db, state, hooks } = fakeDb({ title: "example.com" });
    hooks.afterGet = () => {
      state.article = { ...state.article, title: JA };
    };
    await write(db);
    assert.equal(state.article?.title, JA);
  }
});

test("未登録の記事でもタイトルに URL は入らない", async () => {
  const { db, state } = fakeDb();
  await upsertMangaArtifact(manga(X_URL, X_URL), db);
  assert.equal(state.article?.title, "x.com");
});

test("記事を保存し直しても日本語タイトルが残り、仮のタイトルなら埋まる", async () => {
  const kept = fakeDb({ title: JA });
  await registerArticle({ url: WEB_URL, title: "ページ名", registeredFrom: "bookmarklet" }, kept.db);
  assert.equal(kept.state.article?.title, JA);
  assert.ok(!("title" in kept.state.updates[0]));

  const filled = fakeDb({ title: "example.com" });
  await registerArticle({ url: WEB_URL, title: "ページ名", registeredFrom: "bookmarklet" }, filled.db);
  assert.equal(filled.state.article?.title, "ページ名");

  const created = fakeDb();
  await registerArticle({ url: WEB_URL, title: "ページ名", registeredFrom: "shortcut" }, created.db);
  assert.equal(created.state.article?.title, "ページ名");
});

test("束・深掘り・1日のまとめは「作成中」から正式なタイトルへ書き換わる", async () => {
  const url = "bundle:bnd_0123456789ab";
  const { db, state } = fakeDb();
  await registerArticle({ url, title: "2本の記事のまとめ（作成中）", registeredFrom: "bundle", overwriteTitle: true }, db);
  await registerArticle({ url, title: "正式なタイトル", registeredFrom: "bundle", overwriteTitle: true }, db);
  assert.equal(state.article?.title, "正式なタイトル");
});

test("受信箱の要約は、取得したタイトルが URL なら書かない", async () => {
  const { db, state } = fakeDb({ title: "x.com" });
  assert.equal(await replacePlaceholderTitle(X_URL, X_URL, db), false);
  assert.equal(state.article?.title, "x.com");
  assert.equal(await replacePlaceholderTitle(X_URL, "本当のタイトル", db), true);
  assert.equal(state.article?.title, "本当のタイトル");
  assert.equal(await replacePlaceholderTitle(X_URL, "別のタイトル", db), false);
});
