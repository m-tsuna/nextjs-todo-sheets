import './globals.css';
import type { Metadata } from 'next';
import { Inter } from 'next/font/google';
import RegisterSW from '@/components/register-sw';

const inter = Inter({ subsets: ['latin'] });

export const metadata: Metadata = {
  title: 'ToDo リスト',
  description: 'スマートフォン向けのシンプルな ToDo リスト',
  // ホーム画面に追加したときの設定（名前・アイコン・色）
  manifest: '/manifest.webmanifest',
  themeColor: '#2563eb',
  icons: {
    icon: '/icons/icon-192.png',
    apple: '/icons/icon-180.png', // iPhone のホーム画面のアイコン
  },
  // iPhone でホーム画面から開いたとき、アドレスバーなしの全画面にする
  appleWebApp: { capable: true, title: 'ToDo', statusBarStyle: 'default' },
};

export default function RootLayout({
  children,
}: {
  children: React.ReactNode;
}) {
  return (
    <html lang="ja">
      <body className={`${inter.className} bg-slate-50`}>
        {children}
        <RegisterSW />
      </body>
    </html>
  );
}
