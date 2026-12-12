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
};

// GET /api/todos の返事の形。
// mode は「どこに保存しているか」を表します。
export type ListResponse = {
  mode: 'sheets' | 'trial' | 'error';
  todos: Todo[];
  message?: string; // mode が 'error' のときに画面上部へ出すメッセージ
};
