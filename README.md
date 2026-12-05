# 名簿の重複チェック・表記ゆれ統一（MVP）

名簿CSV（Shift_JIS / UTF-8）の重複行を、氏名・電話番号・メールアドレスなどのキーで検出し、
表記ゆれ（全角・半角、空白、ハイフン表記など）を統一したCSVを別ファイルで保存する小さい道具。
Microsoft Store向け候補として作成したローカルMVP。未提出・未公開。

## できること

- 名簿CSV / TSVファイルのドラッグ＆ドロップ、またはファイル選択（1行目が見出し行のファイルが対象）
- 文字コードはShift_JIS / UTF-8（BOM有無）を自動判定。合わない場合は手動で切替
- 見出しから列の種類（氏名・フリガナ・電話番号・メールアドレス・郵便番号・住所など）を推定し、
  重複判定のキー列を自動で初期選択（チェックで変更可能）
- 表記ゆれを同一視した重複判定
  - 氏名：全角・半角、空白（全角空白・姓名の間の空白）の違いを同一視
  - フリガナ：ひらがな・半角カナを全角カタカナへ寄せて比較
  - 電話番号：ハイフンの有無・種類、全角数字、+81形式を数字だけで比較
  - メールアドレス：大文字・小文字、全角英数を同一視
- 重複グループの一覧表示（元のCSVの行番号つき）。キー列が空の行は判定から外し、件数を表示
- 表記ゆれを統一したCSVを別ファイルで保存（BOM付きUTF-8）。元のファイルは変更しない
  - 任意で「重複行を1件にまとめる」（キー列で判定し、最初の1件だけ残す）も選択可能
- ファイル内容を外部送信しない。ファイルはPC内だけで処理する
- 50MB超・空ファイル・バイナリ等はエラー表示

## 動かし方

静的ファイルのみ。ローカルサーバーで開くのが確実（Service Workerのため）。

```sh
python3 -m http.server 8932
# http://localhost:8932/index.html を開く
```

動作確認用に `sample-roster.csv`（重複と表記ゆれを含む名簿サンプル、UTF-8）を同梱。

## テスト

```sh
node --test test/core.test.js
```

文字コード判定・CSV解析・列推定・表記ゆれ統一・重複検出・出力生成など18件。

## 構成

- `index.html` … 画面
- `core.js` … 判定・統一・重複検出ロジック（ブラウザ/Node共通）
- `manifest.webmanifest` / `sw.js` / `icon-*.png` … PWA用
- `src-tauri/` / `packaging/` / `scripts/prepare-web.mjs` … Tauri化とMSIX作成（CSV文字化け修復と同じ方式）
- `privacy.html` … プライバシーポリシーの公開用ページ
- `docs/store-listing.md` … Store掲載文案
- `PRIVACY.md` … プライバシーポリシー案
- `sample-roster.csv` … 動作確認用サンプル

## Store提出の進め方（CSV文字化け修復と同じ方式）

- Tauri化の準備は済み：`src-tauri/` 一式、`packaging/AppxManifest.xml` と `pack-msix.ps1`、
  `scripts/prepare-web.mjs`、`.github/workflows/build-msix.yml`（ローカル作成済み）を用意した。
- **Identityは仮置き**：`packaging/AppxManifest.xml` の Identity Name / Publisher と
  `src-tauri/tauri.conf.json` はプレースホルダのまま。Partner Centerで製品を作成したあと、
  「製品ID」ページの値（Package/Identity/Name と Package/Identity/Publisher）に差し替えてから
  ビルドすること。差し替えずに提出すると認定で落ちる。
- プライバシーポリシーは `privacy.html` を同梱。GitHub Pagesを有効化すると
  https://momokuomomo-crypto.github.io/win-app-roster-dedupe/privacy.html で公開される。
- `.github/workflows/build-msix.yml` はGitHub連携の権限ではpushできないため、
  ブラウザ等でリポジトリへ設置してからワークフローを実行し、MSIXと実画面スクリーンショット
  （1366x768）を取得する。

## Store提出に向けた残作業（未実施）

- Partner Centerでの製品作成（名前予約・価格680円・試用1日・カテゴリ設定）とIdentity差し替え
- ワークフロー設置とMSIXビルド、実画面スクリーンショットの取得
- Partner Centerへの提出
