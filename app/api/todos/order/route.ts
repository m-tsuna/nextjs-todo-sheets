// 並び順をまとめて保存する API です（ドラッグで並べ替えたあとに呼ばれます）。
// PUT /api/todos/order  { ids: ["12345678", "23456789", ...] }  … この順に 1, 2, 3… を保存
// ログインと送り元（Origin）の確認は middleware.ts で、ほかの API と同じように行います。
import { NextResponse } from 'next/server';
import { ID_LENGTH, REORDER_MAX } from '@/lib/config';
import { TodoStoreError, reorderTodos } from '@/lib/todoStore';

export const dynamic = 'force-dynamic';

export async function PUT(req: Request) {
  const body = await req.json().catch(() => ({}));
  const ids = (body as { ids?: unknown }).ids;
  const idPattern = new RegExp(`^[A-Za-z0-9]{${ID_LENGTH}}$`);
  // 入力の決まり：ID の配列・上限件数まで・同じ ID が2回出ない
  if (
    !Array.isArray(ids) ||
    ids.length === 0 ||
    ids.length > REORDER_MAX ||
    !ids.every((x) => typeof x === 'string' && idPattern.test(x)) ||
    new Set(ids).size !== ids.length
  ) {
    return NextResponse.json({ message: '並び順の形式が正しくありません' }, { status: 400 });
  }
  try {
    await reorderTodos(ids as string[]);
    return NextResponse.json({ ok: true }, { status: 200 });
  } catch (e) {
    if (e instanceof TodoStoreError) {
      if (e.kind === 'missing-env') {
        return NextResponse.json({ message: '設定が足りません（環境変数）→ Vercel の環境変数に入れてください' }, { status: 500 });
      }
      if (e.kind === 'sheet-unavailable') {
        return NextResponse.json(
          { message: 'スプレッドシートを開けません → サービスアカウントのメールを「編集者」で共有しているか確かめてください' },
          { status: 500 }
        );
      }
      return NextResponse.json({ message: e.message }, { status: 400 });
    }
    return NextResponse.json({ message: '並び順を保存できませんでした（通信エラー）' }, { status: 500 });
  }
}
