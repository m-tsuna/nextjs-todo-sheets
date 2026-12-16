// 繰り返し（毎日・毎週・毎月・毎年）の「次の期日」を計算する関数をまとめたファイルです。
// 画面（入力中に「次は 〇〇」を出す）とサーバー（完了したときに次の回を作る）の両方で、
// 同じ関数を使います。両方で同じ計算をするので、画面に出た日付と実際にできる日付がずれません。
//
// 日付はすべて「YYYY-MM-DD」の文字列で受け取り、文字列で返します。
// （時刻やタイムゾーンが混ざらないよう、世界標準時の 0 時として計算します）

import { REPEAT_KINDS, type RepeatKind } from './config';

export type { RepeatKind };

// 文字が繰り返しの種類（毎日／毎週／毎月／毎年）のどれかなら true
// API が受け取った「繰り返し」を確かめます。
// 省略 → undefined（変えない）、空・null → ''（なし）、4種類のどれか → その種類、それ以外 → null（正しくない）
export function parseRepeatInput(v: unknown): RepeatKind | '' | undefined | null {
  if (v === undefined) return undefined;
  if (v === '' || v === null) return '';
  return isRepeatKind(v) ? v : null;
}

export function isRepeatKind(v: unknown): v is RepeatKind {
  return typeof v === 'string' && (REPEAT_KINDS as readonly string[]).includes(v);
}

// 「毎月」「毎年」は、もとの日（例：31日）を覚えておく必要があります。
// 1/31 → 2/28 と進んだあと、次を 3/28 ではなく 3/31 にするためです。
export function needsBaseDay(kind: RepeatKind | ''): boolean {
  return kind === '毎月' || kind === '毎年';
}

// 期日の「日」の数字（2026-01-31 → 31）
export function dayOf(date: string): number {
  return Number(date.slice(8, 10));
}

// ---------------------------------------------------------------
// シートの「繰り返し」の欄の書き方：「毎日」「毎週」「毎月:31」「毎年:29」または空欄
// ---------------------------------------------------------------
export function parseRepeatCell(cell: unknown): { repeat: RepeatKind | ''; repeatDay: number | null } {
  if (typeof cell !== 'string' || cell === '') return { repeat: '', repeatDay: null };
  const [kind, day] = cell.split(':');
  if (!isRepeatKind(kind)) return { repeat: '', repeatDay: null };
  const n = Number(day);
  return { repeat: kind, repeatDay: needsBaseDay(kind) && Number.isInteger(n) && n >= 1 && n <= 31 ? n : null };
}

export function toRepeatCell(repeat: RepeatKind | '', repeatDay: number | null): string {
  if (!repeat) return '';
  return needsBaseDay(repeat) && repeatDay ? `${repeat}:${repeatDay}` : repeat;
}

// ---------------------------------------------------------------
// 日付の計算
// ---------------------------------------------------------------
function toDate(s: string): Date {
  return new Date(`${s}T00:00:00Z`);
}
function toStr(d: Date): string {
  return d.toISOString().slice(0, 10);
}
// その月の最後の日（2027年2月 → 28）。month は 0 が1月
function lastDayOfMonth(year: number, month: number): number {
  return new Date(Date.UTC(year, month + 1, 0)).getUTCDate();
}

// 1回分だけ進めます。
function stepOnce(date: string, kind: RepeatKind, baseDay: number): string {
  const d = toDate(date);
  if (kind === '毎日') return toStr(new Date(d.getTime() + 86400000));
  if (kind === '毎週') return toStr(new Date(d.getTime() + 7 * 86400000));
  let y = d.getUTCFullYear();
  let m = d.getUTCMonth();
  if (kind === '毎月') {
    m += 1;
    if (m === 12) {
      m = 0;
      y += 1;
    }
  } else {
    y += 1; // 毎年
  }
  // 次の月（年）に、もとの日が無ければ、その月の最後の日にします（31日 → 2月は28日）
  const day = Math.min(baseDay, lastDayOfMonth(y, m));
  return toStr(new Date(Date.UTC(y, m, day)));
}

// 「YYYY-MM-DD」の形で、本当にある日付なら true（シートに手で「2026/12/20」と書かれた場合などに備える）
export function isValidDate(s: unknown): s is string {
  if (typeof s !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(s)) return false;
  const d = toDate(s);
  return !Number.isNaN(d.getTime()) && toStr(d) === s;
}

// 次の期日を返します。期日や今日の形が正しくなければ null（計算しない）。
// - もとの期日から1回分進めます
// - それでも今日より前なら、今日以降になるまで進めます（毎日のものを3日ためて完了しても、次は今日か明日）
// baseDay：毎月・毎年の「もとの日」。分からなければ期日の日を使います
export function nextDueDate(dueDate: string, kind: RepeatKind, baseDay: number | null, today: string): string | null {
  if (!isValidDate(dueDate) || !isValidDate(today)) return null;
  const base = baseDay ?? dayOf(dueDate);
  let d = stepOnce(dueDate, kind, base);
  // 期日がとても古くても止まるよう、回数に上限を付けます（毎日で約27年分）
  for (let i = 0; i < 10000 && d < today; i++) d = stepOnce(d, kind, base);
  return d;
}
