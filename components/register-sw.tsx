'use client';

import { useEffect } from 'react';

// Service Worker（public/sw.js）を登録する部品です。画面には何も出しません。
// 開発中（npm run dev）は、古い画面が残って紛らわしいので登録しません。
export default function RegisterSW() {
  useEffect(() => {
    if (process.env.NODE_ENV !== 'production') return;
    if (!('serviceWorker' in navigator)) return;
    const register = async () => {
      try {
        await navigator.serviceWorker.register('/sw.js');
        const reg = await navigator.serviceWorker.ready;
        // いま読み込んでいる部品の URL を Service Worker に渡し、保存してもらいます。
        const urls = new Set<string>([location.pathname]);
        document.querySelectorAll('script[src]').forEach((s) => urls.add((s as HTMLScriptElement).src));
        document.querySelectorAll('link[rel="stylesheet"], link[rel="preload"][as="font"]').forEach((l) =>
          urls.add((l as HTMLLinkElement).href)
        );
        performance.getEntriesByType('resource').forEach((e) => {
          if (e.name.includes('/_next/static/')) urls.add(e.name);
        });
        reg.active?.postMessage({ type: 'cache-urls', urls: Array.from(urls) });
      } catch {
        // 登録できなくても、ふだんの使い方には影響しません。
      }
    };
    void register();
  }, []);
  return null;
}
