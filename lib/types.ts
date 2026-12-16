import type { RepeatKind } from './config';

// 画面とサーバーの両方で使う「ToDo 1 件」の形を決めています。
// dueDate（期日）と日時は、どれも「YYYY-MM-DD」や「YYYY-MM-DD HH:MM:SS」という文字列です。
// （ブラウザとサーバーで時刻のずれが起きないよう、文字列でやり取りします）

export type Todo = {
  id: string; //ToDo を見分けるための 8 文字の ID
  title: string; // タイトル（必須）
  content: string; // 内容（任意・空なら空文字）
  dueDate: string; // 期日（YYYY-MM-DD・未設定なら空文字）
  done: boolean; // 完了しているか
  createdAt: string; // 作成日時
  updatedAt: string; // 更新日時
  order: number | null; // 「自分の順」の並び順（小さいほど上。未設定は null）
  repeat: RepeatKind | ''; // 繰り返し（毎日・毎週・毎月・毎年。なしは空文字）
  repeatDay: number | null; // 毎月・毎年の「もとの日」（1/31 → 2/28 → 3/31 にするため）
  nextId: string; // 完了したときに作った次の回の ID（無ければ空文字）
};

// PATCH /api/todos/[id] の返事。更新した1件に、繰り返しで増えた・消えた次の回の知らせを足します。
export type PatchResponse = Todo & {
  createdNext: Todo | null; // 完了にして作られた次の回
  removedNextId: string | null; // 未完了に戻して消えた次の回の ID
};

// GET /api/todos の返事の形。
// mode は「どこに保存しているか」を表します。
export type ListResponse = {
  mode: 'sheets' | 'trial' | 'error';
  todos: Todo[];
  message?: string; // mode が 'error' のときに画面上部へ出すメッセージ
};
