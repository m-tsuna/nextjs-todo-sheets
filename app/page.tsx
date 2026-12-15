'use client';

import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { AnimatePresence, Reorder, motion, useDragControls } from 'framer-motion';
import { Check, ChevronDown, GripVertical, Plus, Repeat, Square, Undo2, WifiOff, X } from 'lucide-react';
import { CONTENT_MAX, INSTALL_HINT_KEY, LIST_CACHE_KEY, REPEAT_KINDS, SORT_MODE_KEY, TITLE_MAX } from '@/lib/config';
import { dayOf, needsBaseDay, nextDueDate, type RepeatKind } from '@/lib/repeat';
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
import type { ListResponse, PatchResponse, Todo } from '@/lib/types';

type FormState = {
  id: string | null; // null は新規、ID ありは編集
  title: string;
  content: string;
  dueDate: string;
  repeat: RepeatKind | ''; // 繰り返し（なしは空文字）
  // 編集のとき、開いた時点の期日・繰り返し・もとの日（「次は 〇〇」を正しく出すため）
  orig: { dueDate: string; repeat: RepeatKind | ''; repeatDay: number | null } | null;
};

// 画面下に出す「元に戻す」バーの中身。
type UndoState =
  | { kind: 'done'; todo: Todo; nextDue: string | null } // 完了にした（未完了に戻せる）。nextDue は繰り返しで作った次の回の期日
  | { kind: 'delete'; todo: Todo }; // 削除した（同じ内容で作り直せる）

// サーバーが返したエラーの文（利用者向けの日本語）。通信そのものの失敗と見分けるために使います。
class ServerMessage extends Error {}

// 空欄の入力フォーム（新規登録のときの初期状態）
const emptyForm: FormState = { id: null, title: '', content: '', dueDate: '', repeat: '', orig: null };

// ------------------------------------------------------------
// 圏外用の保存（localStorage）。最後に読めた一覧と、その時刻を置きます。
// ------------------------------------------------------------
type ListCache = { savedAt: number; todos: Todo[] };

function saveListCache(todos: Todo[]) {
  try {
    const data: ListCache = { savedAt: Date.now(), todos };
    localStorage.setItem(LIST_CACHE_KEY, JSON.stringify(data));
  } catch {
    // 保存できない設定のブラウザ（プライベートモードなど）でも、ふだんの使い方は変わりません。
  }
}

function readListCache(): ListCache | null {
  try {
    const raw = localStorage.getItem(LIST_CACHE_KEY);
    if (!raw) return null;
    const data = JSON.parse(raw) as ListCache;
    if (typeof data.savedAt !== 'number' || !Array.isArray(data.todos)) return null;
    // 前の版で保存した一覧には「並び順」の欄が無いので、「なし（null）」にそろえます。
    return { ...data, todos: data.todos.map((t) => ({ ...t, order: t.order ?? null })) };
  } catch {
    return null;
  }
}

// 「12/12 18:30」の形（日本時間）
function formatSavedAt(ms: number): string {
  const p = new Intl.DateTimeFormat('ja-JP', {
    timeZone: 'Asia/Tokyo',
    month: 'numeric',
    day: 'numeric',
    hour: '2-digit',
    minute: '2-digit',
    hour12: false,
  }).formatToParts(new Date(ms));
  const g = (t: string) => p.find((x) => x.type === t)?.value ?? '';
  return `${g('month')}/${g('day')} ${g('hour')}:${g('minute')}`;
}

const OFFLINE_BLOCK_MESSAGE = '圏外のため変更できません → 電波の良い所でもう一度押してください';

export default function TodoPage() {
  const [todos, setTodos] = useState<Todo[]>([]);
  const [mode, setMode] = useState<ListResponse['mode'] | null>(null);
  const [banner, setBanner] = useState<string | null>(null); // 画面上部に出すお知らせ
  const [sheetOpen, setSheetOpen] = useState(false);
  const [form, setForm] = useState<FormState>(emptyForm);
  const [confirmOverdue, setConfirmOverdue] = useState(false); // 過去の期日チェック用
  const [confirmDelete, setConfirmDelete] = useState<FormState | null>(null); // 削除チェック用
  const [undo, setUndo] = useState<UndoState | null>(null); // 「元に戻す」バーの中身
  const [loading, setLoading] = useState(true);
  // 完了にした直後の行（☑ を少し見せてから「完了したもの」にしまうため）
  const [justDone, setJustDone] = useState<Set<string>>(new Set());
  const [showDone, setShowDone] = useState(false); // 「完了したもの」を開いているか
  // いま送信中・ドラッグ中の操作の数（0 のときだけ一覧を読み直す）。
  // 操作ごとに +1、終わったら -1。1つの印を共有すると、先に終わった操作が印を外してしまうため数で数えます。
  const sendingRef = useRef(0);
  const undoTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  // 圏外のとき：表示している一覧を保存した時刻（つながっているときは null）
  const [offlineAt, setOfflineAt] = useState<number | null>(null);
  const lastLoadedAtRef = useRef<number | null>(null); // 最後に一覧を読めた時刻
  const [offlineAlert, setOfflineAlert] = useState(false); // 「圏外のため変更できません」を出しているか
  const offlineAlertTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const [showInstallHint, setShowInstallHint] = useState(false); // 「ホーム画面に追加」の案内
  // 一覧の並び方：'due' 期日順 ／ 'custom' 自分の順（ドラッグで並べ替えられる）
  const [sortMode, setSortMode] = useState<'due' | 'custom'>('due');
  // ドラッグ中の並び（指を離すまでは画面の中だけで動かし、離したら保存する）
  const [dragIds, setDragIds] = useState<string[] | null>(null);
  const dragIdsRef = useRef<string[] | null>(null);

  // 圏外なら「変更できません」を4秒出して true を返します。変更の操作の最初に呼びます。
  const blockIfOffline = useCallback((): boolean => {
    const offline = offlineAt !== null || (typeof navigator !== 'undefined' && navigator.onLine === false);
    if (!offline) return false;
    setOfflineAlert(true);
    if (offlineAlertTimerRef.current) clearTimeout(offlineAlertTimerRef.current);
    offlineAlertTimerRef.current = setTimeout(() => setOfflineAlert(false), 4000);
    return true;
  }, [offlineAt]);

  // 「元に戻す」バーを 5 秒間だけ出します。
  const showUndo = useCallback((state: UndoState) => {
    setUndo(state);
    if (undoTimerRef.current) clearTimeout(undoTimerRef.current);
    undoTimerRef.current = setTimeout(() => setUndo(null), 5000);
  }, []);

  // ------------------------------------------------------------
  // 一覧を読み込む
  // ------------------------------------------------------------
  const load = useCallback(
    async (retried = false) => {
      // ① 通信そのもの。ここで失敗したときだけ「圏外」とみなします。
      let res: Response;
      try {
        res = await fetch('/api/todos', { cache: 'no-store' });
      } catch {
        // 通信できない（圏外など）。最後に読めた一覧があれば、それを出します。
        const cache = readListCache();
        if (cache) {
          setTodos(cache.todos);
          setOfflineAt(cache.savedAt);
          setBanner(null);
        } else {
          setBanner('圏外のため一覧を読めません → 電波の良い所で開き直してください');
        }
        setLoading(false);
        // 失敗したら 1 秒後に 1 回だけやり直します。
        if (!retried) {
          setTimeout(() => {
            void load(true);
          }, 1000);
        }
        return;
      }

      // ② 返事が届いた（電波はある）。ここからの失敗はサーバー側の問題として知らせます。
      setOfflineAt(null);
      setOfflineAlert(false);
      try {
        if (res.status === 401) {
          // ログイン切れ：スマホに置いた一覧も消します（ログインしていない人に見せないため）。
          try {
            localStorage.removeItem(LIST_CACHE_KEY);
          } catch {
            // 消せない設定のブラウザでも続けます。
          }
          setTodos([]);
          setMode(null);
          setBanner('ログインが切れました → 合言葉をもう一度入れてください');
          return;
        }
        const data = (await res.json().catch(() => null)) as (ListResponse & { message?: string }) | null;
        if (!res.ok || !data || !Array.isArray(data.todos)) {
          // サーバーのエラー（スプレッドシートを開けない・時間切れなど）。一覧は今のまま残します。
          setBanner(
            data && typeof data.message === 'string'
              ? data.message
              : '一覧を読み込めませんでした（サーバーのエラー）→ 少し時間をおいて画面を開き直してください'
          );
          return;
        }
        setTodos(data.todos);
        setMode(data.mode);
        if (data.mode === 'error' && data.message) setBanner(data.message);
        else if (data.mode === 'trial') setBanner('お試しモード（保存されません）');
        else setBanner(null);
        lastLoadedAtRef.current = Date.now();
      } finally {
        setLoading(false);
      }
    },
    []
  );

  // ----------------------------------------------------------
  // 一覧が変わるたびに、圏外のときのために保存し直します。
  // （登録・完了・削除のあとも、すぐ圏外の一覧に入るように）
  // 圏外で表示しているとき・ログインしていないとき・仮の行（送信中）は保存しません。
  // ----------------------------------------------------------
  useEffect(() => {
    if (loading || offlineAt !== null) return;
    if (mode !== 'sheets' && mode !== 'trial') return;
    saveListCache(todos.filter((t) => !t.id.startsWith('temp-')));
  }, [todos, mode, offlineAt, loading]);

  useEffect(() => {
    void load();
  }, [load]);

  // ----------------------------------------------------------
  // 画面が見える状態に戻ったら一覧を取り直します。
  // 送信中（登録・編集・完了・削除の最中）は邪魔をしないように取り直しません。
  // ----------------------------------------------------------
  useEffect(() => {
    const onVisible = () => {
      if (document.visibilityState === 'visible' && sendingRef.current === 0) {
        void load();
      }
    };
    document.addEventListener('visibilitychange', onVisible);
    return () => document.removeEventListener('visibilitychange', onVisible);
  }, [load]);

  // ----------------------------------------------------------
  // 電波が切れたら「圏外」のお知らせを出し、戻ったら自動で読み直します。
  // （「読み直す」ボタンは作らない：押し忘れると古いままになるため）
  // ----------------------------------------------------------
  useEffect(() => {
    const onOffline = () => setOfflineAt((v) => v ?? lastLoadedAtRef.current ?? Date.now());
    const onOnline = () => {
      if (sendingRef.current === 0) void load();
    };
    window.addEventListener('offline', onOffline);
    window.addEventListener('online', onOnline);
    return () => {
      window.removeEventListener('offline', onOffline);
      window.removeEventListener('online', onOnline);
    };
  }, [load]);

  // ----------------------------------------------------------
  // 「ホーム画面に追加」の案内。スマホのブラウザで開いていて、まだ × で消していないときだけ出します。
  // ----------------------------------------------------------
  useEffect(() => {
    const standalone =
      window.matchMedia('(display-mode: standalone)').matches ||
      (navigator as Navigator & { standalone?: boolean }).standalone === true;
    const touch = window.matchMedia('(pointer: coarse)').matches;
    let closed = false;
    try {
      closed = localStorage.getItem(INSTALL_HINT_KEY) === '1';
    } catch {
      closed = false;
    }
    setShowInstallHint(!standalone && touch && !closed);
  }, []);

  // 前に選んだ並び方を読み出します。
  useEffect(() => {
    try {
      if (localStorage.getItem(SORT_MODE_KEY) === 'custom') setSortMode('custom');
    } catch {
      // 読めなければ期日順のまま。
    }
  }, []);

  const changeSortMode = (m: 'due' | 'custom') => {
    setSortMode(m);
    try {
      localStorage.setItem(SORT_MODE_KEY, m);
    } catch {
      // 覚えられなくても、この画面では切り替わります。
    }
  };

  const closeInstallHint = () => {
    setShowInstallHint(false);
    try {
      localStorage.setItem(INSTALL_HINT_KEY, '1');
    } catch {
      // 覚えられなくても、この画面では消えます。
    }
  };

  // ------------------------------------------------------------
  // 並べ方（表示用にだけ使います）
  // - 期日順：期日の近い順 → 期日なし → 完了は一番下
  // - 自分の順：並び順の小さい順 → 並び順の無い古い行は期日順 → 完了は一番下
  // ------------------------------------------------------------
  const today = useToday();
  const sorted = useMemo(() => {
    // 期日順での比べ方（期日のあるもの → 期日なし。同じなら作った順）
    const byDue = (a: Todo, b: Todo) => {
      if (!!a.dueDate !== !!b.dueDate) return a.dueDate ? -1 : 1;
      if (a.dueDate !== b.dueDate) return a.dueDate.localeCompare(b.dueDate);
      return a.createdAt.localeCompare(b.createdAt);
    };
    const isDoneRow = (t: Todo) => t.done && !justDone.has(t.id);
    return [...todos].sort((a, b) => {
      if (isDoneRow(a) !== isDoneRow(b)) return isDoneRow(a) ? 1 : -1;
      if (sortMode === 'custom' && !isDoneRow(a)) {
        // == null：null と undefined（欄が無い）の両方を「並び順なし」とみなす
        if ((a.order == null) !== (b.order == null)) return a.order == null ? 1 : -1;
        if (a.order != null && b.order != null && a.order !== b.order) return a.order - b.order;
      }
      return byDue(a, b);
    });
  }, [todos, justDone, sortMode]);
  // まだやること（完了した直後の行も 0.6 秒だけここに残す）と、完了したもの
  const active = sorted.filter((t) => !t.done || justDone.has(t.id));
  const doneList = sorted.filter((t) => t.done && !justDone.has(t.id));
  // ドラッグ中は指の動きに合わせた並び、それ以外は上の並び
  const activeShown = dragIds
    ? (dragIds.map((id) => active.find((t) => t.id === id)).filter(Boolean) as Todo[])
    : active;

  // ------------------------------------------------------------
  // ドラッグ：つまみを押した瞬間（圏外なら止める）と、指を離した瞬間（保存）。
  // 先に画面の順番を変え、保存に失敗したら元の順に戻します。
  // ------------------------------------------------------------
  // つまみを押したとき：圏外なら止める
  const canStartDrag = (): boolean => !blockIfOffline();
  // 実際に動き始めたとき：ドラッグ中に一覧を読み直して、指の下の行が入れ替わらないようにする
  // （押しただけで動かさないと「終わり」が来ないので、印は動き始めてから付ける）
  const onDragBegin = () => {
    sendingRef.current += 1; // 指を離したあと commitOrder で -1
  };

  const onReorder = (ids: string[]) => {
    dragIdsRef.current = ids;
    setDragIds(ids);
  };

  const commitOrder = async () => {
    const ids = dragIdsRef.current;
    dragIdsRef.current = null;
    setDragIds(null);
    // 仮の行（送信中）と、完了した直後の行は並び順に入れません。
    const realIds = (ids ?? []).filter((id) => {
      const t = todos.find((x) => x.id === id);
      return t && !t.id.startsWith('temp-') && !t.done;
    });
    const before = active.filter((t) => !t.id.startsWith('temp-') && !t.done).map((t) => t.id);
    if (!ids || realIds.join(',') === before.join(',')) {
      sendingRef.current = Math.max(0, sendingRef.current - 1); // 動かしていない
      return;
    }
    // 失敗したときに戻すのは「並び順」だけ（送っている間に押した ☑ などは消さない）
    const prevOrder = new Map(todos.map((t) => [t.id, t.order]));
    const rollbackOrder = () =>
      setTodos((ts) => ts.map((t) => (prevOrder.has(t.id) ? { ...t, order: prevOrder.get(t.id) ?? null } : t)));
    const orderOf = new Map(realIds.map((id, i) => [id, i + 1]));
    setTodos((ts) => ts.map((t) => (orderOf.has(t.id) ? { ...t, order: orderOf.get(t.id)! } : t)));
    try {
      const res = await fetch('/api/todos/order', {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ ids: realIds }),
      });
      if (res.status === 401) {
        rollbackOrder();
        setBanner('ログインが切れました → 合言葉をもう一度入れてください');
        window.location.href = '/login';
        return;
      }
      if (res.status === 400) {
        // 別の端末で消されたやることが混ざっていた、など。サーバーの文を出し、一覧を最新にします。
        const data = await res.json().catch(() => ({}));
        rollbackOrder();
        // 先に読み直してから文を出す（読み直しが成功すると、お知らせを消してしまうため）
        await load();
        setBanner(
          `${typeof data.message === 'string' ? data.message : '並び順を保存できませんでした'} → 一覧を最新にしました。もう一度動かしてください`
        );
        return;
      }
      if (!res.ok) throw new Error();
    } catch {
      rollbackOrder();
      setBanner('並び順を保存できませんでした（通信エラー）→ もう一度動かしてください。順番は元に戻しました');
    } finally {
      sendingRef.current = Math.max(0, sendingRef.current - 1);
    }
  };

  // 繰り返しで作られた次の回を一覧に足し、消えた次の回を一覧から外します。
  const applyRepeatResult = (data: PatchResponse | null) => {
    if (!data) return;
    const created = data.createdNext;
    const removedId = data.removedNextId;
    if (!created && !removedId) return;
    setTodos((ts) => {
      let n = ts;
      if (removedId) n = n.filter((t) => t.id !== removedId);
      if (created && !n.some((t) => t.id === created.id)) n = [...n, created];
      // もとの行の「次の回」の欄も、サーバーと同じにしておきます
      return n.map((t) => (t.id === data.id ? { ...t, nextId: data.nextId } : t));
    });
  };

  // ------------------------------------------------------------
  // 完了・未完了の切り替え。先に画面を変え、失敗したら元に戻します。
  // ------------------------------------------------------------
  const toggleDone = async (todo: Todo) => {
    if (blockIfOffline()) return;
    const prev = todos;
    // 完了したものを未完了に戻すときは「自分の順」の一番上に入れます
    // （完了している間にほかの行を並べ替えていると、古い番号ではどこに出るか分からないため）
    const backOrder = todo.done ? -Date.now() : undefined;
    setTodos((ts) =>
      ts.map((t) => (t.id === todo.id ? { ...t, done: !t.done, ...(backOrder !== undefined ? { order: backOrder } : {}) } : t))
    );
    if (!todo.done) {
      // ☑ と取り消し線を 0.6 秒見せてから、「完了したもの」にしまいます（押せたことが分かるように）
      setJustDone((s) => new Set(s).add(todo.id));
      setTimeout(() => {
        setJustDone((s) => {
          const n = new Set(s);
          n.delete(todo.id);
          return n;
        });
      }, 600);
    }
    sendingRef.current += 1;
    try {
      const res = await fetch(`/api/todos/${todo.id}`, {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(backOrder !== undefined ? { done: false, order: backOrder } : { done: true }),
      });
      if (res.status === 401) {
        setTodos(prev);
        setBanner('ログインが切れました → 合言葉をもう一度入れてください');
        window.location.href = '/login';
        return;
      }
      if (!res.ok) {
        const err = await res.json().catch(() => ({}));
        throw new ServerMessage(typeof err.message === 'string' ? err.message : '');
      }
      // 繰り返しのものは、サーバーが次の回を作る・消すので、その知らせを一覧に入れます。
      const data = (await res.json().catch(() => null)) as PatchResponse | null;
      applyRepeatResult(data);
      // 完了にしたときだけ「元に戻す」を出します（未完了に戻す操作では出しません）。
      if (!todo.done) showUndo({ kind: 'done', todo, nextDue: data?.createdNext?.dueDate ?? null });
    } catch (e) {
      setTodos(prev);
      // サーバーが返した文（直し方つき）だけをそのまま出します。
      // 通信が切れたときのブラウザの文（Failed to fetch など）は英語で分かりにくいので出しません。
      setBanner(
        e instanceof ServerMessage && e.message
          ? `${e.message}。画面は元に戻しました`
          : '保存できませんでした（通信エラー）→ 電波の良い所でもう一度押してください。画面は元に戻しました'
      );
    } finally {
      sendingRef.current = Math.max(0, sendingRef.current - 1);
    }
  };

  // ------------------------------------------------------------
  // 追加・編集の保存。先に画面を変え、失敗したら元に戻します。
  // ------------------------------------------------------------
  const save = async () => {
    if (!form.title.trim()) return;
    if (blockIfOffline()) return;
    const prev = todos;
    const title = form.title.trim();
    const content = form.content.trim();
    const dueDate = form.dueDate;
    const repeat = form.repeat;
    if (repeat && !dueDate) return; // 繰り返しには期日が要る（ボタンも押せないようにしてある）

    // 「先に画面を変える」ための仮の ToDo を作ります。
    if (form.id === null) {
      const temp: Todo = {
        id: 'temp-' + Date.now(),
        order: -Date.now(), // 「自分の順」の一番上に出す（サーバーと同じ決まり）
        title,
        content,
        dueDate,
        done: false,
        createdAt: '',
        updatedAt: '',
        repeat,
        repeatDay: null,
        nextId: '',
      };
      setTodos((ts) => [temp, ...ts]);
    } else {
      setTodos((ts) =>
        ts.map((t) => (t.id === form.id ? { ...t, title, content, dueDate, repeat } : t))
      );
    }
    setSheetOpen(false);
    setConfirmOverdue(false);
    sendingRef.current += 1;

    try {
      const res = form.id === null
        ? await fetch('/api/todos', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ title, content, dueDate, repeat }),
          })
        : await fetch(`/api/todos/${form.id}`, {
            method: 'PATCH',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ title, content, dueDate, repeat }),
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
    } finally {
      sendingRef.current = Math.max(0, sendingRef.current - 1);
    }
  };

  // ------------------------------------------------------------
  // 削除。先に画面から消し、失敗したら元に戻します。
  // ------------------------------------------------------------
  const remove = async (id: string) => {
    if (blockIfOffline()) return;
    const prev = todos;
    const removed = todos.find((t) => t.id === id);
    setTodos((ts) => ts.filter((t) => t.id !== id));
    setConfirmDelete(null);
    setSheetOpen(false); // 削除したら編集シートも閉じます
    sendingRef.current += 1;
    try {
      const res = await fetch(`/api/todos/${id}`, { method: 'DELETE' });
      if (res.status === 401) {
        setBanner('ログインが切れました → 合言葉をもう一度入れてください');
        window.location.href = '/login';
        return;
      }
      if (!res.ok) throw new Error();
      // 消した 1 件を覚えておけば、「元に戻す」で同じ ID・作成日時で作り直せます。
      if (removed) showUndo({ kind: 'delete', todo: removed });
    } catch {
      setTodos(prev);
      setBanner('保存できませんでした（通信エラー）→ 電波の良い所でもう一度押してください。画面は元に戻しました');
    } finally {
      sendingRef.current = Math.max(0, sendingRef.current - 1);
    }
  };

  // ------------------------------------------------------------
  // 「元に戻す」。完了 → 未完了に戻す、削除 → 同じ ID・作成日時で作り直す。
  // ------------------------------------------------------------
  const undoAction = async (state: UndoState) => {
    if (blockIfOffline()) return;
    setUndo(null);
    if (state.kind === 'done') {
      const todo = state.todo;
      const prev = todos;
      setTodos((ts) => ts.map((t) => (t.id === todo.id ? { ...t, done: false } : t)));
      sendingRef.current += 1;
      try {
        const res = await fetch(`/api/todos/${todo.id}`, {
          method: 'PATCH',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ done: false }),
        });
        if (!res.ok) throw new Error();
        // 繰り返しで作った次の回が消えたら、一覧からも外します
        applyRepeatResult((await res.json().catch(() => null)) as PatchResponse | null);
      } catch {
        setTodos(prev);
        setBanner('元に戻せませんでした（通信エラー）→ 電波の良い所でもう一度お試しください');
      } finally {
        sendingRef.current = Math.max(0, sendingRef.current - 1);
      }
      return;
    }
    // 削除のやり直し。同じ ID と作成日時を渡して作り直します。
    const todo = state.todo;
    const prev = todos;
    setTodos((ts) => [...ts, { ...todo }]); // 完了していたものは完了のまま戻す
    sendingRef.current += 1;
    try {
      const res = await fetch('/api/todos', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          id: todo.id,
          createdAt: todo.createdAt,
          order: todo.order, // 元の並び順に戻す
          title: todo.title,
          content: todo.content,
          dueDate: todo.dueDate,
          repeat: todo.repeat ?? '', // 繰り返しと「もとの日」も元どおりに
          repeatDay: todo.repeatDay ?? null,
          done: todo.done, // 完了していたものは完了のまま（未完了で戻すと、次の回と2つ並ぶため）
          nextId: todo.nextId ?? '',
          updatedAt: todo.updatedAt, // 更新日時も元どおり（次の回の「まだ手を付けていない」印を保つ）
        }),
      });
      if (!res.ok) throw new Error();
      await load();
    } catch {
      setTodos(prev);
      setBanner('元に戻せませんでした（通信エラー）→ 電波の良い所でもう一度お試しください');
    } finally {
      sendingRef.current = Math.max(0, sendingRef.current - 1);
    }
  };

  // 入力中の繰り返しの案内：「次は 2027-01-12」か、期日が無いときの注意
  const repeatHint = (() => {
    if (form.repeat === '') return form.dueDate ? null : { tone: 'muted', text: '繰り返すには、先に期日を入れてください' };
    if (!form.dueDate) return { tone: 'error', text: '繰り返すには期日を入れてください' };
    if (!today) return null;
    // 編集で期日も繰り返しも変えていなければ、覚えている「もとの日」を使います（2/28 → 3/31 のため）
    const o = form.orig;
    const base =
      o && o.dueDate === form.dueDate && o.repeat === form.repeat && o.repeatDay
        ? o.repeatDay
        : needsBaseDay(form.repeat)
          ? dayOf(form.dueDate)
          : null;
    const next = nextDueDate(form.dueDate, form.repeat, base, today);
    // 期日の形がおかしいとき（シートに手で「2026/12/20」と書いた場合など）は、計算せずに知らせます
    if (!next) return { tone: 'error', text: '期日の形式が正しくありません → 期日を選び直してください' };
    return { tone: 'info', text: `完了にすると、次は ${next} の分ができます` };
  })();

  // ------------------------------------------------------------
  // 画面
  // ------------------------------------------------------------
  // 一覧の1行の中身（まだやること・完了したもの・ドラッグできる行で使う）
  const rowInner = (t: Todo) => (
    <>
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
                  if (blockIfOffline()) return;
                  setForm({
                    id: t.id,
                    title: t.title,
                    content: t.content,
                    dueDate: t.dueDate,
                    repeat: t.repeat ?? '',
                    orig: { dueDate: t.dueDate, repeat: t.repeat ?? '', repeatDay: t.repeatDay ?? null },
                  });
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
                  {t.repeat && (
                    <span className={`flex items-center gap-0.5 ${t.done ? 'text-slate-300' : 'text-blue-600'}`}>
                      <Repeat className="h-3 w-3" aria-hidden /> {t.repeat}
                    </span>
                  )}
                </div>
              </button>
    </>
  );

  // 期日順・完了したもの：ふつうの行
  const renderRow = (t: Todo) => (
    <motion.li
      key={t.id}
      layout
      initial={{ opacity: 0, y: -8 }}
      animate={{ opacity: 1, y: 0 }}
      exit={{ opacity: 0, height: 0, marginTop: 0, marginBottom: 0 }}
      transition={{ type: 'spring', stiffness: 400, damping: 34 }}
      className={ROW_CLASS}
    >
      {rowInner(t)}
    </motion.li>
  );

  return (
    <main className="mx-auto min-h-dvh max-w-md bg-slate-50 px-4 pb-28 pt-6">
      <div className="mb-4 flex items-center justify-between gap-2">
        <h1 className="text-xl font-bold text-slate-900">ToDo リスト</h1>
        {/* 並び方の切り替え。選んだほうを覚えます */}
        <div role="group" aria-label="並び方" className="flex rounded-lg bg-slate-200 p-0.5 text-sm">
          {(
            [
              ['due', '期日順'],
              ['custom', '自分の順'],
            ] as const
          ).map(([m, label]) => (
            <button
              key={m}
              type="button"
              aria-pressed={sortMode === m}
              onClick={() => changeSortMode(m)}
              className={`h-10 rounded-md px-3 ${
                sortMode === m ? 'bg-white font-semibold text-slate-900 shadow-sm' : 'text-slate-600'
              }`}
            >
              {label}
            </button>
          ))}
        </div>
      </div>

      {offlineAt !== null && (
        <div
          role="status"
          className="mb-4 flex items-start gap-2 rounded-lg border border-slate-300 bg-slate-100 px-3 py-2 text-sm text-slate-700"
        >
          <WifiOff className="mt-0.5 h-4 w-4 shrink-0" />
          <span>圏外です。{formatSavedAt(offlineAt)} の一覧を表示しています（変更はできません）</span>
        </div>
      )}

      {offlineAlert && (
        <div role="alert" className="mb-4 rounded-lg border border-red-300 bg-red-50 px-3 py-2 text-sm text-red-700">
          {OFFLINE_BLOCK_MESSAGE}
        </div>
      )}

      {showInstallHint && (
        <div className="mb-4 flex items-start gap-2 rounded-lg border border-blue-200 bg-blue-50 px-3 py-2 text-sm text-blue-900">
          <p className="flex-1">
            ホーム画面に追加すると、1タップで開けます（iPhone：共有ボタン →「ホーム画面に追加」／Android：︙ →「ホーム画面に追加」）
          </p>
          <button
            type="button"
            aria-label="案内を閉じる"
            onClick={closeInstallHint}
            className="-m-2 flex h-11 w-11 shrink-0 items-center justify-center text-blue-700"
          >
            <X className="h-4 w-4" />
          </button>
        </div>
      )}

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
        <>
          {active.length === 0 && (
            <p className="rounded-xl border border-slate-200 bg-white p-6 text-center text-sm text-slate-600">
              いまやることはありません
            </p>
          )}
          {sortMode === 'custom' ? (
            // 自分の順：右のつまみを持って上下に動かす
            <Reorder.Group axis="y" values={activeShown.map((t) => t.id)} onReorder={onReorder} className="space-y-2">
              {activeShown.map((t) => (
                <DraggableRow
                  key={t.id}
                  id={t.id}
                  canDrag={!t.done && !t.id.startsWith('temp-')}
                  onPointerCheck={canStartDrag}
                  onDragBegin={onDragBegin}
                  onDragEnd={() => void commitOrder()}
                >
                  {rowInner(t)}
                </DraggableRow>
              ))}
            </Reorder.Group>
          ) : (
            <ul className="space-y-2">
              <AnimatePresence initial={false}>{active.map(renderRow)}</AnimatePresence>
            </ul>
          )}

          {/* 完了したもの。ふだんは閉じておき、押すと開く */}
          {doneList.length > 0 && (
            <div className="mt-6">
              <button
                type="button"
                onClick={() => setShowDone((v) => !v)}
                className="flex h-11 w-full items-center gap-1 px-1 text-sm text-slate-500"
                aria-expanded={showDone}
              >
                <ChevronDown className={`h-4 w-4 transition-transform ${showDone ? '' : '-rotate-90'}`} />
                完了したもの（{doneList.length}件）
              </button>
              {showDone && (
                <ul className="mt-1 space-y-2">
                  <AnimatePresence initial={false}>{doneList.map(renderRow)}</AnimatePresence>
                </ul>
              )}
            </div>
          )}
        </>
      )}

      {/* 画面下部に固定の「＋ 追加」ボタン */}
      <div className="fixed inset-x-0 bottom-0 border-t border-slate-200 bg-white/90 p-4 backdrop-blur">
        <div className="mx-auto max-w-md">
          {/* 「元に戻す」バー。完了・削除のあと 5 秒間だけ出ます。 */}
          <AnimatePresence>
            {undo && (
              <motion.div
                initial={{ opacity: 0, y: 8 }}
                animate={{ opacity: 1, y: 0 }}
                exit={{ opacity: 0, y: 8 }}
                className="mb-2 flex items-center justify-between gap-3 rounded-xl bg-slate-800 px-4 py-3 text-sm text-white"
              >
                <span>
                  {undo.kind === 'done' ? '完了にしました' : '削除しました'}
                  {/* 繰り返しのものは、次の回ができたことも知らせます */}
                  {undo.kind === 'done' && undo.nextDue && <span className="block text-xs text-slate-300">次は {undo.nextDue}</span>}
                </span>
                <button
                  type="button"
                  onClick={() => void undoAction(undo)}
                  className="flex h-11 items-center gap-1 rounded-lg px-3 font-semibold text-blue-300 hover:text-blue-200"
                >
                  <Undo2 className="h-4 w-4" /> 元に戻す
                </button>
              </motion.div>
            )}
          </AnimatePresence>
          <Button
            type="button"
            onClick={() => {
              if (blockIfOffline()) return;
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

            {/* 繰り返し。期日が無いと選べません */}
            <div className="space-y-1.5">
              <Label>繰り返し</Label>
              <div role="radiogroup" aria-label="繰り返し" className="grid grid-cols-5 gap-1.5">
                {(['', ...REPEAT_KINDS] as const).map((k) => {
                  const selected = form.repeat === k;
                  const disabled = k !== '' && !form.dueDate;
                  return (
                    <button
                      key={k || 'none'}
                      type="button"
                      role="radio"
                      aria-checked={selected}
                      disabled={disabled}
                      onClick={() => setForm((f) => ({ ...f, repeat: k }))}
                      className={`h-11 rounded-lg border text-sm font-medium ${
                        selected
                          ? 'border-blue-600 bg-blue-600 text-white'
                          : 'border-slate-200 bg-white text-slate-700'
                      } disabled:opacity-40`}
                    >
                      {k || 'なし'}
                    </button>
                  );
                })}
              </div>
              {repeatHint && (
                <p
                  className={`text-xs ${
                    repeatHint.tone === 'error' ? 'font-semibold text-red-600' : repeatHint.tone === 'info' ? 'text-blue-700' : 'text-slate-500'
                  }`}
                >
                  {repeatHint.text}
                </p>
              )}
            </div>

            {/* タイトルが空のあいだは押せない */}
            <Button
              type="button"
              disabled={!form.title.trim() || (form.repeat !== '' && !form.dueDate)}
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

// 行の見た目（ふつうの行とドラッグできる行で同じ）
const ROW_CLASS = 'flex items-start gap-3 overflow-hidden rounded-xl border border-slate-200 bg-white p-3';

// ドラッグ中だけ、画面全体で文字を選べないようにします。
// iPhone では指を長く押すと「文字を選ぶ」動作が始まり、指を動かすと選ぶ範囲がほかの行まで広がるためです。
// つまみを押した指が離れたとき（pointerup）・打ち切られたとき（pointercancel）に元に戻します。
// ほかの指で画面を触って離しても戻さないよう、つまみを押している指の番号（pointerId）を覚えておき、
// つまみを押している指がぜんぶ離れたときだけ戻します。
const draggingPointers = new Set<number>();
function startNoTextSelect(pointerId: number) {
  const root = document.documentElement;
  draggingPointers.add(pointerId);
  root.classList.add('no-text-select');
  window.getSelection()?.removeAllRanges(); // すでに選ばれている文字があれば外す
  const stop = (e: PointerEvent) => {
    if (e.pointerId !== pointerId) return; // ほかの指は無視する
    draggingPointers.delete(pointerId);
    if (draggingPointers.size === 0) root.classList.remove('no-text-select');
    window.removeEventListener('pointerup', stop);
    window.removeEventListener('pointercancel', stop);
  };
  window.addEventListener('pointerup', stop);
  window.addEventListener('pointercancel', stop);
}

// ドラッグできる1行。行のどこでも動くと、スマホで画面を上下に動かすときに行まで動いてしまうので、
// 右の「つまみ（⋮⋮）」を押したときだけ動かします（dragListener={false} と dragControls）。
function DraggableRow({
  id,
  canDrag,
  onPointerCheck,
  onDragBegin,
  onDragEnd,
  children,
}: {
  id: string;
  canDrag: boolean;
  onPointerCheck: () => boolean; // つまみを押したとき。false なら動かさない（圏外など）
  onDragBegin: () => void; // 実際に動き始めたとき
  onDragEnd: () => void;
  children: React.ReactNode;
}) {
  const controls = useDragControls();
  return (
    <Reorder.Item
      value={id}
      dragListener={false}
      dragControls={controls}
      onDragStart={onDragBegin}
      onDragEnd={onDragEnd}
      whileDrag={{ scale: 1.03, boxShadow: '0 10px 24px rgba(15, 23, 42, 0.18)', zIndex: 10 }}
      style={{ position: 'relative' }}
      className={ROW_CLASS}
    >
      {children}
      {canDrag && (
        <button
          type="button"
          aria-label="つまんで上下に動かすと並び替え"
          onPointerDown={(e) => {
            if (!onPointerCheck()) return;
            startNoTextSelect(e.pointerId);
            controls.start(e);
          }}
          // iPhone で長押ししたときの「コピー・調べる」のメニューを出さない
          onContextMenu={(e) => e.preventDefault()}
          // touch-none：つまみの上では画面のスクロールをさせない（指の動きをドラッグに使う）
          // select-none と touch-callout:none：つまみの長押しで文字の選択や長押しメニューを始めない
          // tap-highlight を透明に：iPhone は押したボタンに灰色の四角を付けるが、行を動かしても
          // 四角は押した場所に残り、残像のように見えるため（押していることは行の影と拡大で分かる）
          style={{ WebkitTouchCallout: 'none', WebkitTapHighlightColor: 'transparent' }}
          className="-my-1 -mr-1 flex h-11 w-11 shrink-0 cursor-grab touch-none select-none items-center justify-center rounded-lg text-slate-400 active:cursor-grabbing"
        >
          <GripVertical className="h-5 w-5" />
        </button>
      )}
    </Reorder.Item>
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
