// 合言葉でのログインを受け持つ API です。
// POST /api/login  … 合言葉が合っていれば、署名つきの Cookie を 30 日間置きます。
// DELETE /api/login … ログアウト用。Cookie を消します。
//
// 仕組み:
// - 入力された合言葉を、環境変数 APP_PASSWORD と「timingSafeEqual」で比べます。
//   これは「少しずつ比べて時間差で答えを推測されにくくする」安全な比べ方です。
// - 合っていたら、「SESSION_SECRET」という鍵で署名した値を Cookie に置きます。
//   署名があるので、後から勝手に書き換えた Cookie は不正と分かります。

import { NextResponse } from 'next/server';
import { createHmac, randomUUID, timingSafeEqual } from 'crypto';
import { ENV_PASSWORD, ENV_SESSION_SECRET, SESSION_COOKIE, SESSION_DAYS } from '@/lib/config';

export const dynamic = 'force-dynamic';

// お試しモード（APP_PASSWORD が未設定）のときに使う合言葉。
const TRIAL_PASSWORD = 'test';

// 比べる前に、長さをそろえて型をはっきりさせます。
function safeEqual(a: string, b: string): boolean {
  const ab = Buffer.from(a, 'utf8');
  const bb = Buffer.from(b, 'utf8');
  if (ab.length !== bb.length) {
    // 長さが違っても timingSafeEqual は使えないので、手前で return（長さ情報は漏らさないよう一定時間は確保できませんが、ここでは単純に判定します）
    return false;
  }
  return timingSafeEqual(ab, bb);
}

// 「値.署名」の形で Cookie の中身を作ります。
function sign(value: string, secret: string): string {
  return `${value}.${createHmac('sha256', secret).update(value).digest('hex')}`;
}

// 署名が正しいか確かめます（middleware の確かめ方と同じ方式です）。
function verify(signed: string | undefined, secret: string): boolean {
  if (!signed) return false;
  const idx = signed.lastIndexOf('.');
  if (idx === -1) return false;
  const value = signed.slice(0, idx);
  const sig = signed.slice(idx + 1);
  const expected = createHmac('sha256', secret).update(value).digest('hex');
  try {
    return timingSafeEqual(Buffer.from(sig, 'hex'), Buffer.from(expected, 'hex'));
  } catch {
    return false;
  }
}

// middleware でも同じ確かめ方を使えるようにしています。
function isValidSession(cookieValue: string | undefined, secret: string): boolean {
  return verify(cookieValue, secret);
}

export async function POST(req: Request) {
  let password = '';
  try {
    const body = (await req.json()) as { password?: unknown };
    if (typeof body.password === 'string') password = body.password;
  } catch {
    // 読めないときは空のまま、下の「合言葉が違います」へ流れます
  }

  // 環境変数が無い（お試しモード）なら合言葉は「test」。
  const expected = process.env[ENV_PASSWORD] || TRIAL_PASSWORD;

  if (!password || !safeEqual(password, expected)) {
    return NextResponse.json({ message: '合言葉が違います' }, { status: 401 });
  }

  // 署名に使う鍵。なければその場で作ります（お試しモード向け）。
  const secret = process.env[ENV_SESSION_SECRET] || randomUUID();

  const res = NextResponse.json({ ok: true }, { status: 200 });
  res.cookies.set(SESSION_COOKIE, sign('todo-session', secret), {
    httpOnly: true, // JavaScript からは見えない
    secure: true, // https だけで送られる
    sameSite: 'lax', // 他のサイトからの横入りを防ぐ
    maxAge: SESSION_DAYS * 24 * 60 * 60, // 30 日間
    path: '/',
  });
  return res;
}

export async function DELETE() {
  const res = NextResponse.json({ ok: true }, { status: 200 });
  res.cookies.set(SESSION_COOKIE, '', { httpOnly: true, secure: true, sameSite: 'lax', maxAge: 0, path: '/' });
  return res;
}
