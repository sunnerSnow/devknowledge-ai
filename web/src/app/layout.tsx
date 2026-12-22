import type { Metadata } from "next";
import "./globals.css";

export const metadata: Metadata = {
  title: { default: "DevKnowledge AI", template: "%s｜DevKnowledge AI" },
  description: "從技術名詞建立知識地圖，從真實職缺補足工程師技能。",
};

/*
 * 字體用瀏覽器端載入的 Google Fonts，而不是 next/font：
 * next/font 會在 build 時下載字體檔，開發機連不到 fonts.gstatic.com 時 build 會失敗。
 *
 * 樣式表由一小段 script 插入，不擋第一次繪製：先用系統字體顯示內容，字體到了再換（display=swap）。
 * 字重用可變範圍 400..500，樣式表約是分開列三個字重的三分之一；全站沒有用到 700。
 */
const FONT_CSS = "https://fonts.googleapis.com/css2?family=Noto+Sans+TC:wght@400..500&family=Cormorant+Garamond:wght@400..500&display=swap";
const LOAD_FONTS = `(function(){var l=document.createElement("link");l.rel="stylesheet";l.href=${JSON.stringify(FONT_CSS)};document.head.appendChild(l)})()`;

export default function RootLayout({ children }: LayoutProps<"/">) {
  return (
    <html lang="zh-Hant" className="h-full antialiased">
      <head>
        <link rel="preconnect" href="https://fonts.googleapis.com" />
        <link rel="preconnect" href="https://fonts.gstatic.com" crossOrigin="anonymous" />
        <script dangerouslySetInnerHTML={{ __html: LOAD_FONTS }} />
        <noscript>
          <link href={FONT_CSS} rel="stylesheet" />
        </noscript>
      </head>
      <body className="flex min-h-full flex-col">{children}</body>
    </html>
  );
}
