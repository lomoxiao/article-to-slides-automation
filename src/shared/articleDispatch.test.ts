import test from "node:test";
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { parseArticleDispatch, publicRegisterResult, redactDispatchError } from "./articleDispatch.js";

const URL_VALUE = "https://example.com/private-article?id=1";
const event = (client_payload: unknown) => JSON.stringify({ action: "register-article", client_payload });

test("記事の登録依頼: iPhone のショートカットの内容を読む", () => {
  assert.deepEqual(parseArticleDispatch(event({ url: ` ${URL_VALUE} `, from: "shortcut" })), {
    url: URL_VALUE,
    title: undefined,
    headline: undefined,
    registeredFrom: "shortcut"
  });
});

test("記事の登録依頼: タイトル・見出し・保存元を受け取り、知らない保存元は丸める", () => {
  assert.deepEqual(parseArticleDispatch(event({ url: URL_VALUE, title: "題名", headline: "見出し", from: "bookmarklet" })), {
    url: URL_VALUE,
    title: "題名",
    headline: "見出し",
    registeredFrom: "bookmarklet"
  });
  assert.equal(parseArticleDispatch(event({ url: URL_VALUE, title: "", from: "other" })).registeredFrom, "shortcut");
});

test("記事の登録依頼: URL が無い・JSON が壊れているときは、中身を含まないエラーにする", () => {
  for (const payload of [undefined, null, {}, { url: "  " }, { url: 1 }]) {
    assert.throws(() => parseArticleDispatch(event(payload)), { message: "client_payload.url is required" });
  }
  assert.throws(() => parseArticleDispatch(`{"url":"${URL_VALUE}"`), { message: "event file is not valid JSON" });
});

test("記事の登録依頼: 結果の表示に URL を含めない", () => {
  const result = publicRegisterResult({ articleId: "url_0123456789ab", canonicalUrl: URL_VALUE, sourceKind: "web", isNew: true });
  assert.deepEqual(result, { ok: true, articleId: "url_0123456789ab", sourceKind: "web", isNew: true });
});

test("記事の登録依頼: エラー文の URL・タイトル・見出しを伏せる", () => {
  const message = redactDispatchError(
    `failed "題名" / 見出し at ${URL_VALUE} via https://db.example.com/articles`,
    { url: URL_VALUE, title: "題名", headline: "見出し" }
  );
  assert.equal(message, 'failed "***" / *** at *** via ***');
});

test("記事の登録依頼: 失敗しても、スクリプトの出力に受け取った値を出さない", () => {
  const dir = mkdtempSync(join(tmpdir(), "article-dispatch-"));
  try {
    const eventPath = join(dir, "event.json");
    writeFileSync(eventPath, event({ url: "ftp://example.com/private-article", title: "秘密の題名", headline: "秘密の見出し" }));
    // 本番の設定を読まないよう、接続先・鍵・ホームをすべて偽の値に固定する
    const run = spawnSync(process.execPath, ["--import", "tsx", "src/scripts/registerArticleFromDispatch.ts"], {
      encoding: "utf8",
      env: {
        ...process.env,
        HOME: dir,
        USERPROFILE: dir,
        GITHUB_EVENT_PATH: eventPath,
        FIREBASE_DATABASE_URL: "https://db.invalid",
        FIREBASE_SERVICE_ACCOUNT_JSON: "{}"
      }
    });
    const output = run.stdout + run.stderr;
    assert.equal(run.status, 1);
    assert.match(output, /registerArticle failed/);
    assert.doesNotMatch(output, /private-article|秘密/);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test("記事の登録依頼: ワークフローは受け取った値を式で展開しない", () => {
  const workflow = readFileSync(".github/workflows/register-article.yml", "utf8");
  assert.doesNotMatch(workflow, /\$\{\{[^}]*github\.event/);
  assert.match(workflow, /secrets\.FIREBASE_DATABASE_URL/);
});
