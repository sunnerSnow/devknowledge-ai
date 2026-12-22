import type { Metadata } from "next";
import Link from "next/link";
import { notFound } from "next/navigation";
import { JobActions } from "@/components/jobs/job-actions";
import { SkillGapTable } from "@/components/jobs/skill-gap-table";
import { ProgressBadge } from "@/components/knowledge/progress-badge";
import { SectionHeader } from "@/components/ui/page-header";
import { requireUser } from "@/lib/auth/session";
import { getDb } from "@/lib/db/client";
import type { ProgressStatus } from "@/lib/db/schema";
import { AppError } from "@/lib/errors";
import { GeneratePlanButton } from "@/components/plans/generate-plan-button";
import { ANALYSIS_ERROR_MESSAGES, getJob, type JobDetail } from "@/lib/services/jobs";
import { listPlans } from "@/lib/services/plans";
import { CreateRouteForm } from "@/components/routes/create-route-form";
import { listRoutes, pickRouteSkills, ROUTE_STAGE_LABELS } from "@/lib/services/routes";

const SENIORITY_LABELS: Record<string, string> = { intern: "實習", junior: "初階", mid: "中階", senior: "資深", lead: "主管／Lead", unknown: "資歷未標示" };

async function load(id: string): Promise<JobDetail | null> {
  const user = await requireUser();
  try {
    return await getJob(await getDb(), user.id, id);
  } catch (e) {
    if (e instanceof AppError && e.status === 404) return null;
    throw e;
  }
}

export async function generateMetadata({ params }: PageProps<"/jobs/[id]">): Promise<Metadata> {
  const { id } = await params;
  const job = await load(id);
  return { title: job?.title ?? "職缺" };
}

export default async function JobDetailPage({ params, searchParams }: PageProps<"/jobs/[id]">) {
  const { id } = await params;
  const { analysisError } = await searchParams;
  const job = await load(id);
  if (!job) notFound();
  const userId = (await requireUser()).id;
  const plans = await listPlans(await getDb(), userId, { jobId: job.id });
  const routes = await listRoutes(await getDb(), userId, { jobId: job.id });
  const routeSkillCount = pickRouteSkills(job.skills).length;
  // query string 只帶錯誤碼，訊息由伺服器端對照（不信任網址裡的文字）
  const failedMessage =
    typeof analysisError === "string" ? (Object.hasOwn(ANALYSIS_ERROR_MESSAGES, analysisError) ? ANALYSIS_ERROR_MESSAGES[analysisError] : ANALYSIS_ERROR_MESSAGES.internal_error) : null;

  const required = job.skills.filter((s) => s.requirementType === "required");
  const preferred = job.skills.filter((s) => s.requirementType === "preferred");
  const linked = job.skills.filter((s) => s.knowledge);
  const analyzed = job.analyzedAt ? new Date(job.analyzedAt).toLocaleString("zh-TW", { dateStyle: "medium", timeStyle: "short" }) : null;

  return (
    <div className="grid gap-12">
      <header className="grid gap-6">
        <div className="flex flex-wrap items-center gap-x-5 gap-y-2 text-xs tracking-[0.1em] text-muted-foreground">
          <Link href="/jobs" className="tap hover:dotted-underline">
            ← 全部職缺
          </Link>
          {job.company ? <span>{job.company}</span> : null}
          {job.seniority ? <span>{SENIORITY_LABELS[job.seniority]}</span> : null}
          {job.status === "archived" ? <span>已封存</span> : null}
          {analyzed ? <span>分析於 {analyzed}</span> : null}
          {job.analysisMeta ? <span>{job.analysisMeta.provider === "mock" ? "mock provider" : `${job.analysisMeta.provider} ${job.analysisMeta.model ?? ""}`}</span> : null}
        </div>
        <div className="flex flex-col gap-6 lg:flex-row lg:items-end lg:justify-between">
          <div className="min-w-0">
            <p className="section-sub">職缺</p>
            <h1 className="mt-2 text-3xl leading-relaxed font-medium tracking-[0.12em] sm:text-4xl">{job.title}</h1>
            {job.sourceUrl ? (
              <a href={job.sourceUrl} target="_blank" rel="noopener noreferrer nofollow" className="tap mt-3 inline-block text-xs tracking-[0.06em] text-muted-foreground hover:dotted-underline">
                原始職缺連結 ↗
              </a>
            ) : null}
          </div>
          <JobActions jobId={job.id} status={job.status} />
        </div>
      </header>

      {!job.analysis ? (
        <div className="panel p-8 text-center text-sm leading-7 text-muted-foreground">
          {failedMessage ? (
            <p className="mb-2 text-foreground" role="alert">
              職缺已儲存，但 AI 分析沒有完成。{failedMessage}
            </p>
          ) : null}
          按右上角「重新分析」再試一次；不需要重新貼職缺。
        </div>
      ) : (
        <>
          {/* 職缺摘要 */}
          <section className="grid gap-3 lg:grid-cols-[1.4fr_1fr]">
            <div className="panel p-6">
              <p className="section-sub">職缺摘要</p>
              <p className="mt-3 text-lg leading-8 font-medium tracking-[0.02em]">{job.analysis.role_summary}</p>
              {job.analysis.responsibilities.length ? (
                <ul className="mt-5 grid gap-1.5 text-sm leading-7 text-foreground/80">
                  {job.analysis.responsibilities.map((r, i) => (
                    <li key={i} className="flex gap-3">
                      <span aria-hidden="true" className="text-muted-foreground">
                        —
                      </span>
                      {r}
                    </li>
                  ))}
                </ul>
              ) : null}
              {job.analysis.assumptions.length ? (
                <div className="mt-5 border-l-2 border-primary pl-3 text-xs leading-6 text-muted-foreground">
                  <p className="font-medium text-foreground">AI 的假設</p>
                  {job.analysis.assumptions.map((a, i) => (
                    <p key={i}>{a}</p>
                  ))}
                </div>
              ) : null}
            </div>
            <div className="grid gap-3">
              <div className="panel p-6">
                <p className="section-sub">技能需求</p>
                <dl className="mt-3 grid grid-cols-3 gap-3">
                  <Stat label="必要" value={required.length} />
                  <Stat label="加分" value={preferred.length} />
                  <Stat label="待評估" value={job.unassessedCount} muted={job.unassessedCount === 0} />
                </dl>
                {job.unassessedCount > 0 ? <p className="mt-4 text-xs leading-6 text-muted-foreground">逐項選擇「你的程度」後，才會算出差距與優先順序；不想現在評的可以先留著。</p> : null}
              </div>
              <div className="panel p-6">
                <p className="section-sub">面試重點</p>
                {job.analysis.interview_focus.length ? (
                  <ul className="mt-3 grid gap-1.5 text-sm leading-6">
                    {job.analysis.interview_focus.map((f, i) => (
                      <li key={i}>{f}</li>
                    ))}
                  </ul>
                ) : (
                  <p className="mt-3 text-sm text-muted-foreground">分析沒有列出面試重點。</p>
                )}
                <Link href={`/practice?job=${job.id}`} className="tap dotted-underline mt-5 inline-block text-sm tracking-[0.1em] text-primary">
                  用這份職缺的技能開始面試練習
                </Link>
              </div>
            </div>
          </section>

          {/* 建議學習順序 */}
          <section className="grid gap-5">
            <SectionHeader eyebrow="建議學習順序" title="Priorities" aside={<span className="text-muted-foreground">優先分數＝必要 3／加分 1 × 差距 × 目標權重</span>} />
            {job.learningOrder.length ? (
              <ol className="grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
                {job.learningOrder.map((s, i) => (
                  <li key={s.id} className="flex flex-col panel p-5">
                    <div className="flex items-baseline justify-between gap-3">
                      <span className="text-xs tracking-[0.12em] text-muted-foreground tabular-nums">{String(i + 1).padStart(2, "0")}</span>
                      <span className="text-2xl font-medium tabular-nums">{s.priority.score}</span>
                    </div>
                    <p className="mt-3 text-lg font-medium tracking-[0.02em]">
                      {s.knowledge ? (
                        <Link href={`/knowledge/${encodeURIComponent(s.knowledge.slug)}`} className="tap hover:dotted-underline">
                          {s.skillName}
                        </Link>
                      ) : (
                        s.skillName
                      )}
                    </p>
                    <ul className="mt-2 grid gap-0.5 text-[12px] leading-5 text-muted-foreground">
                      {s.priority.reasons.map((r, j) => (
                        <li key={j}>{r}</li>
                      ))}
                    </ul>
                    {s.knowledge?.status === "stub" ? (
                      <Link href={`/knowledge/${encodeURIComponent(s.knowledge.slug)}`} className="tap mt-auto pt-4 text-xs tracking-[0.08em] dotted-underline">
                        用 AI 建立知識頁 →
                      </Link>
                    ) : null}
                  </li>
                ))}
              </ol>
            ) : (
              <div className="panel p-8 text-sm leading-7 text-muted-foreground">
                {job.unassessedCount === job.skills.length ? "還沒有任何自評。在下面的差距表選擇你的程度，這裡會依優先分數排出建議順序。" : "已評估的技能都達到要求，沒有需要補強的項目。"}
              </div>
            )}
            <div className="grid gap-4 panel p-6 lg:grid-cols-[minmax(0,1fr)_auto] lg:items-center">
              <div>
                <p className="section-sub">學習計畫</p>
                {plans.length ? (
                  <ul className="mt-2 grid gap-1 text-sm">
                    {plans.map((p) => (
                      <li key={p.id}>
                        <Link href={`/plans/${p.id}`} className="tap hover:dotted-underline">
                          {p.title}
                        </Link>
                        <span className="ml-2 text-xs text-muted-foreground">
                          {p.completedTasks}/{p.totalTasks} 完成・{p.status === "active" ? "進行中" : p.status === "completed" ? "已完成" : "已封存"}
                        </span>
                      </li>
                    ))}
                  </ul>
                ) : (
                  <p className="mt-2 text-sm leading-6 text-muted-foreground">依上面的建議順序與你每週可投入的時間（設定頁可改），AI 會排出每週的學習任務與可驗證成果。</p>
                )}
              </div>
              <GeneratePlanButton
                jobId={job.id}
                label={plans.length ? "再產生一份計畫" : "產生學習計畫"}
                disabledReason={job.learningOrder.length ? null : job.unassessedCount === job.skills.length ? "先自評才能產生計畫" : "沒有差距，不需要計畫"}
              />
            </div>
          </section>

          {/* 學習路線（Day 制） */}
          <section className="grid gap-5">
            <SectionHeader eyebrow="學習路線" title="Routes" aside={<span className="text-muted-foreground">先診斷程度，再一天一兩課</span>} />
            <div className="grid gap-6 panel p-6 lg:grid-cols-[minmax(0,1fr)_minmax(0,1.1fr)]">
              <div className="grid content-start gap-3">
                <p className="text-sm leading-7 text-foreground/85">
                  把這份職缺的技能拆成一課一個主題，依剩餘天數排成 Day 1、Day 2…。每課是一頁知識頁（快速理解＋小測驗），全對才解鎖下一課。不用先自評，診斷會幫你估程度。
                </p>
                {routes.length ? (
                  <ul className="grid gap-1 text-sm">
                    {routes.map((r) => (
                      <li key={r.id}>
                        <Link href={`/routes/${r.id}`} className="tap hover:dotted-underline">
                          {r.title}
                        </Link>
                        <span className="ml-2 text-xs text-muted-foreground">
                          {r.status === "archived" ? "已封存" : ROUTE_STAGE_LABELS[r.stage]}
                          {r.totalLessons ? `・${r.passedLessons}/${r.totalLessons} 課` : ""}
                        </span>
                      </li>
                    ))}
                  </ul>
                ) : null}
              </div>
              <CreateRouteForm jobId={job.id} defaultDailyMinutes={60} disabledReason={routeSkillCount ? null : "已評估的技能都達到要求，沒有需要排進路線的技能"} />
            </div>
          </section>

          {/* 差距表 */}
          <section className="grid gap-8">
            <SectionHeader eyebrow="技能差距表" title="Skills" aside={<span className="text-muted-foreground">選擇程度會立即儲存到 My Skills</span>} />
            <SkillGapTable skills={required} title="必要技能" hint="權重 3" />
            <SkillGapTable skills={preferred} title="加分技能" hint="權重 1" />
          </section>

          {/* 知識進度 */}
          {linked.length ? (
            <section className="grid gap-5">
              <SectionHeader eyebrow="相關知識頁的學習進度" title="Knowledge" />
              <ul className="flex flex-wrap gap-2">
                {linked.map((s) => (
                  <li key={s.id}>
                    <Link href={`/knowledge/${encodeURIComponent(s.knowledge!.slug)}`} className="tap inline-flex items-center gap-2 border border-border bg-card px-3 py-1.5 text-sm hover:bg-card/70">
                      {s.skillName}
                      {s.knowledge!.status === "stub" ? <span className="text-xs tracking-[0.1em] text-muted-foreground">待建立</span> : <ProgressBadge status={(s.knowledge!.progress as ProgressStatus | null) ?? null} />}
                    </Link>
                  </li>
                ))}
              </ul>
            </section>
          ) : null}
        </>
      )}

      {/* 原文 */}
      <details className="group panel">
        <summary className="cursor-pointer list-none p-5 text-sm font-medium tracking-[0.06em]">
          職缺原文 <span className="ml-2 text-xs text-muted-foreground group-open:hidden">展開</span>
        </summary>
        <div className="grid gap-5 border-t border-border p-5 text-sm leading-7 whitespace-pre-wrap">
          <div>{job.rawDescription}</div>
          {job.requiredSkillsRaw ? (
            <div>
              <p className="section-sub mb-1">必要技能</p>
              {job.requiredSkillsRaw}
            </div>
          ) : null}
          {job.preferredSkillsRaw ? (
            <div>
              <p className="section-sub mb-1">加分技能</p>
              {job.preferredSkillsRaw}
            </div>
          ) : null}
          {job.notes ? (
            <div>
              <p className="section-sub mb-1">備註</p>
              {job.notes}
            </div>
          ) : null}
        </div>
      </details>
    </div>
  );
}

function Stat({ label, value, muted = false }: { label: string; value: number; muted?: boolean }) {
  return (
    <div>
      <dt className="text-xs tracking-[0.1em] text-muted-foreground">{label}</dt>
      <dd className={`mt-1 text-2xl font-medium tabular-nums ${muted ? "text-muted-foreground" : ""}`}>{value}</dd>
    </div>
  );
}
