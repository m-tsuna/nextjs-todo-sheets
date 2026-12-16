// 一覧の取得（GET）と新規登録（POST）を受け持つ API です。
import { NextResponse } from 'next/server';
import {
  CONTENT_MAX,
  ENV_SERVICE_ACCOUNT,
  ENV_SPREADSHEET_ID,
  ID_LENGTH,
  TITLE_MAX,
} from '@/lib/config';
import {
  TodoStoreError,
  addTodo,
  getStoreMode,
  isValidDueDate,
  listTodos,
  normalizeInput,
} from '@/lib/todoStore';
import { parseRepeatInput } from '@/lib/repeat';

export const dynamic = 'force-dynamic';

// GET /api/todos … ToDo の一覧を返します。
export async function GET() {
  const mode = getStoreMode();
  try {
    if (mode === 'error') {
      // 本番ビルドなのに設定が足りないとき。
      const missing = !process.env[ENV_SERVICE_ACCOUNT] ? ENV_SERVICE_ACCOUNT : ENV_SPREADSHEET_ID;
      return NextResponse.json(
        { mode: 'error', todos: [], message: `設定が足りません（${missing}）→ Vercel の環境変数に入れてください` },
        { status: 200 }
      );
    }
    const todos = await listTodos();
    return NextResponse.json({ mode, todos }, { status: 200 });
  } catch (e) {
    return errorResponse(e);
  }
}

// POST /api/todos … 新しい ToDo を 1 件追加します。
export async function POST(req: Request) {
  const mode = getStoreMode();
  try {
    if (mode === 'error') {
      const missing = !process.env[ENV_SERVICE_ACCOUNT] ? ENV_SERVICE_ACCOUNT : ENV_SPREADSHEET_ID;
      return NextResponse.json(
        { message: `設定が足りません（${missing}）→ Vercel の環境変数に入れてください` },
        { status: 500 }
      );
    }
    const body = await req.json().catch(() => ({}));
    const title = normalizeInput((body as { title?: unknown }).title, { max: TITLE_MAX, required: true });
    const content = normalizeInput((body as { content?: unknown }).content, { max: CONTENT_MAX, required: false });
    const dueDateRaw = (body as { dueDate?: unknown }).dueDate;
    if (!isValidDueDate(dueDateRaw)) {
      return NextResponse.json({ message: '期日の形式が正しくありません' }, { status: 400 });
    }
    // 繰り返し（毎日・毎週・毎月・毎年）。期日が無いと繰り返せません。
    const repeat = parseRepeatInput((body as { repeat?: unknown }).repeat);
    if (repeat === null) {
      return NextResponse.json({ message: '繰り返しの指定が正しくありません' }, { status: 400 });
    }
    if (repeat && !dueDateRaw) {
      return NextResponse.json({ message: '繰り返すには期日を入れてください' }, { status: 400 });
    }
    // 「元に戻す」で作り直すときは、元と同じ ID と作成日時を受け取ります。
    const idRaw = (body as { id?: unknown }).id;
    const createdAtRaw = (body as { createdAt?: unknown }).createdAt;
    const idPattern = new RegExp(`^[A-Za-z0-9]{${ID_LENGTH}}$`);
    const id =
      typeof idRaw === 'string' && idPattern.test(idRaw) ? idRaw : undefined;
    const createdAt =
      typeof createdAtRaw === 'string' && /^\d{4}-\d{2}-\d{2} \d{2}:\d{2}:\d{2}$/.test(createdAtRaw)
        ? createdAtRaw
        : undefined;
    // 並び順（元に戻すとき）。数字でなければ使わず、新しい順番にします。
    const orderRaw = (body as { order?: unknown }).order;
    const order =
      id && (orderRaw === null || (typeof orderRaw === 'number' && Number.isFinite(orderRaw)))
        ? (orderRaw as number | null)
        : undefined;
    // 毎月・毎年の「もとの日」（元に戻すとき）。1〜31 の整数でなければ使わず、期日の日にします。
    const repeatDayRaw = (body as { repeatDay?: unknown }).repeatDay;
    const repeatDay =
      id && typeof repeatDayRaw === 'number' && Number.isInteger(repeatDayRaw) && repeatDayRaw >= 1 && repeatDayRaw <= 31
        ? repeatDayRaw
        : undefined;
    // 完了の状態と次の回の ID（元に戻すとき。完了していた繰り返しを、次の回とつながったまま戻すため）
    const doneRaw = (body as { done?: unknown }).done;
    const done = id && typeof doneRaw === 'boolean' ? doneRaw : undefined;
    const nextIdRaw = (body as { nextId?: unknown }).nextId;
    const nextId = id && typeof nextIdRaw === 'string' && idPattern.test(nextIdRaw) ? nextIdRaw : undefined;
    // 更新日時（元に戻すとき。次の回の「まだ手を付けていない」印＝作成日時と同じ、を保つため）
    const updatedAtRaw = (body as { updatedAt?: unknown }).updatedAt;
    const updatedAt =
      id && typeof updatedAtRaw === 'string' && /^\d{4}-\d{2}-\d{2} \d{2}:\d{2}:\d{2}$/.test(updatedAtRaw) ? updatedAtRaw : undefined;
    const todo = await addTodo({
      title,
      content,
      dueDate: dueDateRaw as string,
      id,
      createdAt,
      order,
      repeat: repeat ?? '',
      repeatDay,
      done,
      nextId,
      updatedAt,
    });
    return NextResponse.json(todo, { status: 201 });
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
