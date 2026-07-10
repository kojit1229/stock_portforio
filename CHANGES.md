# CHANGES

このリポジトリに変更履歴ファイルが無かったため新設。以後、意味のある変更はここに追記する。

## 未リリース(vNN未採番) — GitHub自動バックアップ機構の追加

投資実績データが端末内localStorageのみに保存され、消失リスクに晒されていた問題への対処
(監査提案10「AI連携以前に自動バックアップ機構が皆無」への対応、taskchute-ipadの `autoSync`/`saveToGitHub` 実装の移植)。

### 変更内容

- **`index.html`**
  - `state.settings.backup = { repoFullName, token, autoSync, lastBackupAt, lastPushedHash }` を追加(`defaultState()`/`migrate()`)。
  - 「3.9 GitHubバックアップ(純ロジック)」を新設。`===== BACKUP:PURE:START/END =====` マーカーで囲み、
    DOM/グローバル状態に一切依存しない形で以下を実装:
    - `backupToBase64` / `backupFromBase64`(TextEncoder/TextDecoder経由のUTF-8安全なbase64)
    - `backupContentHash` / `backupShouldSkip`(FNV-1aによる差分スキップ判定 — 内容に変化が無ければpushしない)
    - `parseBackupRepo` / `backupContentsURL`(`owner/repo` 文字列のパースとContents API URL組立)
    - `backupHeaders`(Fine-grained PAT用ヘッダ。Latin-1範囲外文字を弾く)
    - `createDebouncer`(汎用デバウンサ。本番では30秒、テストでは短いdelayを注入)
    - `backupSanitizedPayload`(バックアップ本体からTokenを除去)
    - `pushBackupToGitHub(state, config, fetchImpl)`(SHA取得→PUT更新。`fetchImpl`注入でテスト可能)
    - `isLocalDataEmpty`
  - `save()`(localStorage書込の唯一の集約点)にフックし、`autoSync`有効時は変更のたびに30秒デバウンスで
    `pushBackupToGitHub` を実行する。`_skipNextBackupSchedule` フラグで、バックアップ完了直後の自己保存
    (`lastBackupAt`更新)が再デバウンスを予約する無限ループを防止。
  - 起動時、ローカルデータが実質空(`isLocalDataEmpty`)かつバックアップ設定(owner/repo・Token)が既にこの端末に
    残っている場合、バックグラウンドでGitHub上のバックアップ有無を確認し、見つかれば `confirm()` で復元確認を出す
    (`checkForRestorableBackup`)。「データ」画面の「GitHubから復元を確認」ボタンからも手動実行可能。
    **上書きは必ず `confirm()` を経由し、自動での黙った上書きはしない。**
  - 「データ」モーダルにGitHub自動バックアップの設定UI(バックアップ先リポジトリ・Token・自動バックアップON/OFF・
    最終バックアップ時刻・今すぐバックアップ・復元確認ボタン)を追加。private リポジトリ指定を促す警告文を明記。
  - `doExport()` が出力するJSONから `settings.backup.token` を除去(共有・アップロード時の漏洩防止)。
- **`tests/backup.test.mjs`(新設)**: 上記の純ロジックをNode組み込みの `node:test` で検証(外部依存なし)。
  `index.html` から `BACKUP:PURE` マーカー間のコードを抽出して直接評価し、`fetch` をモックして
  `pushBackupToGitHub` のSHA取得→PUTフロー・差分スキップ・エラー系も検証。**17件 ALL PASS**。
- **`MANUAL.md`**: §7.3〜7.4 として、バックアップ先は必ずprivateリポジトリを指定すべき理由(このアプリのリポジトリは
  GitHub Pagesで公開されているため、置いたファイルはPages URLで世界に配信される)・設定手順・復元手順・
  初回実機確認手順を追記。
- **`CLAUDE.md`**: 開発者向けに、バックアップ機構のアーキテクチャ上の注意点(BACKUP:PUREブロックにDOM依存を
  持ち込まない・バックアップ先は自リポジトリではない、等)を追記。

### 設計上の重要な決定(実装途中でK側から確定した変更)

当初案は「stock_portforio リポジトリ自身」をバックアップ先とする想定だったが、**このリポジトリがGitHub Pagesで
公開されており、リポジトリ内に置いたファイルは全てPages URLで世界に配信される**(private化してもFreeプランでは
Pages自体が停止するだけ、ProプランでもPages URLは公開のまま保護にならない)ため、実装途中で以下に変更した:

- バックアップ先を、ユーザーが指定する**別のprivateリポジトリ**(`owner/repo`形式、既定値 `kojit1229/personal-data`)に変更。
- 保存パスをそのリポジトリ内 `stock_portforio/portfolio-state.json`(アプリ名でネームスペース)に変更。
- PAT説明文言を「バックアップ先privateリポジトリのContents権限」に変更。
- README/設定画面の警告文を「private化推奨」から「バックアップ先は必ずprivateリポジトリを指定(このアプリ自体の
  リポジトリには絶対に置かない)」に差し替え。

### テスト結果

```
node --test tests/backup.test.mjs
ℹ tests 17
ℹ pass 17
ℹ fail 0
```

`node --check`(index.htmlから`<script>`ブロックを抽出して実行)も構文エラーなし。

### 未対応・懸念点

- **実push検証は未実施**(このタスクにGitHub Fine-grained PATが渡されていないため)。`pushBackupToGitHub` の
  SHA取得→PUTフローはモックfetchによる単体テストでカバーしているが、実際のGitHub API相手の疎通確認はしていない。
  MANUAL.md §7.4「初回実機確認手順」に沿って、**導入時に必ず1回、実際のトークンで動作確認すること**。
- 起動時の自動復元チェックは「ローカルが実質空 かつ 端末にバックアップ設定(owner/repo・Token)が既に残っている」
  場合のみ効く。ブラウザデータを完全に消去した直後(設定も含めて空)は原理的に自動検知できない
  (owner/repoとTokenの初回入力は端末ごとに手動が必須)。この場合は「データ」画面で設定を再入力後、
  「GitHubから復元を確認」を手動で押す運用になる(MANUAL.mdに明記済み)。
- コミット・pushは実施していない(監督者のレビュー後に実施予定)。
