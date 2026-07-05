# 相場帳 — 投資パフォーマンス分析アプリ

vanilla JS 製の単一ページ PWA。外部ライブラリ・ビルド工程なし。`index.html` を開けば動く。

## 成果物

- `index.html` … アプリ本体(`<style>` + `<body>` + `<script>`)
- `manifest.json` … PWA マニフェスト
- `sw.js` … Service Worker(cache-first)
- `deploy.sh` … デプロイスクリプト

## 実装制約(厳守)

1. **`new Date(string)` 禁止**。日付は `"YYYY-MM-DD"` 文字列で保持し、正規表現でパースする。
   ```javascript
   function parseDate(s) {
     const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(s);
     return new Date(+m[1], +m[2] - 1, +m[3]); // ローカルタイム構築のみ許可
   }
   ```
2. モジュールレベル変数(`state` 等)は **`render()` より上で宣言**(TDZ回避)。
3. テキスト入力を含む画面の再描画は **差分DOMパッチ**でフォーカスを保持(全置換禁止)。
   それ以外のタブは `innerHTML` 全置換で可。
4. **外部ライブラリ禁止**。チャートは Canvas 2D 自前描画。
5. localStorage 書込は `save()` 一箇所に集約。書込前に `JSON.stringify` 成功を確認する。

## コード構成(index.html `<script>` 内の順序)

```
1. CONST/UTIL   parseDate, fmt, uid
2. STATE        state宣言, load(), save(), migrate()
3. CALC         純粋関数群(DOM非依存・テスト対象)
4. CHART        drawLineChart(), drawBarChart()
5. RENDER       renderHome/Input/Positions/Review/Analysis
6. EVENTS       委譲方式(document.addEventListener 1本)
7. INIT
```

## 配色(日本市場慣習)

- **プラス/上昇/利益 = 朱 `#E85D4A`**
- **マイナス/下落/損失 = 青緑 `#3FA37C`**
- TOPIX = 琥珀 `#D9A441`

## テスト観点(変更後に手動検証)

1. 移動平均法の avgCost 計算(手数料込み)
2. 実現損益の計算(売却時、avgCost 不変)
3. 売り数量 > 保有数量 のバリデーションエラー
4. 修正ディーツ法の月次リターン
5. iOS Safari 実機で日付がズレないこと(parseDate 経由)
6. インポート→エクスポート→再インポートでデータ完全一致
7. 増し玉警告(新avgCost > stopPrice)
8. 裁量介入の影響額
9. 必要CAGR
