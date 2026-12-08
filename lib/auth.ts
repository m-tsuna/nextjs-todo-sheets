// ログインに使う「合言葉」と「Cookie の署名の鍵」を、ここ 1 か所で決めます。
// ログイン API（app/api/login）と関所（middleware.ts）の両方がこの関数を使うので、
// 「署名した鍵」と「確かめる鍵」が食い違うことがありません。
//
// - 本番（NODE_ENV=production）：環境変数 APP_PASSWORD と SESSION_SECRET が必須。
//   足りなければ missing に変数名を入れて返し、ログインさせません
//   （決まった合言葉・鍵で誰でも入れてしまうのを防ぐため）。
// - 本番以外（Bolt.new のプレビューや手元）：環境変数が無ければ、
//   お試し用の合言葉「test」と、お試し用の決まった鍵を使います。
//
// ※ middleware は Edge という軽い環境で動くため、このファイルでは Node の crypto を使いません。

import { ENV_PASSWORD, ENV_SESSION_SECRET } from './config';

const TRIAL_PASSWORD = 'test';
const TRIAL_SECRET = 'trial-session-secret';

export type AuthConfig =
  | { ok: true; password: string; secret: string }
  | { ok: false; missing: string };

export function getAuthConfig(): AuthConfig {
  const password = process.env[ENV_PASSWORD];
  const secret = process.env[ENV_SESSION_SECRET];
  if (process.env.NODE_ENV === 'production') {
    if (!password) return { ok: false, missing: ENV_PASSWORD };
    if (!secret) return { ok: false, missing: ENV_SESSION_SECRET };
    return { ok: true, password, secret };
  }
  return { ok: true, password: password || TRIAL_PASSWORD, secret: secret || TRIAL_SECRET };
}

// 設定が足りないときに画面に出す文。
export function missingMessage(name: string): string {
  return `設定が足りません（${name}）→ Vercel の環境変数に${name}を入れてください`;
}
