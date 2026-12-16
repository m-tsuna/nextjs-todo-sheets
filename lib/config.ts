// アプリ全体で使う「決めうちの値」を 1 か所にまとめたファイルです。
// 値を変えたいときは、このファイルだけ直せばOKです。

// スプレッドシートのタブ（シート）名。なければ自動で作ります。
export const SHEET_NAME = 'todos_js';

// 1 行目に書く見出し（この順番でセルに保存します）。
export const HEADER_ROW = ['ID', 'タイトル', '内容', '期日', '完了', '作成日時', '更新日時', '並び順', '繰り返し', '次の回'];
// 「並び順」の列（H 列）。数字が小さいほど「自分の順」で上に出ます。空欄は期日順のあと。
export const ORDER_COLUMN = 'H';
// 一番右の列（J 列「次の回」）。1行を読み書きするときは A 列からここまで。
export const LAST_COLUMN = 'J';

// 繰り返しの種類。シートの「繰り返し」の欄（I 列）には、この文字を書きます。
// 毎月・毎年は「もとの日」も覚えるため「毎月:31」のように書きます（1/31 → 2/28 → 3/31 にするため）。
// 「次の回」の欄（J 列）には、完了したときに作った次の回の ID を書きます（元に戻すときに消すため）。
export const REPEAT_KINDS = ['毎日', '毎週', '毎月', '毎年'] as const;
export type RepeatKind = (typeof REPEAT_KINDS)[number];
// 並び順をまとめて保存するとき、一度に受け付ける件数の上限。
export const REORDER_MAX = 500;

// 入力できる文字数の上限。
export const TITLE_MAX = 100; // タイトル（必須）
export const CONTENT_MAX = 1000; // 内容（任意）

// ID の文字数。行を探すときは、この ID を手がかりにします。
export const ID_LENGTH = 8;

// 完了のときに「完了」の列へ書き込む文字。未完了は空欄にします。
export const DONE_MARK = '済';

// 「今日」の判定に使うタイムゾーン（日本時間）。
export const TIME_ZONE = 'Asia/Tokyo';

// 環境変数の名前。Cloudflare や Vercel などの設定画面で使う名前です。
export const ENV_SERVICE_ACCOUNT = 'GOOGLE_SERVICE_ACCOUNT_JSON';
export const ENV_SPREADSHEET_ID = 'SPREADSHEET_ID';
export const ENV_PASSWORD = 'APP_PASSWORD'; // ログインの合言葉
export const ENV_SESSION_SECRET = 'SESSION_SECRET'; // Cookie の署名に使う鍵

// ログインの Cookie。
export const SESSION_COOKIE = 'todo_session'; // Cookie の名前
export const SESSION_DAYS = 30; // Cookie の有効期間（日）

// 圏外でも一覧を見られるように、最後に読めた一覧をブラウザ（localStorage）に置くときの名前。
export const LIST_CACHE_KEY = 'todo_list_cache_v1';
// 「ホーム画面に追加」の案内を × で消したことを覚える名前。
export const INSTALL_HINT_KEY = 'todo_install_hint_closed';
// 一覧の並び方（「期日順」か「自分の順」か）を覚える名前。
export const SORT_MODE_KEY = 'todo_sort_mode';
