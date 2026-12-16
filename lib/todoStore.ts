// Google スプレッドシートへの読み書きを、このファイル 1 つにまとめています。
// 画面側（ページ）や API は、このファイルの関数を呼び出すだけで動きます。
//
// 仕組み:
// - スプレッドシートは「表計算の 1 つのファイル」で、その中のタブが "todos_js"。
// - 1 行 = ToDo 1 件。1 行目は見出し、2 行目以降にデータを書きます。
// - 行を探すときは、行番号ではなく「ID（8文字）」を目印にします。
// - 環境変数が足りない場合は、サーバーのメモリ（一時的な保存場所）に保存する
//   「お試しモード」で動かします。※本番ビルドでは使えません。

import { google } from 'googleapis';
import { createHash, randomUUID } from 'crypto';
import {
  DONE_MARK,
  ENV_SERVICE_ACCOUNT,
  ENV_SPREADSHEET_ID,
  HEADER_ROW,
  ID_LENGTH,
  LAST_COLUMN,
  ORDER_COLUMN,
  SHEET_NAME,
  TIME_ZONE,
} from './config';
import { dayOf, needsBaseDay, nextDueDate, parseRepeatCell, toRepeatCell, type RepeatKind } from './repeat';
import type { Todo } from './types';

// ---------------------------------------------------------------
// エラーの種類。API 側で「利用者へのメッセージ」に訳すために使います。
// ---------------------------------------------------------------
export class TodoStoreError extends Error {
  constructor(
    public kind: 'missing-env' | 'sheet-unavailable' | 'unknown',
    message: string
  ) {
    super(message);
  }
}

// ---------------------------------------------------------------
// お試しモード（メモリ保存）の実体。
// サーバーを再起動すると消えるので「お試し」です。
// ---------------------------------------------------------------
const memoryTodos: Todo[] = [];

export type StoreMode = 'sheets' | 'trial' | 'error';

// 今どのモードで動くかを調べます。
function hasEnv(): boolean {
  return Boolean(process.env[ENV_SERVICE_ACCOUNT] && process.env[ENV_SPREADSHEET_ID]);
}

export function getStoreMode(): StoreMode {
  if (hasEnv()) return 'sheets';
  // 本番ビルド（NODE_ENV=production）ではお試しモードは禁止です。
  if (process.env.NODE_ENV === 'production') return 'error';
  return 'trial';
}

// ---------------------------------------------------------------
// 「今の日時」や「今日」を、文字列で作るための関数。
// ※JavaScript の Date は世界標準時で動くので、日本時間に直して使います。
// ---------------------------------------------------------------
function formatParts(d: Date, withTime: boolean): string {
  const p = new Intl.DateTimeFormat('ja-JP', {
    timeZone: TIME_ZONE,
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
    ...(withTime ? { hour: '2-digit', minute: '2-digit', second: '2-digit', hour12: false } : {}),
  }).formatToParts(d);
  const get = (t: string) => p.find((x) => x.type === t)?.value ?? '';
  const day = `${get('year')}-${get('month')}-${get('day')}`;
  if (!withTime) return day;
  return `${day} ${get('hour')}:${get('minute')}:${get('second')}`;
}

// 「YYYY-MM-DD HH:MM:SS」（日本時間）
function nowString(): string {
  return formatParts(new Date(), true);
}

// 「YYYY-MM-DD」（日本時間の今日）
export function todayString(): string {
  return formatParts(new Date(), false);
}

// ---------------------------------------------------------------
// ToDo の入力値をきれいにします（前後の空白を取る・文字数の上限を守る）。
// API でもこの関数を使って確かめるので、ここに置いています。
// ---------------------------------------------------------------
export function normalizeInput(raw: unknown, opts: { max: number; required: boolean }): string {
  const s = typeof raw === 'string' ? raw.trim() : '';
  if (s.length > opts.max) {
    throw new TodoStoreError('unknown', `入力が長すぎます（${opts.max}文字まで）`);
  }
  if (opts.required && s.length === 0) {
    throw new TodoStoreError('unknown', 'タイトルを入れてください');
  }
  return s;
}

// 期日が「YYYY-MM-DD」の形か確かめます（例: 2024-06-30）。
export function isValidDueDate(v: unknown): boolean {
  if (typeof v !== 'string' || v === '') return true; // 空なら「期日なし」でOK
  if (!/^\d{4}-\d{2}-\d{2}$/.test(v)) return false;
  const d = new Date(`${v}T00:00:00Z`);
  return !Number.isNaN(d.getTime());
}

// ---------------------------------------------------------------
// スプレッドシートに接続する部分。
// 「サービスアカウント」という専用アカウントの鍵（JSON）を使って認証します。
// ---------------------------------------------------------------
let cached: { sheetId: string; sheets: ReturnType<typeof getSheets> } | null = null;

function getSheets() {
  const raw = process.env[ENV_SERVICE_ACCOUNT]!;
  const creds = JSON.parse(raw);
  const auth = new google.auth.GoogleAuth({
    credentials: {
      client_email: creds.client_email,
      private_key: creds.private_key,
    },
    scopes: ['https://www.googleapis.com/auth/spreadsheets'],
  });
  return google.sheets({ version: 'v4', auth });
}

async function connect() {
  if (cached) return cached;
  try {
    const sheetId = process.env[ENV_SPREADSHEET_ID]!;
    const sheets = getSheets();
    cached = { sheetId, sheets };
  } catch (e) {
    // 鍵の JSON が読めない場合など。
    throw new TodoStoreError('sheet-unavailable', 'スプレッドシートを開けません');
  }
  return cached;
}

// タブ（"todos_js"）が無ければ、見出し付きで作ります。
async function ensureSheet(sheets: ReturnType<typeof getSheets>, sheetId: string) {
  const meta = await sheets.spreadsheets.get({ spreadsheetId: sheetId });
  const found = meta.data.sheets?.some((s) => s.properties?.title === SHEET_NAME);
  if (found) {
    await ensureHeader(sheets, sheetId);
    return;
  }
  await sheets.spreadsheets.batchUpdate({
    spreadsheetId: sheetId,
    requestBody: {
      requests: [{ addSheet: { properties: { title: SHEET_NAME } } }],
    },
  });
  await sheets.spreadsheets.values.update({
    spreadsheetId: sheetId,
    range: `${SHEET_NAME}!A1`,
    valueInputOption: 'RAW',
    requestBody: { values: [HEADER_ROW] },
  });
}

// 前からあるシートに、新しく足した列（並び順など）の見出しが無ければ書き足します。
// 一度確かめたら、このサーバーが動いている間は確かめ直しません（読み込みの回数を減らすため）。
let headerChecked = false;
async function ensureHeader(sheets: ReturnType<typeof getSheets>, sheetId: string) {
  if (headerChecked) return;
  const res = await sheets.spreadsheets.values.get({ spreadsheetId: sheetId, range: `${SHEET_NAME}!A1:Z1` });
  const current = res.data.values?.[0] ?? [];
  if (current.length < HEADER_ROW.length) {
    await sheets.spreadsheets.values.update({
      spreadsheetId: sheetId,
      range: `${SHEET_NAME}!A1`,
      valueInputOption: 'RAW',
      requestBody: { values: [HEADER_ROW] },
    });
  }
  headerChecked = true;
}

// 並び順の欄の文字を数字に直します（空欄・数字でないものは null）。
function parseOrder(v: unknown): number | null {
  if (v === undefined || v === null || v === '') return null;
  const n = Number(v);
  return Number.isFinite(n) ? n : null;
}

// シートの1行（A〜J 列）を ToDo に直します。
function rowToTodo(r: unknown[]): Todo {
  const cell = (i: number) => (r[i] === undefined || r[i] === null ? '' : String(r[i]));
  return {
    id: cell(0),
    title: cell(1),
    content: cell(2),
    dueDate: cell(3),
    done: cell(4) === DONE_MARK,
    createdAt: cell(5),
    updatedAt: cell(6),
    order: parseOrder(r[7]),
    ...parseRepeatCell(r[8]),
    nextId: cell(9),
  };
}

// ToDo をシートの1行（A〜J 列）に直します。
// 並び順は文字として保存します（大きな数が「1.7E+12」のような形で読み戻されないように）。
function todoToRow(t: Todo): string[] {
  return [
    t.id,
    t.title,
    t.content,
    t.dueDate,
    t.done ? DONE_MARK : '',
    t.createdAt,
    t.updatedAt,
    t.order === null ? '' : String(t.order),
    toRepeatCell(t.repeat, t.repeatDay),
    t.nextId,
  ];
}

// シートの全行を読み、ToDo の配列にします。
async function readAll(): Promise<Todo[]> {
  const { sheetId, sheets } = await connect();
  try {
    await ensureSheet(sheets, sheetId);
  } catch (e) {
    throw new TodoStoreError('sheet-unavailable', 'スプレッドシートを開けません');
  }
  const res = await sheets.spreadsheets.values.get({
    spreadsheetId: sheetId,
    range: `${SHEET_NAME}!A2:${LAST_COLUMN}`,
  });
  const rows = res.data.values ?? [];
  // 同じ ID の行が2つあれば、上の1つだけを出します。
  // （スマホとパソコンでほぼ同時に完了を押すと、同じ ID の次の回が2行できることがあるため。削除のときは両方消します）
  const seen = new Set<string>();
  return rows.map(rowToTodo).filter((t) => {
    if (seen.has(t.id)) return false;
    seen.add(t.id);
    return true;
  });
}

// ID で行を探し、その行番号（1 行目の見出しを 1 と数える）を返します。
async function findRow(sheets: ReturnType<typeof getSheets>, sheetId: string, id: string): Promise<number> {
  const res = await sheets.spreadsheets.values.get({
    spreadsheetId: sheetId,
    range: `${SHEET_NAME}!A2:A`,
  });
  const rows = res.data.values ?? [];
  const idx = rows.findIndex((r) => r[0] === id);
  if (idx === -1) {
    throw new TodoStoreError('unknown', 'そのやることは見つかりません（別の端末で削除された可能性があります）');
  }
  return idx + 2; // 2 行目が配列の 0 番目なので、行番号に直すと +2
}

// 繰り返しの次の回の ID。元の行の ID と期日から、毎回同じ 8 文字（数字）を作ります。
// 同じ回を2回完了にしても（通信が切れてやり直した・2台でほぼ同時に押した）同じ ID になるので、
// 「もうあるか」を確かめて、次の回が2つできるのを防げます。
// 先頭を英字の「R」にします。ふつうの ID（newId）は数字だけなので、ほかのやることの ID と重なりません。
function nextIdFor(id: string, dueDate: string): string {
  const hex = createHash('sha256').update(`${id}:${dueDate}`).digest('hex');
  return 'R' + String(parseInt(hex.slice(0, 12), 16) % 10 ** (ID_LENGTH - 1)).padStart(ID_LENGTH - 1, '0');
}

// ID が重ならない 8 文字を作ります。
function newId(): string {
  return randomUUID().replace(/\D/g, '').slice(0, ID_LENGTH) || Math.random().toFixed(8).replace('.', '');
}

// ---------------------------------------------------------------
// 外から使う 4 つの操作（一覧・追加・更新・削除）。
// ---------------------------------------------------------------
export async function listTodos(): Promise<Todo[]> {
  const mode = getStoreMode();
  if (mode === 'trial') return [...memoryTodos];
  if (mode === 'error') throw new TodoStoreError('missing-env', '設定が足りません');
  return readAll();
}

export async function addTodo(input: {
  title: string;
  content: string;
  dueDate: string;
  id?: string; // 「元に戻す」で作り直すときに使う、元と同じ ID
  createdAt?: string; // 同じく、元と同じ作成日時
  order?: number | null; // 同じく、元と同じ並び順
  repeat?: RepeatKind | ''; // 繰り返し（なしは空文字）
  repeatDay?: number | null; // 毎月・毎年の「もとの日」（元に戻すとき。省くと期日の日）
  done?: boolean; // 元に戻すとき：完了していたものは完了のまま戻す
  nextId?: string; // 元に戻すとき：作ってあった次の回の ID
  updatedAt?: string; // 元に戻すとき：元の更新日時
}): Promise<Todo> {
  const mode = getStoreMode();
  const now = nowString();
  const repeat = input.repeat ?? '';
  if (repeat && !input.dueDate) throw new TodoStoreError('unknown', '繰り返すには期日を入れてください');
  const todo: Todo = {
    id: input.id || newId(),
    title: input.title,
    content: input.content,
    dueDate: input.dueDate,
    done: input.done ?? false,
    createdAt: input.createdAt || now,
    updatedAt: input.updatedAt || now, // 元に戻すときは元の更新日時（次の回の「手を付けていない」印を保つため）
    // 新しく登録したもの「自分の順」の一番上に入れます。
    // いまの時刻にマイナスを付けた数は、並べ替えで付く 1, 2, 3… より小さく、あとで作ったものほど小さくなります。
    // （一番小さい数を調べるためにシートを読み直さなくて済みます）
    order: input.order !== undefined ? input.order : -Date.now(),
    repeat,
    repeatDay: needsBaseDay(repeat) ? input.repeatDay ?? dayOf(input.dueDate) : null,
    nextId: input.nextId ?? '',
  };
  if (mode === 'trial') {
    memoryTodos.push(todo);
    return todo;
  }
  await appendRow(todo);
  return todo;
}

// 1行を表の一番下に書き足し、書いた行の番号を返します（分からなければ null）。
// skipEnsure：タブと見出しがあると分かっているとき（完了の処理の途中など）は確かめない（読み込みを減らすため）
async function appendRow(todo: Todo, skipEnsure = false): Promise<number | null> {
  const { sheetId, sheets } = await connect();
  if (!skipEnsure) {
    try {
      await ensureSheet(sheets, sheetId);
    } catch (e) {
      throw new TodoStoreError('sheet-unavailable', 'スプレッドシートを開けません');
    }
  }
  try {
    const res = await sheets.spreadsheets.values.append({
      spreadsheetId: sheetId,
      range: `${SHEET_NAME}!A1`,
      // RAW：入れた文字をそのまま保存する（「=」で始まるタイトルが計算式にならないように）
      valueInputOption: 'RAW',
      requestBody: { values: [todoToRow(todo)] },
    });
    // 返事の「書いた範囲」（例：todos_js!A12:J12）から行の番号を取り出します
    const m = /!A(\d+):/.exec(res.data.updates?.updatedRange ?? '');
    return m ? Number(m[1]) : null;
  } catch (e) {
    throw new TodoStoreError('sheet-unavailable', 'スプレッドシートを開けません');
  }
}

export type UpdateResult = {
  todo: Todo;
  createdNext: Todo | null; // 繰り返しを完了にして作った次の回
  removedNextId: string | null; // 未完了に戻して消した次の回の ID
};

type Patch = { title?: string; content?: string; dueDate?: string; done?: boolean; order?: number; repeat?: RepeatKind | '' };

const NOT_FOUND = 'そのやることは見つかりません（別の端末で削除された可能性があります）';

// 1件を更新します。繰り返しのものは、ここで次の回も作る・消します。
// （「完了にする」と「次の回を作る」を1回の送信で行うため。画面から2回送ると、
//   1回目だけ届いたときに次の回ができないことがあります）
//
// 決まり（できるだけ簡単にしてあります）：
// - 次の回の ID は、元の行の ID と期日から毎回同じものを作る（nextIdFor）。その ID の行がもうあれば、必ずそれを使う
//   → 通信が切れてやり直した・2台で同時に押した・元に戻してまた押した、のどれでも次の回は1つ
// - 未完了に戻したとき、次の回が「まだ手を付けていない」（未完了で、作成日時＝更新日時）なら消す
export async function updateTodo(id: string, patch: Patch): Promise<UpdateResult | null> {
  const mode = getStoreMode();
  if (mode === 'error') throw new TodoStoreError('missing-env', '設定が足りません');
  if (mode === 'trial') return updateTodoInMemory(id, patch);

  const { sheetId, sheets } = await connect();
  // ① 表を1回だけ読む（この1回で、元の行・次の回の行のどちらも分かる。読み込みの回数を減らすため）
  let rows: unknown[][];
  try {
    const res = await sheets.spreadsheets.values.get({ spreadsheetId: sheetId, range: `${SHEET_NAME}!A2:${LAST_COLUMN}` });
    rows = res.data.values ?? [];
  } catch (e) {
    throw new TodoStoreError('sheet-unavailable', 'スプレッドシートを開けません');
  }
  const firstRowOf = (x: string) => rows.find((r) => String(r[0] ?? '') === x);
  const currentRow = firstRowOf(id);
  if (!currentRow) throw new TodoStoreError('unknown', NOT_FOUND);
  const current = rowToTodo(currentRow);

  // ② 新しい中身を作る
  const next = applyPatch(current, patch);

  // ③ 繰り返しのものを完了にした → 次の回を用意する
  let createdNext: Todo | null = null;
  let appendedRow: number | null = null;
  if (patch.done === true && !current.done && next.repeat && next.dueDate) {
    const nextId = nextIdFor(current.id, next.dueDate);
    const existing = firstRowOf(nextId);
    if (existing) {
      createdNext = rowToTodo(existing); // もうある（前に途中で失敗した・別の端末で同時に押した・元に戻してまた押した）
    } else {
      createdNext = makeNext(current, next, nextId);
      // 次の回を先に書き足し、そのあとで元の行を「済」にします。
      // 逆の順だと、途中で失敗したときに「済になったのに次の回が無い」（繰り返しが途切れる）になるためです。
      appendedRow = await appendRow(createdNext, true);
    }
    next.nextId = createdNext.id;
  }

  // ④ 完了したものを未完了に戻した → 次の回を消す（まだ手を付けていなければ）
  const undoingNextId = patch.done === false && current.done && current.nextId ? current.nextId : null;
  if (undoingNextId) next.nextId = '';

  // ⑤ 元の行を書く。書く直前に、元の行の位置をもう一度確かめます
  //    （読んでから書くまでに別の端末で上の行が消されると、行がずれて別のやることを上書きしてしまうため）
  try {
    const res = await sheets.spreadsheets.values.get({ spreadsheetId: sheetId, range: `${SHEET_NAME}!A2:A` });
    const idx = (res.data.values ?? []).findIndex((r) => String(r[0] ?? '') === id);
    if (idx === -1) throw new TodoStoreError('unknown', NOT_FOUND);
    await sheets.spreadsheets.values.update({
      spreadsheetId: sheetId,
      range: `${SHEET_NAME}!A${idx + 2}`,
      // RAW：入れた文字をそのまま保存する（「=」で始まるタイトルが計算式にならないように）
      valueInputOption: 'RAW',
      requestBody: { values: [todoToRow(next)] },
    });
  } catch (e) {
    // 元の行を書けなかった。この操作で書き足した1行だけを消して、何も変わらなかった状態に戻します
    // （同じ ID で別の端末が作った次の回は消さないよう、行番号で、その行がまだその ID のときだけ）
    if (createdNext && appendedRow) await deleteRowIfId(appendedRow, createdNext.id).catch(() => undefined);
    if (e instanceof TodoStoreError) throw e;
    throw new TodoStoreError('sheet-unavailable', 'スプレッドシートを開けません');
  }

  // ⑥ 次の回を消す（①で読んだ中身で「手を付けていない」と分かったときだけ）
  let removedNextId: string | null = null;
  if (undoingNextId) {
    const nRow = firstRowOf(undoingNextId);
    if (nRow && isUntouched(rowToTodo(nRow))) {
      try {
        if (await deleteTodo(undoingNextId)) removedNextId = undoingNextId;
      } catch {
        // 次の回がもう消されていた・消せなかった。元の行は戻せているので、そのまま続けます。
      }
    }
  }
  return { todo: next, createdNext, removedNextId };
}

// 次の回を作ります（同じタイトル・内容・繰り返しで、期日を1回分進める）。
// 並び順はもとの行のものを引き継ぎます（自分の順で同じ場所に、次の期日で出る）。
function makeNext(current: Todo, next: Todo, nextId: string): Todo {
  const nextDue = nextDueDate(next.dueDate, next.repeat as RepeatKind, next.repeatDay, todayString());
  if (!nextDue) {
    throw new TodoStoreError('unknown', '期日の形式が正しくないため、次の回を作れません → 期日を選び直して保存してから、もう一度押してください');
  }
  const now = nowString();
  return {
    id: nextId,
    title: next.title,
    content: next.content,
    dueDate: nextDue,
    done: false,
    createdAt: now,
    updatedAt: now, // 作成日時と同じ＝まだ手を付けていない印（編集すると更新日時が変わる）
    order: current.order,
    repeat: next.repeat,
    repeatDay: next.repeatDay,
    nextId: '',
  };
}

// お試しモード（メモリ保存）での更新。決まりはシートのときと同じです。
function updateTodoInMemory(id: string, patch: Patch): UpdateResult | null {
  const t = memoryTodos.find((x) => x.id === id);
  if (!t) return null;
  const current = { ...t };
  const next = applyPatch(current, patch);
  let createdNext: Todo | null = null;
  if (patch.done === true && !current.done && next.repeat && next.dueDate) {
    const nextId = nextIdFor(current.id, next.dueDate);
    const existing = memoryTodos.find((x) => x.id === nextId);
    createdNext = existing ? { ...existing } : makeNext(current, next, nextId);
    if (!existing) memoryTodos.push(createdNext);
    next.nextId = createdNext.id;
  }
  let removedNextId: string | null = null;
  if (patch.done === false && current.done && current.nextId) {
    next.nextId = '';
    const idx = memoryTodos.findIndex((x) => x.id === current.nextId);
    if (idx !== -1 && isUntouched(memoryTodos[idx])) {
      memoryTodos.splice(idx, 1);
      removedNextId = current.nextId;
    }
  }
  Object.assign(t, next);
  return { todo: { ...t }, createdNext, removedNextId };
}

// 次の回に、まだ手を付けていないか（未完了で、作ってから一度も編集していない＝作成日時と更新日時が同じ）。
// 並べ替えは更新日時を変えないので、並べ替えただけなら「手を付けていない」とみなします
// （自分の順でほかの行を動かすと、未完了の行は全部番号が振り直されるため）。
function isUntouched(n: Todo): boolean {
  return !n.done && n.updatedAt === n.createdAt;
}

// いまの中身に変更を当てはめます。繰り返しの決まりもここで確かめます。
function applyPatch(current: Todo, patch: Patch): Todo {
  const next: Todo = {
    ...current,
    title: patch.title !== undefined ? patch.title : current.title,
    content: patch.content !== undefined ? patch.content : current.content,
    dueDate: patch.dueDate !== undefined ? patch.dueDate : current.dueDate,
    done: patch.done !== undefined ? patch.done : current.done,
    order: patch.order !== undefined ? patch.order : current.order,
    repeat: patch.repeat !== undefined ? patch.repeat : current.repeat,
    updatedAt: nowString(),
  };
  if (next.repeat && !next.dueDate) {
    throw new TodoStoreError('unknown', '繰り返すには期日を入れてください');
  }
  // 繰り返しの種類か期日を変えたときだけ、「もとの日」を新しい期日の日にします。
  // （変えていないのに直すと、2/28 になった毎月:31 が「毎月:28」になり、3/31 に戻れなくなるため）
  if (next.repeat !== current.repeat || next.dueDate !== current.dueDate) {
    next.repeatDay = needsBaseDay(next.repeat) ? dayOf(next.dueDate) : null;
  }
  if (!next.repeat) next.repeatDay = null;
  return next;
}

export async function deleteTodo(id: string): Promise<boolean> {
  const mode = getStoreMode();
  if (mode === 'trial') {
    const idx = memoryTodos.findIndex((x) => x.id === id);
    if (idx === -1) return false;
    memoryTodos.splice(idx, 1);
    return true;
  }
  const { sheetId, sheets } = await connect();
  try {
    const internalId = await getSheetInternalId(sheets, sheetId);
    // 同じ ID の行が2つあれば（2台で同時に完了してできた次の回など）、両方消します。
    // 1行ずつ、毎回探し直してから消します（行番号がずれても別の行を消さないように）。
    const row = await findRow(sheets, sheetId, id); // 1行も無ければ「見つかりません」
    let target: number | null = row;
    for (let i = 0; i < 4 && target !== null; i++) {
      await sheets.spreadsheets.batchUpdate({
        spreadsheetId: sheetId,
        requestBody: {
          requests: [{ deleteDimension: { range: { sheetId: internalId, dimension: 'ROWS', startIndex: target - 1, endIndex: target } } }],
        },
      });
      const res = await sheets.spreadsheets.values.get({ spreadsheetId: sheetId, range: `${SHEET_NAME}!A2:A` });
      const idx = (res.data.values ?? []).findIndex((r) => String(r[0] ?? '') === id);
      target = idx === -1 ? null : idx + 2;
    }
    return true;
  } catch (e) {
    if (e instanceof TodoStoreError) throw e;
    throw new TodoStoreError('sheet-unavailable', 'スプレッドシートを開けません');
  }
}

// 行番号の行が、まだその ID のときだけ消します（失敗したときの後片付け用）。
async function deleteRowIfId(row: number, id: string): Promise<void> {
  const { sheetId, sheets } = await connect();
  const res = await sheets.spreadsheets.values.get({ spreadsheetId: sheetId, range: `${SHEET_NAME}!A${row}` });
  if (String(res.data.values?.[0]?.[0] ?? '') !== id) return; // 行がずれていたら消さない
  await sheets.spreadsheets.batchUpdate({
    spreadsheetId: sheetId,
    requestBody: {
      requests: [{ deleteDimension: { range: { sheetId: await getSheetInternalId(sheets, sheetId), dimension: 'ROWS', startIndex: row - 1, endIndex: row } } }],
    },
  });
}

// 削除に必要な「シート内部の番号」を調べます。
// 一度調べたら、このサーバーが動いている間は覚えておきます（読み込みの回数を減らすため。タブを作り直さない限り変わりません）。
let internalIdCache: number | null = null;
async function getSheetInternalId(sheets: ReturnType<typeof getSheets>, sheetId: string): Promise<number> {
  if (internalIdCache !== null) return internalIdCache;
  const meta = await sheets.spreadsheets.get({ spreadsheetId: sheetId });
  const target = meta.data.sheets?.find((s) => s.properties?.title === SHEET_NAME);
  if (!target?.properties?.sheetId) {
    throw new TodoStoreError('sheet-unavailable', 'スプレッドシートを開けません');
  }
  internalIdCache = target.properties.sheetId;
  return internalIdCache;
}

// ---------------------------------------------------------------
// 並び順をまとめて保存します（ドラッグで並べ替えたあと）。
// ids の順に 1, 2, 3… を「並び順」の列に書きます。
// 1 回の送信（batchUpdate）でまとめて書くので、途中で半分だけ変わることがありません。
// ---------------------------------------------------------------
export async function reorderTodos(ids: string[]): Promise<void> {
  const mode = getStoreMode();
  if (mode === 'trial') {
    for (const id of ids) {
      if (!memoryTodos.some((t) => t.id === id)) {
        throw new TodoStoreError('unknown', 'そのやることは見つかりません（別の端末で削除された可能性があります）');
      }
    }
    ids.forEach((id, i) => {
      const t = memoryTodos.find((x) => x.id === id)!;
      t.order = i + 1;
    });
    return;
  }
  if (mode === 'error') throw new TodoStoreError('missing-env', '設定が足りません');
  const { sheetId, sheets } = await connect();
  let rowsOfId: Map<string, number>;
  try {
    await ensureSheet(sheets, sheetId);
    const res = await sheets.spreadsheets.values.get({ spreadsheetId: sheetId, range: `${SHEET_NAME}!A2:A` });
    rowsOfId = firstRowMap(res.data.values ?? []);
  } catch (e) {
    throw new TodoStoreError('sheet-unavailable', 'スプレッドシートを開けません');
  }
  // 1 件でも見つからなければ、何も書かずに知らせます（順番が半分だけ変わらないように）。
  for (const id of ids) {
    if (!rowsOfId.has(id)) {
      throw new TodoStoreError('unknown', 'そのやることは見つかりません（別の端末で削除された可能性があります）');
    }
  }
  // 行番号で書くので、読んでから書くまでの間に別の端末で行が消されると、1行ずつずれて別のやることに書いてしまう。
  // そこで、書いたあとに ID と行の対応をもう一度読み、変わっていたら新しい行番号で書き直す（2回まで）。
  // （Google スプレッドシートには「読んで書く」を一度に行う仕組みが無いため、確かめ直しで防ぐ）
  try {
    for (let attempt = 0; attempt < 3; attempt++) {
      await sheets.spreadsheets.values.batchUpdate({
        spreadsheetId: sheetId,
        requestBody: {
          valueInputOption: 'RAW',
          data: ids.map((id, i) => ({
            range: `${SHEET_NAME}!${ORDER_COLUMN}${rowsOfId.get(id)}`,
            values: [[String(i + 1)]],
          })),
        },
      });
      const again = await sheets.spreadsheets.values.get({ spreadsheetId: sheetId, range: `${SHEET_NAME}!A2:A` });
      const now = firstRowMap(again.data.values ?? []);
      const moved = ids.some((id) => now.get(id) !== rowsOfId.get(id));
      if (!moved) return;
      // 書いている間に行が動いた。消えたものがあれば知らせ、無ければ新しい行番号で書き直す。
      if (ids.some((id) => !now.has(id))) {
        throw new TodoStoreError('unknown', 'そのやることは見つかりません（別の端末で削除された可能性があります）');
      }
      rowsOfId = now;
    }
  } catch (e) {
    if (e instanceof TodoStoreError) throw e;
    throw new TodoStoreError('sheet-unavailable', 'スプレッドシートを開けません');
  }
}

// ID → 行番号の対応表。同じ ID の行が2つあれば、上の行を使います（一覧で出している方に書くため）。
function firstRowMap(values: unknown[][]): Map<string, number> {
  const m = new Map<string, number>();
  values.forEach((r, i) => {
    const id = String(r[0] ?? '');
    if (!m.has(id)) m.set(id, i + 2);
  });
  return m;
}
