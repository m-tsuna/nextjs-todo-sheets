// ToDo の 1 件を更新（PATCH）・削除（DELETE）する API です。
// URL に含まれる [id] の部分が、ToDo の ID（8文字）になります。
import { NextResponse } from 'next/server';
import { CONTENT_MAX, ID_LENGTH, TITLE_MAX } from '@/lib/config';
import {
  TodoStoreError,
  deleteTodo,
  isValidDueDate,
  normalizeInput,
  updateTodo,
} from '@/lib/todoStore';
import { parseRepeatInput, type RepeatKind } from '@/lib/repeat';
import type { PatchResponse } from '@/lib/types';

export const dynamic = 'force-dynamic';

// PATCH /api/todos/[id] … タイトル・内容・期日・完了のどれかを更新します。
export async function PATCH(req: Request, { params }: { params: { id: string } }) {
  try {
    const body = await req.json().catch(() => ({}));
    const b = body as {
      title?: unknown;
      content?: unknown;
      dueDate?: unknown;
      done?: unknown;
      order?: unknown;
      repeat?: unknown;
    };
    const patch: { title?: string; content?: string; dueDate?: string; done?: boolean; order?: number; repeat?: RepeatKind | '' } = {};

    if (b.title !== undefined) patch.title = normalizeInput(b.title, { max: TITLE_MAX, required: true });
    if (b.content !== undefined) patch.content = normalizeInput(b.content, { max: CONTENT_MAX, required: false });
    if (b.dueDate !== undefined) {
      if (!isValidDueDate(b.dueDate)) {
        return NextResponse.json({ message: '期日の形式が正しくありません' }, { status: 400 });
      }
      patch.dueDate = b.dueDate as string;
    }
    if (b.done !== undefined) {
      if (typeof b.done !== 'boolean') {
        return NextResponse.json({ message: '完了の指定が正しくありません' }, { status: 400 });
      }
      patch.done = b.done;
    }
    if (b.order !== undefined) {
      // 並び順（未完了に戻したとき、自分の順の一番上に入れるため）
      if (typeof b.order !== 'number' || !Number.isFinite(b.order)) {
        return NextResponse.json({ message: '並び順の指定が正しくありません' }, { status: 400 });
      }
      patch.order = b.order;
    }
    if (b.repeat !== undefined) {
      const repeat = parseRepeatInput(b.repeat);
      if (repeat === null || repeat === undefined) {
        return NextResponse.json({ message: '繰り返しの指定が正しくありません' }, { status: 400 });
      }
      patch.repeat = repeat;
    }

    const id = String(params.id ?? '');
    if (id.length !== ID_LENGTH) {
      return NextResponse.json({ message: 'そのやることは見つかりません（別の端末で削除された可能性があります）' }, { status: 404 });
    }
    const result = await updateTodo(id, patch);
    if (!result) return NextResponse.json({ message: 'そのやることは見つかりません（別の端末で削除された可能性があります）' }, { status: 404 });
    // 更新した1件に、繰り返しで作った次の回・消した次の回の知らせを足して返します。
    const body2: PatchResponse = { ...result.todo, createdNext: result.createdNext, removedNextId: result.removedNextId };
    return NextResponse.json(body2, { status: 200 });
  } catch (e) {
    return errorResponse(e);
  }
}

// DELETE /api/todos/[id] … ToDo を 1 件削除します。
export async function DELETE(_req: Request, { params }: { params: { id: string } }) {
  try {
    const id = String(params.id ?? '');
    if (id.length !== ID_LENGTH) {
      return NextResponse.json({ message: 'そのやることは見つかりません（別の端末で削除された可能性があります）' }, { status: 404 });
    }
    const ok = await deleteTodo(id);
    if (!ok) return NextResponse.json({ message: 'そのやることは見つかりません（別の端末で削除された可能性があります）' }, { status: 404 });
    return NextResponse.json({ ok: true }, { status: 200 });
  } catch (e) {
    return errorResponse(e);
  }
}

// エラーを「利用者向けのメッセージ」に訳して返します。
function errorResponse(e: unknown) {
  if (e instanceof TodoStoreError) {
    if (e.kind === 'missing-env') {
      return NextResponse.json(
        { message: '設定が足りません（環境変数）→ Vercel の環境変数に入れてください' },
        { status: 500 }
      );
    }
    if (e.kind === 'sheet-unavailable') {
      return NextResponse.json(
        { message: 'スプレッドシートを開けません → サービスアカウントのメールを「編集者」で共有しているか確かめてください' },
        { status: 500 }
      );
    }
    return NextResponse.json({ message: e.message }, { status: 400 });
  }
  return NextResponse.json({ message: '保存できませんでした（通信エラー）' }, { status: 500 });
}
