# nextjs-todo-sheets

公開 URL（合言葉が要ります）：

https://nextjs-todo-sheets.vercel.app

Bolt.new（AI が Web アプリを作るサービス）で土台を作り、Claude Code で点検・仕上げをした、スマホで使える To Do リストです。
やることは Google スプレッドシートに保存され、Vercel で公開しています。
同じ要件を Python（Flask）で作った版 [flask-todo-sheets](https://github.com/m-tsuna/flask-todo-sheets) と見比べるために作りました。

<img src="docs/screenshot.jpg" alt="スマホで開いた一覧の画面" width="300">

## できること

- やること（タイトル・内容・期日）を登録・編集・削除する
- 一覧で確かめる（期日の近い順。期限切れは赤、今日はオレンジ）
- ☐ を押すとすぐ ☑ になり、0.6秒後に「完了したもの」にしまわれる（押すと開く）
- 完了・削除のあと5秒間「元に戻す」が出る
- ページを読み直さずに画面が変わる（保存に失敗したら元に戻して知らせる）
- 別のタブ・アプリから戻ると、一覧が自動で最新になる
- 合言葉でログイン（30日間覚える）
- ホーム画面に追加して、アプリのように1タップで開ける
- 圏外でも、最後に読めた一覧が見られる（見るだけ。電波が戻ると自動で最新になる）
- 「期日順｜自分の順」を切り替えられる。自分の順では、右のつまみ（⋮⋮）を持って上下に動かすと並び替えられ、シートの「並び順」の列に保存される

## 使う技術

| 項目 | 使ったもの |
|---|---|
| 言語 | TypeScript |
| Web の道具 | Next.js 13（App Router）・React・Tailwind CSS・shadcn/ui |
| 動き | framer-motion（完了・削除・追加のアニメーション） |
| 保存先 | Google Sheets API（googleapis・サービスアカウント） |
| 公開先 | Vercel |
| 作り方 | Bolt.new で3回の指示 → GitHub 連携 → Claude Code で点検・直し・テスト |

## 仕組み

- **画面**（`app/page.tsx`）はブラウザで動きます。押した瞬間に画面を変えてから、裏で API に保存を頼みます
- **API**（`app/api/todos`）はサーバーで動き、スプレッドシートを読み書きします。鍵はサーバーにだけ置き、ブラウザには渡しません
- **関所**（`middleware.ts`）が、ログインしていない人を止め、別のサイトからの送信を断ります
- スプレッドシートのタブ `todos_js` に、1行1件で保存します（列：ID・タイトル・内容・期日・完了・作成日時・更新日時・並び順）。行は ID で探すので、削除で行がずれても別の行を書き換えません

## 事前準備

1. Node.js（18 以上）
2. Google Cloud のサービスアカウントと、その鍵（JSON）
3. スプレッドシートを作り、サービスアカウントのメールアドレスを「編集者」で共有する

## 秘密ファイルの用意の仕方

`.env.local` を作り、次の4つを入れます（GitHub には載りません）。

```
SPREADSHEET_ID=スプレッドシートの URL の /d/ と /edit の間の文字
APP_PASSWORD=ログインの合言葉
SESSION_SECRET=ログインの印に署名する長い文字（node -e "console.log(require('crypto').randomBytes(32).toString('hex'))" で作る）
GOOGLE_SERVICE_ACCOUNT_JSON='サービスアカウントの鍵の JSON を1行にしたもの'
```

Vercel では、同じ名前で管理画面の環境変数に入れます。足りないときは、画面に「設定が足りません（変数名）→ Vercel の環境変数に入れてください」と出て、ログインできません。

## 使い方

```
npm install
npm run dev
```

ブラウザ（Chrome）で http://localhost:3000 を開き、合言葉を入れます。

`.env.local` が無いと「お試しモード」で動きます（保存されず、合言葉は `test`）。お試しモードは本番では使えません。

### スマホのホーム画面に追加する

- iPhone：Safari で公開 URL を開く → 共有ボタン（□に↑）→「ホーム画面に追加」
- Android：Chrome で開く → 右上の︙ →「ホーム画面に追加」

iPhone では、ホーム画面から開いたアプリと Safari でログインの記録が別になります。最初の1回だけ、合言葉を入れ直してください（30日間覚えます）。

### 圏外のとき

- 最後に読めた一覧と、その時刻が出ます（変更はできません。押すと「圏外のため変更できません」と出ます）
- 圏外でも画面が出るのは、Service Worker（`public/sw.js`）が画面の部品を端末に保存しているためです。一覧のデータは画面の JS が localStorage に置きます
- 開発中（`npm run dev`）は Service Worker を登録しません。試すときは `npm run build && npm start` で動かします
