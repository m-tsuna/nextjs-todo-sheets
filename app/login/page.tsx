'use client';

import { useEffect, useState } from 'react';
import { useRouter } from 'next/navigation';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { LIST_CACHE_KEY } from '@/lib/config';

// 合言葉を入れてログインする画面です。
// 合言葉が合えば、ToDo の一覧（/）へ進めます。
export default function LoginPage() {
  const router = useRouter();
  const [password, setPassword] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [submitting, setSubmitting] = useState(false);

  // ログイン画面に来たら、圏外用にスマホへ置いた一覧を消します（ログインしていない人に見せないため）。
  useEffect(() => {
    try {
      localStorage.removeItem(LIST_CACHE_KEY);
    } catch {
      // 消せない設定のブラウザでも、ログインはできます。
    }
  }, []);

  const submit = async () => {
    if (!password || submitting) return;
    setSubmitting(true);
    setError(null);
    try {
      const res = await fetch('/api/login', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ password }),
      });
      if (res.status === 401) {
        setError('合言葉が違います');
        return;
      }
      if (!res.ok) {
        const data = await res.json().catch(() => ({}));
        setError(
          typeof data.message === 'string'
            ? data.message
            : 'ログインできませんでした（通信エラー）→ 電波の良い所でもう一度お試しください'
        );
        return;
      }
      // ログインできたら一覧へ進みます（全量を読み直します）。
      router.replace('/');
      router.refresh();
    } catch {
      setError('ログインできませんでした（通信エラー）→ 電波の良い所でもう一度お試しください');
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <main className="mx-auto flex min-h-dvh max-w-md flex-col justify-center bg-slate-50 px-4">
      <div className="rounded-2xl border border-slate-200 bg-white p-6">
        <h1 className="text-xl font-bold text-slate-900">ログイン</h1>
        <p className="mt-1 text-sm text-slate-500">合言葉を入れてください。</p>

        {error && (
          <div
            role="alert"
            className="mt-4 rounded-lg border border-red-300 bg-red-50 px-3 py-2 text-sm text-red-700"
          >
            {error}
          </div>
        )}

        <div className="mt-4 space-y-1.5">
          <Label htmlFor="password">合言葉</Label>
          <Input
            id="password"
            type="password"
            value={password}
            onChange={(e) => setPassword(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === 'Enter') void submit();
            }}
            placeholder="合言葉"
          />
        </div>

        <Button
          type="button"
          disabled={!password || submitting}
          onClick={() => void submit()}
          className="mt-5 h-12 w-full rounded-xl bg-blue-600 text-base font-bold text-white hover:bg-blue-700"
        >
          {submitting ? '確認中…' : 'ログインする'}
        </Button>
      </div>
    </main>
  );
}
