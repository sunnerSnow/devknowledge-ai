# DevKnowledge AI web

從技術名詞建立知識地圖，從真實職缺補足工程師技能。產品規格在上一層的 `DevKnowledge_AI_MVP_Spec.md`；設計與實作決策記在本檔「架構」與「視覺」兩節，品牌規範在 `../docs/brand-guidelines.md`。

目前完成 **Phase 0（專案初始化）＋ Phase 1（知識庫核心）＋ Phase 2（職缺分析）＋ Phase 3（學習計畫）＋ Phase 4（面試練習）＋ Phase 5（穩定化）**：登入、知識搜尋、AI 產生結構化知識頁（快速理解卡：一句話結論、比喻、關鍵數字、面試 30 秒口語版、實務做法；定義、原理、架構圖、程式碼、比較、誤解、面試重點、實作任務；讀完後的小測驗，AI 逐題批改並糾正誤解）、前置／相關／延伸知識的關聯、個人學習狀態、Dashboard；貼上職缺 → AI 拆解成標準化技能需求（必要／加分、建議等級、重要性、理由）→ 逐項自評 → 可解釋的差距與優先順序；技能地圖（My Skills）；依差距與每週時數產生週學習計畫，任務開始／完成／略過並回寫知識進度；Day 制學習路線（填剩餘天數與每天分鐘數 → 可略過的程度診斷 → AI 把技能拆成一課一個主題排進每一天 → 每課是一頁知識頁，小測驗全對才解鎖下一課）；依職缺技能一次一題的面試練習（概念／情境／架構／程式題），AI 依四個維度評估並給參考回答與相關知識，使用者確認程度後才寫進技能等級，低分與標記的題目進複習清單；忘記密碼與 Email 驗證（要有寄信服務）、Playwright e2e、範例知識頁種子腳本。

技術：Next.js 16.4（App Router）＋ TypeScript ＋ Tailwind 4 ＋ shadcn/ui ＋ React Hook Form ＋ zod ＋ Drizzle ORM ＋ PostgreSQL（正式用 Neon，本機與測試用 PGlite）＋ Better Auth ＋ Vitest ＋ Playwright。AI：Google Gemini（免費方案）或 mock。寄信：Resend（選用）。

## 快速開始（本機示範模式，不需要資料庫或 API 金鑰）

```bash
npm install
npm run dev          # http://localhost:3000
```

`.env.local` 沒有設定 `DATABASE_URL` 時就是**本機示範模式**：

- 資料存在 `web/.data/pglite`（已在 .gitignore），啟動時自動跑 migration。
- 登入頁可以一鍵以「示範使用者 A／B」登入（啟動時自動建好的帳號），兩位的進度互相看不到；也可以用 Email 註冊。
- AI 預設是 **mock provider**：RAG、LLM、AWS、Docker 四個主題回固定範例，其他主題回一份標明「示範內容」的範本。畫面與資料庫都會標示 provider=mock，不會假裝是真的 AI。
- 想清空就停掉 dev server，刪掉 `web/.data/`。

## 接上 Gemini（免費方案）

1. 到 https://aistudio.google.com 建立 API key。
2. `.env.local`：
   ```
   AI_PROVIDER=gemini
   GEMINI_API_KEY=你的金鑰
   # GEMINI_MODEL=gemini-3.6-flash            （預設；實測約 12 秒生成一頁）
   # GEMINI_FALLBACK_MODEL=gemini-3.5-flash-lite（主要模型 503 過載時改用；空字串表示不換）
   # GEMINI_THINKING=low                      （minimal／low／medium／high）
   ```
3. 重新啟動。金鑰只在伺服器端使用，不會進 client bundle。
4. 注意：免費方案送出的內容會被 Google 用來改善產品，不要在技術名詞或職缺內容放個人聯絡資料。

每位使用者每小時最多呼叫 AI `AI_HOURLY_LIMIT`（預設 20）次，全站每 24 小時最多 `AI_DAILY_LIMIT`（預設 200，0 表示不限）次，都含失敗的呼叫。已生成的知識頁存在資料庫，再次搜尋不會重新呼叫 AI；只有按「重新生成」才會。免費方案常遇到 503「model high demand」：provider 會退避重試一次，再不行就換備用模型；整個生成（含格式錯誤重試）總預算 110 秒。

想確認金鑰與模型真的能用：`GEMINI_LIVE=1 npx vitest run tests/gemini-live.test.ts`（會用額度；平常 `npm test` 會略過這支）。

## 接上 Neon（正式環境）

1. 在 https://console.neon.tech 建立專案（免費方案）。目前的專案在 `ap-southeast-1`（新加坡），所以 `vercel.json` 把函式固定在 `sin1`；換區域時要一起改。
2. 從 Neon 的 **Connect** 取兩個連線字串，寫進 `.env.local`（格式見 `.env.example`）：
   - `DATABASE_URL`：**pooled**（主機名稱含 `-pooler`），給應用程式用。
   - `DATABASE_URL_UNPOOLED`：**direct**（不含 `-pooler`），只給 migration 用。
   - `BETTER_AUTH_SECRET`：至少 32 個隨機字元（`openssl rand -base64 32`）。
   - 部署時另外設 `BETTER_AUTH_URL=https://<網址>`。
3. 跑 migration（每份都可重複執行；會列出 `authenticated` 的表權限供確認）：
   ```bash
   npm run db:migrate
   ```
   也可以到 Neon 的 SQL Editor 依檔名順序貼 `db/migrations/` 裡的檔案。
4. `npm run dev` 後用 Email 註冊即可；本機示範使用者的按鈕只在沒有 `DATABASE_URL` 時出現。

正式環境（`NODE_ENV=production`）沒設 `DATABASE_URL` 會直接報錯，不會默默改用本機資料庫。注意 Neon 控制台「Connect」匯出的名稱是 `DATABASE_URL`（direct）與 `DATABASE_URL_POOLED`（pooled），跟這個專案的用法相反，貼進 `.env.local` 時請對調。

Neon 免費方案的 compute 閒置 5 分鐘會休眠，之後第一個請求多約半秒到一秒；pooled 連線是 PgBouncer transaction mode，程式已關閉 prepared statements，`withUser` 的 `set local role` 與 `set_config(..., true)` 都在交易內，相容。

### 登入（Better Auth）

- Email＋密碼，使用者、session、帳號表在 Postgres 的 `auth` schema（`db/migrations/20261104000000_auth.sql`），id 是 uuid，`dk.profiles.id` 直接引用。
- session 存資料庫，cookie 只放 token（httpOnly、SameSite=Lax、正式環境 Secure）。
- 忘記密碼（`/forgot-password` → 信裡的 `/reset-password?token=…`）與 Email 驗證（註冊時寄信，`/verify-email?token=…`）要有寄信服務，申請方式見下一節「接上 Resend」。開發模式沒設時是 `log`，整封信印在伺服器日誌；正式環境沒設時是 `none`，登入頁會說明這兩個功能未開放。
- 連結的網址由 `BETTER_AUTH_URL`（或 Vercel 的正式網域）決定，不看請求的 Host 標頭；token 要在頁面上按按鈕才送出，信箱的連結預覽不會把它用掉。重設密碼連結 30 分鐘有效、只能用一次，成功後所有舊 session 失效。
- 預設**不強制驗證 Email**；設 `AUTH_REQUIRE_EMAIL_VERIFICATION=1` 後，註冊會先導到「請收信」提示，未驗證的帳號登入會被擋並重寄驗證信（本機示範模式不強制）。設定頁可重寄驗證信。寄信的動作都有限流（每個 IP／每個 Email／每位使用者）。
- Vercel 預覽部署沒設 `BETTER_AUTH_URL` 時，連結用該次預覽的網址（`VERCEL_URL`）；正式部署用正式網域。
- 每個頁面、API 與 Server Action 都自己檢查 session；`src/proxy.ts` 只看有沒有 cookie 做樂觀導向。

## 接上 Resend（寄信，選用）

忘記密碼與 Email 驗證要寄信才能用；正式環境沒設寄信服務時這兩個功能自動關閉，其他功能不受影響（開發模式沒設時信會印在伺服器日誌）。寄信走 Resend 的 HTTP API（沒有 SMTP 設定）。免費方案目前是每月 3,000 封、每天 100 封、最多 3 個網域，額度用完直接停寄、不會扣款；數字以 Resend 定價頁為準。

1. 到 https://resend.com 用 Email 或 GitHub 註冊帳號（免費方案不用綁信用卡）。
2. 到 **API Keys**（https://resend.com/api-keys）→ **Create API Key**：名稱隨意（例如 `devknowledge-vercel`），權限選 **Sending access** 就夠（不要 Full access），網域可先不限。**金鑰只會顯示這一次**，建立後看不到也改不了，請馬上複製；弄丟就刪掉重建。
3. 設定環境變數（本機放 `.env.local`，正式站放 Vercel 專案的 Environment Variables，值不要加引號）：
   ```
   MAIL_PROVIDER=resend
   RESEND_API_KEY=re_…
   # MAIL_FROM=DevKnowledge AI <onboarding@resend.dev>   （預設；驗證網域後再改）
   # AUTH_REQUIRE_EMAIL_VERIFICATION=1                   （要強制驗證 Email 才開）
   ```
   Vercel 改了環境變數要重新部署才生效。設了 `MAIL_PROVIDER=resend` 卻沒給金鑰時，寄信功能會關閉並在伺服器日誌留一條錯誤，登入頁會說明這兩個功能未開放、`/forgot-password` 會顯示「還沒有設定寄信服務」。
4. 測試：到 `/forgot-password` 輸入**你 Resend 帳號本人的信箱**，應該幾秒內收到信；Resend 控制台的 **Emails** 頁會列出每封信的狀態與退信原因。

**沒驗證自己網域前的限制**：寄件者只能是 `onboarding@resend.dev`，而且**只能寄給 Resend 帳號本人的 Email**，寄給別人會回 403。這個專案是單人使用、註冊信箱和 Resend 帳號相同就剛好夠用。要讓其他使用者也收得到信，要在 **Domains**（https://resend.com/domains）加自己的網域、照頁面指示到 DNS 加上 DKIM 與 SPF 紀錄並等它驗證通過，再把 `MAIL_FROM` 改成該網域的地址（例如 `DevKnowledge AI <no-reply@你的網域>`）。

金鑰只在伺服器端使用，不要 commit 進 repo（`.env.local` 已在 `.gitignore`）；`.env.example` 有對應的註解範本。

## 指令

| 指令 | 用途 |
|---|---|
| `npm run dev` | 開發伺服器 |
| `npm test` | Vitest：單元測試＋在記憶體內 PGlite 上跑的整合測試（含 RLS、併發佔位、AI 重試） |
| `npm run test:e2e` | Playwright：自動啟動本機示範模式（記憶體 PGlite、mock AI、無寄信）的開發伺服器，走過登入、知識頁生成、職缺分析→計畫→任務、面試練習、使用者隔離與跨站請求；預設用本機 Chrome，沒有就 `npx playwright install chromium` 後設 `PW_CHANNEL=chromium`。跑之前先停掉 `npm run dev`（兩者共用 `.next` 目錄，同時跑會互相覆蓋） |
| `npm run screenshots` | 沿用 e2e 的伺服器設定拍 README 的畫面，輸出到 `../docs/screenshots/`（設定在 `playwright.screenshots.config.ts`，腳本在 `scripts/screenshots/`） |
| `npm run db:seed -- <Email>` | 以該使用者身分把四份範例知識頁（RAG、LLM、AWS、Docker）寫進資料庫；內容是 mock provider 內建的固定範例，不是 AI 產生、不會更新，適合當展示資料，不呼叫 AI（會在該使用者名下記 4 次使用量）；可重複執行。本機 PGlite 模式要先停掉 `next dev`，兩個程序同時開同一個資料目錄會壞檔 |
| `npm run typecheck` | 產生路由型別並執行 `tsc --noEmit` |
| `npm run lint` | ESLint |
| `npm run build` | 正式建置 |
| `npm run db:migrate` | 對 `DATABASE_URL_UNPOOLED`（或 `DATABASE_URL`）依序執行 `db/migrations/*.sql` |
| `npm run auth:reset-password -- <email>` | 忘記密碼時重設（新密碼放環境變數 `NEW_PASSWORD`）；密碼只存雜湊，查不回明文 |

## 架構

```
db/migrations/            SQL migration（schema、約束、RLS、權限的唯一來源）；本機 PGlite 啟動時自動執行
scripts/migrate.ts        npm run db:migrate
scripts/reset-password.ts npm run auth:reset-password
scripts/seed-knowledge.ts npm run db:seed（四份範例知識頁）
scripts/screenshots/    npm run screenshots（README 截圖，Playwright）
src/lib/ai/               AiProvider 介面、providers/{gemini,mock}、prompts（版本化）、schemas（zod）、fixtures
src/lib/knowledge/slug.ts 技術名詞 → slug（純函式）
src/lib/services/         knowledge（搜尋、取得、生成、進度）、knowledge-quiz（知識頁小測驗批改）、jobs（職缺分析、差距與優先順序）、skills（使用者技能）、skill-map（技能地圖的點與關聯）、plans（學習計畫與任務）、practice（面試練習：出題、評估、複習、確認程度）、profiles、usage、rate-limit
src/lib/skills/levels.ts  技能等級標籤與優先分數（純函式）
src/lib/skills/terrain.ts 技能地圖的排版與等高線（純函式）
src/lib/db/               Drizzle schema（dk 與 auth）、連線、withUser（RLS）、withService（共用資料）
src/lib/auth/             Better Auth 設定（含忘記密碼、Email 驗證的寄信）、session、本機示範使用者
src/lib/mail.ts           寄信抽象層：resend（HTTP API）／log／none
src/lib/config.ts         環境變數集中讀取（本機模式、AI 額度、網站網址、寄信設定）
src/lib/validation/       登入、註冊、重設密碼表單的 zod schema
src/lib/api/http.ts       Route Handler 包裝：登入、同源檢查、{ data, error } 回應格式
src/app/api/knowledge/    GET 搜尋、POST generate、GET [slug]、PATCH [slug]/progress
src/app/api/jobs/         POST analyze（建立＋分析）、GET 列表、GET／PATCH（可帶 reanalyze）／DELETE [id]
src/app/api/skills/       GET 列表、POST（以名稱 upsert）、PATCH／DELETE [id]
src/app/api/plans/        GET 列表、GET／PATCH（狀態）／DELETE [id]、PATCH [id]/tasks/[taskId]（任務狀態）；POST /api/jobs/[id]/learning-plan 產生
src/app/api/routes/       GET／PATCH（封存）／DELETE [id]、POST [id]/diagnosis（出題）、POST [id]/diagnosis/answers（批改）、POST [id]/lessons（排課）；POST /api/jobs/[id]/learning-routes 建立
src/app/api/practice/     GET／POST sessions（建立並出第一題）、GET／PATCH（結束）／DELETE [sessionId]、POST [sessionId]/questions（下一題）、POST [sessionId]/answer（評估）、PATCH attempts/[attemptId]（複習、確認程度）
src/app/login、forgot-password、reset-password、verify-email  未登入也能到的頁面（Server Action 在 src/app/actions.ts）
src/app/(app)/            登入後的頁面：Dashboard、Knowledge、Jobs、Routes、Plans、Practice、Skills、Settings
src/components/brand.tsx  品牌圖示 BrandMark／Brand（等高線＋定位點，currentColor）
src/components/layout/    登入後的外框與導覽（app-shell、nav-links）、登入相關頁的外框（auth-shell）
src/components/knowledge/ 知識卡片、文章、Mermaid、程式碼、進度控制、生成按鈕、小測驗；jobs／routes／plans／practice／skills 各自一個資料夾；quiz 是小測驗與診斷共用的作答表單與批改結果
src/proxy.ts              未登入導向 /login（只是樂觀檢查）
tests/                    Vitest
e2e/                      Playwright（playwright.config.ts 會自己啟動伺服器）
```

### 視覺

整頁淡青綠底、深灰細字、青藍色標題與底線連結；白色面板沒有邊框、圓角、陰影（`panel`）；按鈕直角（`Button`／`CtaButton`）；區塊標題是「英文襯線大字＋中文小字」（`PageHeader`／`SectionHeader`）；字距寬、留白大。字體 Noto Sans TC ＋ Cormorant Garamond（英文襯線）。token 與工具類別都在 `src/app/globals.css`。

品牌圖示是兩圈等高線加一個定位點（「知識地圖」），以 `currentColor` 上色：`BrandMark`／`Brand`（`src/components/brand.tsx`）；`src/app/icon.svg`、`favicon.ico`、`apple-icon.png` 是青藍方塊上的反白版，`opengraph-image.png` 是分享預覽圖。完整的色彩、字體、圖示用法與語氣規範在 `../docs/brand-guidelines.md`，向量檔在 `../docs/brand/`。

### 重要設計

- **資料表放在 `dk` 與 `auth` schema，不在 `public`；所有存取都經過伺服器服務層。** `authenticated` 角色對 `auth` schema 完全沒有權限。
- **共用資料 vs 個人資料。** 知識節點、內容、關聯是共用的：登入使用者都能讀，寫入只由伺服器（`withService`，表的擁有者）進行，`authenticated` 角色只有 SELECT。個人資料（profiles、進度、AI 使用量）走 `withUser`：交易內 `set local role authenticated` 並帶入使用者 ID，RLS `user_id = auth.uid()` 為第二道防線。
- **知識頁生成（Flow A）。** 先以 slug／名稱／別名找既有節點；沒有就先插入 `status='generating'` 佔位（`on conflict do nothing`），同一主題同時只有一個請求會呼叫 AI，其他人拿到 409 並輪詢。AI 呼叫在交易外進行；回來後用 zod 驗證，不合格附上錯誤重試一次，仍失敗回 502 並把節點標 `failed`（搜尋不顯示、可再試；stub 維持 stub）。成功就新增一個版本（不覆寫舊版）、更新節點、把前置知識與相關主題建成 `stub` 節點並寫關聯。佔位超過 5 分鐘視為逾時可被接手；儲存與釋放都核對自己的佔位 token，被接手的一方不會寫入。使用量檢查與佔位在同一交易（advisory lock），並發也不能超過每小時上限。
- **快速理解與小測驗（knowledge-v2）。** 知識頁的 prompt 要求先講結論、白話加比喻、有公式就代入數字；輸出多了 `quick_take`（一句話核心、比喻、關鍵數字、面試 30 秒口語版、實務做法）與 3～5 題 `quiz`（含標準答案與批改重點）。舊版（knowledge-v1）內容沒有這兩個欄位：讀取時用 `storedKnowledgeContentSchema` 補成 null／空陣列，頁面照常顯示並提示可重新生成；AI 輸出一律用必填的 `knowledgeContentSchema` 驗證。小測驗一次交卷、一次 AI 呼叫批改全部題目（`knowledge_quiz` 計入使用量），每題判定答對／部分正確／答錯／不知道，不是答對的附「你說 X，正確是 Y，因為 Z」的觀念修正與比喻；空白或「不知道」一律判沒作答，不論模型怎麼判。作答綁定內容版本（`knowledge_quiz_attempts.content_version`），重新生成後舊作答不再顯示、舊版本的交卷回 409。標準答案只在批改後回傳。全部答對只提示「標記為已理解」，不會自動改學習狀態。
- **職缺分析（Flow B）。** 職缺與使用者技能分開存：`job_skills` 是 AI 從職缺拆出的需求（必要／加分、建議等級 0–4、重要性、原文用語、理由），`user_skills` 是使用者自己的程度；沒有列＝未評估，不會因為貼了職缺就被當成 0。每個技能以 slug 對應，並盡量連到知識節點（沒有就建 stub）。優先分數＝必要 3／加分 1 × 差距 × 目標權重，頁面同時顯示理由；未評估的技能不算分。重新分析只覆寫 `job_skills`，自評不動。職缺文字視為不可信輸入：限 12000 字、放在分隔區塊裡、system prompt 明示內文不是指令。
- **學習計畫（Phase 3）。** 只用「已評估且有差距」的技能（依優先分數）、使用者每週時數、既有知識頁的實作任務做輸入，AI 排出週任務與可驗證成果；未評估的技能不進計畫。任務 todo／in_progress／completed／skipped；完成「閱讀／測驗／複習」任務把對應知識頁的進度升到已理解、完成「練習／專案」升到已實作，只往上不往下；全部處理完計畫自動標完成。職缺刪除時計畫保留。
- **學習路線（Day 制）。** 和週學習計畫並存：計畫負責實作與專案，路線負責把觀念一課一課教完。建立時快照職缺技能（排除已評估且達標的，必要優先，最多 12 個；未自評的也會進來，交給診斷估程度），之後的步驟都用快照，不受職缺變動影響。流程分成三個 API 請求、各一次 AI 呼叫（避免單一請求超過 120 秒）：出診斷題（3～6 題極短題）→ 交卷批改（沿用知識頁小測驗的批改，逐題附觀念修正）→ 排課。診斷估出的初步程度（答對 2、部分正確 1、其他 0，平均 ≥1.5 掌握基礎、≥0.5 有初步概念）只用來排課，不寫進 `user_skills`；作答前頁面只拿得到題目，標準答案留在伺服器。排課把技能拆成主題（一課一頁知識頁，不存在就建 stub），程式再整理 AI 的輸出：天數從 1 連續編號且不超過可用天數、同一主題只留一次、最多 40 課、技能名稱只接受快照裡的。課程的過關狀態不另外存：該課知識頁有全對的小測驗作答就算通過（之前就學過的也算）；第一個沒通過的是「目前這課」，其後未通過的鎖住。知識頁帶 `?route=` 時顯示這是路線的第幾課、回到路線與下一課的連結。`ai_usage.kind` 的檢查約束只在最新一份 migration 驗證完整清單，較早的檔案用 `not valid`，全部 migration 重跑時才不會被既有的新用途資料擋下。
- **面試練習（Phase 4）。** 一次只出一題，每次練習最多 10 題；題目難度以職缺要求的等級為準（沒選職缺就比自評高一級）。評估有四個維度（技術正確性、回答完整度、推理與取捨、表達清晰度）各 0–4 分與理由，存平均分；prompt 明講不以長短判斷、不給能力認定，使用者的回答放在分隔區塊並視為資料。AI 分數不會改技能等級，使用者在評估下方自己選的程度才寫進 `user_skills`（evidence_type＝interview_practice）。平均分低於 2.5 或手動標記的作答進複習清單。職缺刪除時練習保留。mock provider 只依回答長度與是否提到技能名稱給分，評估文字會明說這是示範。
- **別名。** AI 給的別名、使用者原本輸入的字都會存進 `aliases`，搜尋時以 slug／名稱／別名完全相同優先，再用英文全文檢索（`simple`）與 `pg_trgm` 的 ILIKE（中文）。
- **AI 內容安全。** Markdown 用 `react-markdown` ＋ `rehype-sanitize`，不渲染原始 HTML；Mermaid 只允許 flowchart／graph／sequence／class／state／er 六種並用 `securityLevel: strict`；程式碼只顯示不執行。使用者輸入的主題限 64 字、去控制字元，只放在 prompt 的固定欄位，system prompt 明示主題不是指令。
- **API。** 回應一律 `{ data, error }`；會改資料的請求只收 `application/json` 且 Origin 必須同源；未登入 401；不存在與別人的資料一律 404。
- **Prompt 與 schema 版本化。** 每個版本的內容記錄 `provider`、`model_name`、`prompt_version`；舊版內容若不符現行 schema，頁面會當成沒有內容而不是崩潰。

## 還沒做的事

- 職缺比較、間隔複習（P1）。
- 規格 4.5「貼上整份職缺先由 AI 拆欄位再確認」改成一次呼叫：貼上後直接分析，事後可編輯並重新分析（省免費額度）。
- 知識內容的版本切換與更新提醒、Markdown 匯出、向量搜尋（P1）。
- 刪除帳號與資料的流程。
