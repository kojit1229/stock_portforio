// tests/backup.test.mjs
// GitHub自動バックアップ機能の純ロジック(デバウンス・base64・差分スキップ判定・URL/ヘッダ組立)の単体テスト。
// index.html は単一ファイル構成を維持するためテスト用に分割しない。
// 代わりに <script> 内の "BACKUP:PURE:START/END" マーカーで囲まれたDOM非依存ブロックだけを抽出し、
// Node上でそのまま評価して関数を取り出す(jsdom等の外部依存なし)。
// pushBackupToGitHub は fetch を注入できる設計になっているため、実ネットワークなしでモックfetchにより検証する。
//
// 実行: node tests/backup.test.mjs (または node --test tests/backup.test.mjs)

import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import path from "node:path";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const indexPath = path.join(__dirname, "..", "index.html");
const html = readFileSync(indexPath, "utf8");

const START = "/* ===== BACKUP:PURE:START ===== */";
const END = "/* ===== BACKUP:PURE:END ===== */";
const startIdx = html.indexOf(START);
const endIdx = html.indexOf(END);
if (startIdx === -1 || endIdx === -1 || endIdx < startIdx) {
  throw new Error("BACKUP:PURE マーカーが index.html 内に見つかりません(移設・削除されていないか確認)");
}
const pureCode = html.slice(startIdx + START.length, endIdx);

// index.html を直接 require/import できない(モジュールではない単一スクリプト)ため、
// 抽出したコードを new Function で評価し、公開したい関数群だけを戻り値として取り出す。
// このブロックは document/state/alert/confirm を参照しない設計なので、
// Node のグローバル(TextEncoder/TextDecoder/btoa/atob/fetch/setTimeout)だけで動く。
const factory = new Function(
  pureCode +
    `
  return {
    backupToBase64, backupFromBase64, backupContentHash, backupShouldSkip,
    parseBackupRepo, backupContentsURL, backupHeaders, createDebouncer,
    backupSanitizedPayload, pushBackupToGitHub, isLocalDataEmpty,
    BACKUP_PATH, BACKUP_BRANCH
  };
  `
);
const backup = factory();

function sleep(ms) {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

function sampleState(overrides) {
  return Object.assign(
    {
      version: 1,
      trades: [{ id: "t1", date: "2026-07-01", code: "285A", name: "キオクシア", side: "buy", qty: 100, price: 2680, fee: 0 }],
      settings: {
        goalAmount: 50000000,
        goalDate: "2033-12-31",
        backup: { repoFullName: "kojit1229/personal-data", token: "ghp_secret_token", autoSync: true, lastBackupAt: "", lastPushedHash: "" }
      },
      cashflows: [],
      prices: {},
      snapshots: [],
      benchmark: [],
      tagMaster: []
    },
    overrides || {}
  );
}

/* ---------- base64 (UTF-8安全) ---------- */

test("backupToBase64/backupFromBase64: 日本語混じりの本文をラウンドトリップできる", () => {
  const original = JSON.stringify({ name: "キオクシア", reason: "半導体サイクル反転", qty: 100 }, null, 2);
  const encoded = backup.backupToBase64(original);
  assert.equal(typeof encoded, "string");
  assert.ok(encoded.length > 0);
  const decoded = backup.backupFromBase64(encoded);
  assert.equal(decoded, original);
});

test("backupToBase64: 素朴なbtoa(バイト列でないstring直接渡し)では壊れるケースでも正しくエンコードされる", () => {
  // "€" (U+20AC) はLatin1範囲外。TextEncoderを経由しないと btoa が例外を投げる典型例。
  const text = "€残高レポート";
  const encoded = backup.backupToBase64(text);
  const decoded = backup.backupFromBase64(encoded);
  assert.equal(decoded, text);
});

/* ---------- 差分スキップ判定 ---------- */

test("backupContentHash: 同一内容は同一ハッシュ、内容が変われば別ハッシュになる", () => {
  const a = backup.backupContentHash("hello world");
  const b = backup.backupContentHash("hello world");
  const c = backup.backupContentHash("hello world!");
  assert.equal(a, b);
  assert.notEqual(a, c);
});

test("backupShouldSkip: 直前pushと同じハッシュならtrue、違えばfalse、lastHash空ならfalse", () => {
  assert.equal(backup.backupShouldSkip("abc", "abc"), true);
  assert.equal(backup.backupShouldSkip("abc", "def"), false);
  assert.equal(backup.backupShouldSkip("abc", ""), false);
  assert.equal(backup.backupShouldSkip("", ""), false); // 空ハッシュ同士は「変化なし」と誤判定しない
});

/* ---------- owner/repo パース・URL・ヘッダ ---------- */

test("parseBackupRepo: 'owner/repo' 形式を正しく分解する", () => {
  const r = backup.parseBackupRepo("kojit1229/personal-data");
  assert.deepEqual(r, { owner: "kojit1229", repo: "personal-data" });
});

test("parseBackupRepo: スラッシュが無い/空/スラッシュ過多な入力は例外を投げる", () => {
  assert.throws(() => backup.parseBackupRepo(""));
  assert.throws(() => backup.parseBackupRepo("kojit1229"));
  assert.throws(() => backup.parseBackupRepo("a/b/c"));
});

test("backupContentsURL: このアプリ自体のリポジトリではなく、設定されたバックアップ先private repoのURLを組み立てる", () => {
  const url = backup.backupContentsURL("kojit1229/personal-data");
  assert.equal(
    url,
    "https://api.github.com/repos/kojit1229/personal-data/contents/stock_portforio/portfolio-state.json"
  );
  // アプリ名でネームスペースされたパス(複数アプリのバックアップを1つのprivate repoに同居できる)
  assert.equal(backup.BACKUP_PATH, "stock_portforio/portfolio-state.json");
});

test("backupHeaders: 正常なトークンはBearerヘッダを、Latin1範囲外の文字を含むトークンは例外を返す", () => {
  const h = backup.backupHeaders("  ghp_abc123  ");
  assert.equal(h.Authorization, "Bearer ghp_abc123");
  assert.equal(h["X-GitHub-Api-Version"], "2022-11-28");
  assert.throws(() => backup.backupHeaders("ghp_日本語トークン"));
});

/* ---------- デバウンス ---------- */

test("createDebouncer: 短時間の連打は1回の呼び出しにまとめられる", async () => {
  let calls = 0;
  const d = backup.createDebouncer(() => {
    calls++;
  }, 20);
  d.trigger();
  d.trigger();
  d.trigger();
  await sleep(10);
  assert.equal(calls, 0, "デバウンス期間中はまだ呼ばれない");
  await sleep(30);
  assert.equal(calls, 1, "連打しても発火は1回だけ");
});

test("createDebouncer: cancel() すれば発火しない", async () => {
  let calls = 0;
  const d = backup.createDebouncer(() => {
    calls++;
  }, 15);
  d.trigger();
  d.cancel();
  await sleep(30);
  assert.equal(calls, 0);
});

/* ---------- サニタイズ ---------- */

test("backupSanitizedPayload: token は除去され、repoFullName/autoSyncのみ残る。元オブジェクトは変更しない", () => {
  const s = sampleState();
  const sanitized = backup.backupSanitizedPayload(s);
  assert.equal(sanitized.settings.backup.token, undefined);
  assert.equal(sanitized.settings.backup.repoFullName, "kojit1229/personal-data");
  assert.equal(sanitized.settings.backup.autoSync, true);
  assert.equal("lastBackupAt" in sanitized.settings.backup, false);
  // 元のstateは書き換えられていない(tokenが残ったまま)
  assert.equal(s.settings.backup.token, "ghp_secret_token");
});

test("isLocalDataEmpty: trades/cashflows/snapshots/pricesが全て空なら true", () => {
  assert.equal(backup.isLocalDataEmpty({ trades: [], cashflows: [], snapshots: [], prices: {} }), true);
  assert.equal(backup.isLocalDataEmpty({ trades: [{ id: "t1" }], cashflows: [], snapshots: [], prices: {} }), false);
  assert.equal(backup.isLocalDataEmpty(null), true);
});

/* ---------- pushBackupToGitHub (fetchモック) ---------- */

function mockResponse(status, jsonBody) {
  return {
    status,
    ok: status >= 200 && status < 300,
    json: async () => jsonBody
  };
}

test("pushBackupToGitHub: 既存ファイル(SHAあり)を検出したら、そのSHAを付けてPUTする", async () => {
  const s = sampleState();
  const calls = [];
  const fakeFetch = async (url, opts) => {
    calls.push({ url, opts });
    if (!opts || !opts.method) {
      // GET (SHA確認)
      return mockResponse(200, { sha: "existing-sha-123" });
    }
    // PUT
    return mockResponse(200, { content: { sha: "new-sha-456" } });
  };

  const result = await backup.pushBackupToGitHub(s, s.settings.backup, fakeFetch);

  assert.equal(result.skipped, false);
  assert.equal(result.sha, "new-sha-456");
  assert.equal(calls.length, 2);
  assert.match(calls[0].url, /^https:\/\/api\.github\.com\/repos\/kojit1229\/personal-data\/contents\/stock_portforio\/portfolio-state\.json\?ref=main$/);
  const putBody = JSON.parse(calls[1].opts.body);
  assert.equal(putBody.sha, "existing-sha-123");
  assert.equal(putBody.branch, "main");
  // PUT本文(base64デコード後)にトークンが含まれていないこと(漏洩防止の要)
  const decodedContent = backup.backupFromBase64(putBody.content);
  assert.equal(decodedContent.includes("ghp_secret_token"), false);
  const parsedContent = JSON.parse(decodedContent);
  assert.equal(parsedContent.trades.length, 1);
});

test("pushBackupToGitHub: ファイルが存在しない(404)場合はshaを付けずにPUTする(新規作成)", async () => {
  const s = sampleState();
  const calls = [];
  const fakeFetch = async (url, opts) => {
    calls.push({ url, opts });
    if (!opts || !opts.method) return mockResponse(404, {});
    return mockResponse(201, { content: { sha: "first-sha" } });
  };

  const result = await backup.pushBackupToGitHub(s, s.settings.backup, fakeFetch);
  assert.equal(result.skipped, false);
  const putBody = JSON.parse(calls[1].opts.body);
  assert.equal("sha" in putBody, false, "新規ファイルなのでshaキー自体を含めない");
});

test("pushBackupToGitHub: 直前pushと内容が同じ(lastPushedHashが一致)ならfetchせずにスキップする", async () => {
  const s = sampleState();
  const content = JSON.stringify(backup.backupSanitizedPayload(s), null, 2);
  const hash = backup.backupContentHash(content);
  s.settings.backup.lastPushedHash = hash;

  let fetchCalled = false;
  const fakeFetch = async () => {
    fetchCalled = true;
    return mockResponse(200, {});
  };

  const result = await backup.pushBackupToGitHub(s, s.settings.backup, fakeFetch);
  assert.equal(result.skipped, true);
  assert.equal(fetchCalled, false, "差分が無いのでネットワークに一切触れない");
});

test("pushBackupToGitHub: PUTが失敗(ok:false)したら例外を投げる", async () => {
  const s = sampleState();
  const fakeFetch = async (url, opts) => {
    if (!opts || !opts.method) return mockResponse(404, {});
    return mockResponse(403, {});
  };
  await assert.rejects(() => backup.pushBackupToGitHub(s, s.settings.backup, fakeFetch));
});

test("pushBackupToGitHub: SHA確認そのものが失敗(404でも200でもない)なら例外を投げる", async () => {
  const s = sampleState();
  const fakeFetch = async () => mockResponse(500, {});
  await assert.rejects(() => backup.pushBackupToGitHub(s, s.settings.backup, fakeFetch));
});
