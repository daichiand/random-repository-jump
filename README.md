# ランダムリポジトリジャンプ

ボタンを押すと、GitHubの公開リポジトリが1つランダムに選ばれ、カードで中身を確かめてからGitHubで開けるサイトです。

- サイトは依存ライブラリなしの HTML・CSS・JavaScript だけで、GitHub Pages で動きます。
- 候補の一覧（`pool.json`）は GitHub Actions が毎日1回作り直します。利用者のブラウザからは GitHub API を呼ばないので、利用者が何人いてもレート制限に当たりません。
- 費用はかかりません（GitHub Pages と GitHub Actions の無料枠の範囲）。

仕様書: 「ランダムGitHubジャンプ 仕様書」（Claude Doc）。GitHubのブランドルールに配慮して、サービス名は「ランダムリポジトリジャンプ」に変えました。

## フォルダ構成

```
site/                 公開されるサイト（このフォルダがそのまま GitHub Pages になる）
  index.html          画面
  style.css           見た目（ライト・ダーク両対応、スマホ対応）
  app.js              画面の動き
  picker.js           ランダムに選ぶ処理と入力チェック（収集スクリプトとテストからも使う）
  pool.json           候補一覧。Actions が作るので、リポジトリには入れない
scripts/
  build-pool.mjs      候補一覧を作るスクリプト（入口）
  lib/collect.mjs     収集の本体
  lib/filter.mjs      品質と安全のフィルタ
config/
  banned-words.json   名前や説明文にこの語があれば外す
  blocklist.json      問題のあるリポジトリを owner/repo で書くと、次回から外れる
dev/
  serve.mjs           手元確認用のサーバー
  sample-pool.json    手元確認用のサンプル候補（137件）
  mock-github.mjs     テスト用の偽GitHub API
test/                 自動テスト（node --test）
.github/workflows/update-pool.yml   毎日の収集と GitHub Pages への配置
```

## 手元で動かす

Node.js 20 以上が必要です。インストールするパッケージはありません。

```bash
npm run dev
```

ブラウザで http://localhost:8080/ を開くと、サンプルの候補（`dev/sample-pool.json`）で画面を試せます。
`site/pool.json` があれば、そちらが優先されます。

テストを動かすとき:

```bash
npm test
```

本物の GitHub API に当てずに収集を通しで試すとき（偽APIを使う）:

```bash
node dev/mock-github.mjs
# 表示された URL を使って、別の端末で
GITHUB_API_URL=http://127.0.0.1:ポート番号 GITHUB_TOKEN=dummy node scripts/build-pool.mjs --out /tmp/pool.json
```

本物の API で手元から作るときは、自分の個人アクセストークン（権限なしのもので足ります）を使います。

```bash
GITHUB_TOKEN=自分のトークン npm run build-pool
```

トークンなしでも動きますが、未認証は1時間60回までなので、候補はわずかしか集まらず、100件未満なら書き出しません。

## GitHub Pages で公開する手順

1. GitHub で新しい**公開**リポジトリを作ります（例: `random-github-jump`）。
2. このフォルダの中身をそのリポジトリの `main` ブランチに push します。
   ```bash
   git init
   git add .
   git commit -m "最初のコミット"
   git branch -M main
   git remote add origin https://github.com/あなたのユーザー名/random-github-jump.git
   git push -u origin main
   ```
3. リポジトリの **Settings → Pages** を開き、**Build and deployment → Source** を **GitHub Actions** にします。
4. **Actions** タブで「候補一覧を作って公開」を開き、**Run workflow** を押します（push した時点で自動でも動きます）。
5. 終わると `https://あなたのユーザー名.github.io/random-github-jump/` で公開されます。以後は毎日 日本時間3時17分ごろに候補が入れ替わります。

### 公開前に確かめること

- サービス名やロゴに GitHub の商標を使ってよいか、GitHub のロゴ利用ガイドラインを確認する（仕様書の未決定事項）。画面には「GitHub, Inc. とは関係のない個人の非公式サービス」と書いてあります。
- 注意書き（内容は各作者のもので安全は保証しない）の文言で問題ないか。

## 候補一覧の作り方

1. 公開リポジトリIDのおおよその上限を探します。初期値から倍々に進めて、一覧が空になる位置を見つけてから二分探索で絞ります（呼び出し約15回）。前回の値を保存しておく必要はありません。
2. 1〜上限の範囲のランダムなIDを `since` にして全公開リポジトリ一覧（`GET /repositories`、1回100件）を取り、フォークと説明文のないものを外して数十件ずつ候補にします。候補が約1,300件集まるまで、最大120回くり返します。
3. 候補の詳細（スター数・言語・アーカイブ状態・最終更新日・ライセンス）を GraphQL で100件ずつまとめて取ります。GraphQL で1件も取れないときは、REST（1件1回）で取れる分だけ取ります。
4. アーカイブ済み・無効化・禁止語・除外リストに当たるものを外し、最大1,000件を `pool.json` に書き出します。

偽APIでの試算では、1回の収集で API 呼び出しは約70回です（上限は450回に設定）。

### 仕様書からの変更点

- **一覧APIの返り値を確認した結果**: GitHub の公式 API 定義では、`GET /repositories` が返すのは ID・名前・所有者・説明文・フォークかどうか・各種URLだけで、スター数・言語・アーカイブ状態・最終更新日・ライセンスは含まれません。そこで、説明文とフォークの判定は一覧の時点で行い、残りは詳細を取ってから判定します。
- **詳細の取り方**: 仕様書では1件ずつ REST で取る想定（1日約450回）でしたが、GraphQL で100件ずつまとめて取る形にしました。呼び出しが約70回に減り、1日1,000件の候補を集められます。

### 運用

- 問題のあるリポジトリを見つけたら、`config/blocklist.json` の `repos` に `"owner/repo"` を足して push します。
- 外したい語は `config/banned-words.json` に足します（英語は単語として一致、日本語などは部分一致）。
- 候補が100件未満しか集まらなかった日は、Actions が失敗扱いになり、前日の公開分がそのまま残ります。
- 公開リポジトリで60日間コミットがないと、GitHub が毎日の自動実行を止めます。そのときは Actions タブから有効に戻してください。

## 画面の仕様（MVP）

- 「ランダムに飛ぶ」→ 0.25秒のサイコロの演出 → カード表示（リポジトリ名・所有者・説明文・言語・スター数・最終更新日・ライセンス）
- カードの「GitHubで開く」は `https://github.com/owner/repo` だけを新しいタブで開きます。リポジトリのホームページ欄など外部URLは使いません。
- 「次へ」かスペースキーで別の1件。直近50件は再表示しません（見尽くしたら履歴をリセット）。
- 「共有」で `?r=owner/repo` のリンクを共有（スマホは共有メニュー、パソコンはクリップボードにコピー）。そのリンクで来た人には、そのリポジトリのカードが最初に出ます。候補一覧にないときは名前だけのカードになります。
- `?r=` は英数字・ハイフン・ドット・下線だけの `owner/repo` しか受け付けません。説明文などはすべて文字として表示し、HTMLとしては解釈しません。
- ログイン・Cookie・アクセス解析はありません。
