import type { Metadata } from "next";
import Link from "next/link";
import { Brand } from "@/components/brand";
import { CtaButton } from "@/components/ui/cta-button";

export const metadata: Metadata = { title: "找不到這個頁面" };

/**
 * 對不到任何路由的網址（(app)/not-found.tsx 只處理登入後頁面自己呼叫的 notFound()）。
 * 這裡不查登入狀態：連結都指向 /，未登入時 proxy 會導到登入頁。
 */
export default function NotFound() {
  return (
    <div className="flex min-h-full flex-1 flex-col">
      <header className="mx-auto w-full max-w-6xl px-6 py-8 sm:px-10">
        <Link href="/" className="tap inline-flex outline-none focus-visible:focus-ring" aria-label="回到總覽">
          <Brand />
        </Link>
      </header>
      <main className="mx-auto flex w-full max-w-6xl flex-1 flex-col justify-center px-6 py-10 sm:px-10">
        <p className="font-display text-8xl leading-none text-primary sm:text-9xl">404</p>
        <h1 className="mt-8 text-2xl leading-relaxed font-medium tracking-[0.16em] sm:text-3xl">這個位置不在地圖上。</h1>
        <p className="mt-4 max-w-xl text-[15px] leading-8 tracking-[0.1em]">網址可能打錯了，或頁面已經移除。可以回到總覽，搜尋想弄懂的技術名詞。</p>
        <div className="mt-10">
          <CtaButton href="/" size="lg">
            回到總覽
          </CtaButton>
        </div>
      </main>
      <footer className="mx-auto w-full max-w-6xl px-6 py-8 font-display text-xs tracking-[0.16em] text-muted-foreground sm:px-10">© DevKnowledge AI</footer>
    </div>
  );
}
