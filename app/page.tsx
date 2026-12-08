'use client';

import { useCallback, useEffect, useMemo, useState } from 'react';
import { Check, Plus, Square } from 'lucide-react';
import { CONTENT_MAX, TITLE_MAX } from '@/lib/config';
import {
  Sheet,
  SheetContent,
  SheetHeader,
  SheetTitle,
} from '@/components/ui/sheet';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Textarea } from '@/components/ui/textarea';
import { Label } from '@/components/ui/label';
import type { ListResponse, Todo } from '@/lib/types';

type FormState = {
  id: string | null; // null は新規、ID ありは編集
  title: string;
  content: string;
  dueDate: string;
};

// 空欄の入力フォーム（新規登録のときの初期状態）
const emptyForm: FormState = { id: null, title: '', content: '', dueDate: '' };

export default function TodoPage() {
  const [todos, setTodos] = useState<Todo[]>([]);
  const [mode, setMode] = useState<ListResponse['mode'] | null>(null);
  const [banner, setBanner] = useState<string | null>(null); // 画面上部に出すお知らせ
  const [sheetOpen, setSheetOpen] = useState(false);
  const [form, setForm] = useState<FormState>(emptyForm);
  const [confirmOverdue, setConfirmOverdue] = useState(false); // 過去の期日チェック用
  const [confirmDelete, setConfirmDelete] = useState<FormState | null>(null); // 削除チェック用
  const [loading, setLoading] = useState(true);

  // ------------------------------------------------------------
  // 一覧を読み込む
  // ------------------------------------------------------------
  const load = useCallback(
    async (retried = false) => {
      try {
        const res = await fetch('/api/todos', { cache: 'no-store' });
        if (res.status === 401) {
          setBanner('ログインが切れました → 合言葉をもう一度入れてください');
          setLoading(false);
          return;
        }
        const data = (await res.json()) as ListResponse;
        setTodos(data.todos ?? []);
        setMode(data.mode);
        if (data.mode === 'error' && data.message) setBanner(data.message);
        else if (data.mode === 'trial') setBanner('お試しモード（保存されません）');
        else setBanner(null);
      } catch {
        setBanner('一覧を読み込めませんでした（通信エラー）→ 電波の良い所で画面を開き直してください');
        // 失敗したら 1 秒後に 1 回だけやり直します。
        if (!retried) {
          setTimeout(() => {
            void load(true);
          }, 1000);
        }
      } finally {
        setLoading(false);
      }
    },
    []
  );

  useEffect(() => {
    void load();
  }, [load]);

  // ------------------------------------------------------------
  // 並び替え: 期日の近い順 → 期日なし → 完了は一番下。表示用にだけ使います。
  // ------------------------------------------------------------
  const today = useToday();
  const sorted = useMemo(() => {
    const rank = (t: Todo) => {
      if (t.done) return 3;
      if (!t.dueDate) return 2;
      return 1;
    };
    return [...todos].sort((a, b) => {
      if (rank(a) !== rank(b)) return rank(a) - rank(b);
      if (rank(a) === 1) return a.dueDate.localeCompare(b.dueDate);
      return a.createdAt.localeCompare(b.createdAt);
    });
  }, [todos]);

  // ------------------------------------------------------------
  // 完了・未完了の切り替え。先に画面を変え、失敗したら元に戻します。
  // ------------------------------------------------------------
  const toggleDone = async (todo: Todo) => {
    const prev = todos;
    setTodos((ts) => ts.map((t) => (t.id === todo.id ? { ...t, done: !t.done } : t)));
    try {
      const res = await fetch(`/api/todos/${todo.id}`, {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ done: !todo.done }),
      });
      if (res.status === 401) {
        setTodos(prev);
        setBanner('ログインが切れました → 合言葉をもう一度入れてください');
        window.location.href = '/login';
        return;
      }
      if (!res.ok) throw new Error();
    } catch {
      setTodos(prev);
      setBanner('保存できませんでした（通信エラー）→ 電波の良い所でもう一度押してください。画面は元に戻しました');
    }
  };

  // ------------------------------------------------------------
  // 追加・編集の保存。先に画面を変え、失敗したら元に戻します。
  // ------------------------------------------------------------
  const save = async () => {
    if (!form.title.trim()) return;
    const prev = todos;
    const title = form.title.trim();
    const content = form.content.trim();
    const dueDate = form.dueDate;

    // 「先に画面を変える」ための仮の ToDo を作ります。
    if (form.id === null) {
      const temp: Todo = {
        id: 'temp-' + Date.now(),
        title,
        content,
        dueDate,
        done: false,
        createdAt: '',
        updatedAt: '',
      };
      setTodos((ts) => [temp, ...ts]);
    } else {
      setTodos((ts) =>
        ts.map((t) => (t.id === form.id ? { ...t, title, content, dueDate } : t))
      );
    }
    setSheetOpen(false);
    setConfirmOverdue(false);

    try {
      const res = form.id === null
        ? await fetch('/api/todos', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ title, content, dueDate }),
          })
        : await fetch(`/api/todos/${form.id}`, {
            method: 'PATCH',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ title, content, dueDate }),
          });
      if (res.status === 401) {
        setBanner('ログインが切れました → 合言葉をもう一度入れてください');
        window.location.href = '/login';
        return;
      }
      if (!res.ok) {
        const data = await res.json().catch(() => ({}));
        throw new Error(typeof data.message === 'string' ? data.message : '');
      }
      await load(); // 本物のデータを取り直して画面をそろえます
    } catch (e) {
      setTodos(prev);
      setBanner(
        e instanceof Error && e.message
          ? `${e.message} → もう一度お試しください。画面は元に戻しました`
          : '保存できませんでした（通信エラー）→ 電波の良い所でもう一度押してください。画面は元に戻しました'
      );
    }
  };

  // ------------------------------------------------------------
  // 削除。先に画面から消し、失敗したら元に戻します。
  // ------------------------------------------------------------
  const remove = async (id: string) => {
    const prev = todos;
    setTodos((ts) => ts.filter((t) => t.id !== id));
    setConfirmDelete(null);
    setSheetOpen(false); // 削除したら編集シートも閉じます
    try {
      const res = await fetch(`/api/todos/${id}`, { method: 'DELETE' });
      if (res.status === 401) {
        setBanner('ログインが切れました → 合言葉をもう一度入れてください');
        window.location.href = '/login';
        return;
      }
      if (!res.ok) throw new Error();
    } catch {
      setTodos(prev);
      setBanner('保存できませんでした（通信エラー）→ 電波の良い所でもう一度押してください。画面は元に戻しました');
    }
  };

  // ------------------------------------------------------------
  // 画面
  // ------------------------------------------------------------
  return (
    <main className="mx-auto min-h-dvh max-w-md bg-slate-50 px-4 pb-28 pt-6">
      <h1 className="mb-4 text-xl font-bold text-slate-900">ToDo リスト</h1>

      {banner && (
        <div
          role="alert"
          className="mb-4 rounded-lg border border-amber-300 bg-amber-50 px-3 py-2 text-sm text-amber-800"
        >
          {banner}
        </div>
      )}

      {loading ? (
        <p className="text-sm text-slate-500">読み込み中…</p>
      ) : sorted.length === 0 ? (
        <div className="rounded-xl border border-slate-200 bg-white p-6 text-center text-sm text-slate-600">
          やることはまだありません。下の「＋ 追加」から登録してください
        </div>
      ) : (
        <ul className="space-y-2">
          {sorted.map((t) => (
            <li
              key={t.id}
              className="flex items-start gap-3 rounded-xl border border-slate-200 bg-white p-3"
            >
              {/* 完了・未完了のチェック */}
              <button
                type="button"
                aria-label={t.done ? '未完了にする' : '完了にする'}
                onClick={() => void toggleDone(t)}
                className="mt-0.5 flex h-11 w-11 shrink-0 items-center justify-center rounded-lg text-slate-400 hover:bg-slate-100"
              >
                {t.done ? (
                  <span className="flex h-6 w-6 items-center justify-center rounded-md bg-emerald-500 text-white">
                    <Check className="h-4 w-4" />
                  </span>
                ) : (
                  <Square className="h-6 w-6" />
                )}
              </button>

              {/* 行の本体。押すと編集シートが出ます */}
              <button
                type="button"
                onClick={() => {
                  setForm({ id: t.id, title: t.title, content: t.content, dueDate: t.dueDate });
                  setSheetOpen(true);
                }}
                className="min-w-0 flex-1 text-left"
              >
                <p className={`break-words text-sm font-medium ${t.done ? 'text-slate-400 line-through' : 'text-slate-900'}`}>
                  {t.title}
                </p>
                {t.content && (
                  <p className={`mt-0.5 break-words text-xs ${t.done ? 'text-slate-300' : 'text-slate-500'}`}>
                    {t.content}
                  </p>
                )}
                <div className="mt-1 flex items-center gap-2 text-xs">
                  {!t.done && t.dueDate && t.dueDate < today && (
                    <span className="font-semibold text-red-600">期限切れ</span>
                  )}
                  {!t.done && t.dueDate === today && (
                    <span className="font-semibold text-orange-500">今日</span>
                  )}
                  {t.dueDate && (
                    <span className={t.done ? 'text-slate-300' : 'text-slate-400'}>
                      期日 {t.dueDate}
                    </span>
                  )}
                </div>
              </button>
            </li>
          ))}
        </ul>
      )}

      {/* 画面下部に固定の「＋ 追加」ボタン */}
      <div className="fixed inset-x-0 bottom-0 border-t border-slate-200 bg-white/90 p-4 backdrop-blur">
        <div className="mx-auto max-w-md">
          <Button
            type="button"
            onClick={() => {
              setForm(emptyForm);
              setSheetOpen(true);
            }}
            className="h-12 w-full rounded-xl bg-blue-600 text-base font-bold text-white hover:bg-blue-700"
          >
            <Plus className="mr-1 h-5 w-5" /> 追加
          </Button>
        </div>
      </div>

      {/* 入力用のシート（下から出ます） */}
      <Sheet open={sheetOpen} onOpenChange={setSheetOpen}>
        <SheetContent side="bottom" className="max-h-[90dvh] overflow-y-auto rounded-t-2xl p-6">
          <SheetHeader className="p-0 text-left">
            <SheetTitle>{form.id === null ? 'ToDo を追加' : 'ToDo を編集'}</SheetTitle>
          </SheetHeader>

          <div className="mt-4 space-y-4">
            <div className="space-y-1.5">
              <Label htmlFor="todo-title">
                タイトル <span className="text-red-500">必須</span>（{TITLE_MAX}文字まで）
              </Label>
              <Input
                id="todo-title"
                value={form.title}
                maxLength={TITLE_MAX}
                placeholder="例: 牛乳を買う"
                onChange={(e) => setForm((f) => ({ ...f, title: e.target.value }))}
              />
            </div>
            <div className="space-y-1.5">
              <Label htmlFor="todo-content">内容（{CONTENT_MAX}文字まで）</Label>
              <Textarea
                id="todo-content"
                value={form.content}
                maxLength={CONTENT_MAX}
                rows={4}
                placeholder="詳しい内容を入力（任意）"
                onChange={(e) => setForm((f) => ({ ...f, content: e.target.value }))}
              />
            </div>
            <div className="space-y-1.5">
              <Label htmlFor="todo-due">期日（任意）</Label>
              <Input
                id="todo-due"
                type="date"
                value={form.dueDate}
                onChange={(e) => setForm((f) => ({ ...f, dueDate: e.target.value }))}
              />
            </div>

            {/* タイトルが空のあいだは押せない */}
            <Button
              type="button"
              disabled={!form.title.trim()}
              onClick={() => {
                if (form.id === null && form.dueDate && form.dueDate < today) {
                  setConfirmOverdue(true);
                  return;
                }
                void save();
              }}
              className="h-12 w-full rounded-xl bg-blue-600 text-base font-bold text-white hover:bg-blue-700"
            >
              {form.id === null ? '登録する' : '保存する'}
            </Button>

            {/* 編集のときだけ出る「削除」 */}
            {form.id !== null && (
              <button
                type="button"
                onClick={() => setConfirmDelete(form)}
                className="mx-auto block h-11 px-4 text-sm text-red-600 underline"
              >
                削除
              </button>
            )}
          </div>
        </SheetContent>
      </Sheet>

      {/* 期日が過去のときの確認 */}
      <Sheet open={confirmOverdue} onOpenChange={setConfirmOverdue}>
        <SheetContent side="bottom" className="rounded-t-2xl p-6">
          <SheetHeader>
            <SheetTitle>確認</SheetTitle>
          </SheetHeader>
          <p className="mt-2 text-sm text-slate-700">過去の日付ですが、よろしいですか？</p>
          <div className="mt-4 flex gap-3">
            <Button
              type="button"
              variant="outline"
              className="h-12 flex-1 rounded-xl"
              onClick={() => setConfirmOverdue(false)}
            >
              いいえ
            </Button>
            <Button
              type="button"
              className="h-12 flex-1 rounded-xl bg-blue-600 text-white hover:bg-blue-700"
              onClick={() => {
                setConfirmOverdue(false);
                void save();
              }}
            >
              はい
            </Button>
          </div>
        </SheetContent>
      </Sheet>

      {/* 削除の確認 */}
      <Sheet open={confirmDelete !== null} onOpenChange={(o) => !o && setConfirmDelete(null)}>
        <SheetContent side="bottom" className="rounded-t-2xl p-6">
          <SheetHeader>
            <SheetTitle>確認</SheetTitle>
          </SheetHeader>
          <p className="mt-2 break-words text-sm text-slate-700">
            「{confirmDelete?.title}」を削除しますか？
          </p>
          <div className="mt-4 flex gap-3">
            <Button
              type="button"
              variant="outline"
              className="h-12 flex-1 rounded-xl"
              onClick={() => setConfirmDelete(null)}
            >
              やめる
            </Button>
            <Button
              type="button"
              variant="destructive"
              className="h-12 flex-1 rounded-xl"
              onClick={() => {
                if (confirmDelete?.id) void remove(confirmDelete.id);
              }}
            >
              削除する
            </Button>
          </div>
        </SheetContent>
      </Sheet>
    </main>
  );
}

// 「今日」を日本時間で取得します。1 分ごとに見直します（深夜の日付変わり対応）。
function useToday(): string {
  const [today, setToday] = useState('');
  useEffect(() => {
    const calc = () => {
      const p = new Intl.DateTimeFormat('ja-JP', {
        timeZone: 'Asia/Tokyo',
        year: 'numeric',
        month: '2-digit',
        day: '2-digit',
      }).formatToParts(new Date());
      const g = (t: string) => p.find((x) => x.type === t)?.value ?? '';
      setToday(`${g('year')}-${g('month')}-${g('day')}`);
    };
    calc();
    const id = setInterval(calc, 60 * 1000);
    return () => clearInterval(id);
  }, []);
  return today;
}
