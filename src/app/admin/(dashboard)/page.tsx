import Link from "next/link";

import { InsightList } from "@/components/InsightList";
import { RecentEncounters } from "@/components/RecentEncounters";
import { RedemptionStatus, TaskStatus } from "@/generated/prisma/client";
import { settleMonthlyBonusForChild } from "@/lib/calendar";
import { getPrimaryChild } from "@/lib/child";
import { formatStoredDate } from "@/lib/date";
import { prisma } from "@/lib/db";
import { getRecentEncounters } from "@/lib/encounterHistory";
import { getInsights } from "@/lib/insights";
import { levelProgress, totalEarned } from "@/lib/level";
import { THEME_META } from "@/lib/theme";
import { getPointsBalance } from "@/lib/points";
import { getOrCreateTodayTasks } from "@/lib/tasks";

import { ApproveAllButton } from "./ApproveAllButton";
import { approveAction, rejectAction } from "./history/actions";

/**
 * 家长后台首页。从上到下：要你处理的事 → 四个关键数字 → 一句话结论 → 最近的宝可梦 → 今天的清单。
 *
 * 原来这里是四块统计面板（达标率 / 分类 / 收支 / 半年趋势），数字都对，但家长得自己拼起来
 * 才看得出「他最近掉得厉害」「阳光攒着不花」这种事。面板挪到了「数据明细」页，
 * 首页只放结论，规则见 lib/insights.ts。
 */
export default async function AdminDashboardPage() {
  const child = await getPrimaryChild();

  // 顺手结算月度满勤奖（幂等，重复调用不会重复发）。
  await settleMonthlyBonusForChild(child);

  const isPokedex = child.theme === "POKEDEX";
  const [tasks, balance, pendingRedemptions, pendingReviewTasks, earned, { insights, numbers }, recent] =
    await Promise.all([
      getOrCreateTodayTasks(child.id),
      getPointsBalance(child.id),
      prisma.redemption.count({
        where: { childId: child.id, status: RedemptionStatus.REQUESTED },
      }),
      prisma.dailyTask.findMany({
        where: { childId: child.id, status: TaskStatus.PENDING_REVIEW },
        orderBy: [{ date: "asc" }, { createdAt: "asc" }],
      }),
      totalEarned(child.id),
      getInsights(child),
      isPokedex ? getRecentEncounters(child.id, 3) : Promise.resolve([]),
    ]);
  const progress = levelProgress(child.level, earned);
  const themeMeta = THEME_META[child.theme];

  const doneToday = tasks.filter((t) => t.status === "DONE");
  const earnedToday = doneToday.reduce((sum, t) => sum + t.points, 0);
  const { avg7, avg28 } = numbers;
  const trendArrow =
    avg7 === null || avg28 === null || avg28 === 0
      ? null
      : avg7 < avg28 * 0.9
        ? { text: "↓", cls: "text-nes-red" }
        : avg7 > avg28 * 1.1
          ? { text: "↑", cls: "text-nes-green" }
          : { text: "→", cls: "text-slate-400" };

  return (
    <div className="flex flex-col gap-6">
      <h1 className="text-2xl font-bold">{child.name} 的看板</h1>

      {/* ① 要你处理的：有才出现，没有就一行字带过 */}
      {pendingReviewTasks.length === 0 && pendingRedemptions === 0 && (
        <p className="text-sm text-slate-500">✅ 没有要你处理的打卡和兑换。</p>
      )}
      {pendingRedemptions > 0 && (
        <Link
          href="/admin/redemptions"
          className="pixel-card flex items-center justify-between bg-amber-50 p-4 transition hover:bg-amber-100"
        >
          <span className="font-semibold text-amber-700">🎁 有 {pendingRedemptions} 个兑换申请等你兑现</span>
          <span className="text-sm text-slate-500">去兑现 →</span>
        </Link>
      )}
      {pendingReviewTasks.length > 0 && (
        <div className="pixel-card bg-white p-5">
          <div className="mb-3 flex flex-wrap items-center justify-between gap-3">
            <h2 className="font-semibold text-amber-600">
              待审核任务（{pendingReviewTasks.length}）
            </h2>
            {/* 两条以上才给一键审批：只有一条的时候下面那个「批准」就是一键 */}
            {pendingReviewTasks.length > 1 && (
              <ApproveAllButton
                count={pendingReviewTasks.length}
                points={pendingReviewTasks.reduce((sum, t) => sum + t.points, 0)}
              />
            )}
          </div>
          <ul className="flex flex-col gap-2">
            {pendingReviewTasks.map((task) => (
              <li key={task.id} className="flex items-center justify-between text-sm">
                <span>
                  {formatStoredDate(task.date)} · {task.emoji} {task.title}（{task.points} 阳光）
                </span>
                <div className="flex gap-2">
                  <form action={approveAction.bind(null, task.id)}>
                    <button type="submit" className="pixel-btn bg-nes-green px-3 py-1 text-xs text-white">
                      批准
                    </button>
                  </form>
                  <form action={rejectAction.bind(null, task.id)}>
                    <button type="submit" className="pixel-btn bg-white px-3 py-1 text-xs text-slate-600">
                      打回
                    </button>
                  </form>
                </div>
              </li>
            ))}
          </ul>
        </div>
      )}

      {/* ② 四个关键数字 */}
      <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">
        <KeyNumber
          label="今天"
          value={`${doneToday.length}/${tasks.length} 项`}
          sub={`挣了 ${earnedToday}，达标线 ${child.dailyGoalPoints}`}
        />
        <KeyNumber
          label="近 7 天日均"
          value={
            avg7 === null ? (
              "—"
            ) : (
              <>
                {avg7}
                {trendArrow && <span className={`ml-1 text-xl ${trendArrow.cls}`}>{trendArrow.text}</span>}
              </>
            )
          }
          sub={avg28 === null ? "数据还不够比较" : `之前 4 周日均 ${avg28}`}
        />
        <KeyNumber label="阳光余额" value={`${balance}`} sub="可以买球、换礼物" href="/admin/points" />
        <KeyNumber
          label={`等级 · ${progress.title}`}
          value={`Lv.${progress.level}`}
          sub={progress.next === null ? "已满级" : `再挣 ${progress.remaining} 升级`}
          href={themeMeta.adminPath}
        />
      </div>

      {/* ③ 一句话结论 */}
      <section className="flex flex-col gap-3">
        <h2 className="font-semibold">最近值得留意的</h2>
        <InsightList insights={insights} enoughData={avg28 !== null} />
      </section>

      {/* ④ 最近 3 天的宝可梦：只读，今天的还能抓 */}
      {isPokedex && (
        <section className="pixel-card flex flex-col gap-3 bg-white p-5">
          <h2 className="font-semibold">最近 3 天遇到的宝可梦</h2>
          <RecentEncounters days={recent} />
        </section>
      )}

      <div className="pixel-card bg-white p-5">
        <h2 className="mb-3 font-semibold">今日任务清单</h2>
        {tasks.length === 0 ? (
          <p className="text-slate-500">今天没有生成任何任务。</p>
        ) : (
          <ul className="flex flex-col gap-2">
            {tasks.map((task) => (
              <li key={task.id} className="flex items-center justify-between text-sm">
                <span>
                  {task.emoji} {task.title}（{task.points} 阳光）
                </span>
                {task.status === "PENDING" ? (
                  // 家长手机上瞄一眼这个列表最自然的动作就是"刚好看着孩子做完了，
                  // 顺手点掉"——之前这里是纯文字，想标记完成得跳到「打卡记录」页。
                  // approveAction 本来就兼容"直接补打卡"这个入口，见 history/actions.ts。
                  <form action={approveAction.bind(null, task.id)}>
                    <button
                      type="submit"
                      className="pixel-btn bg-nes-green px-2 py-0.5 text-xs text-white"
                    >
                      标记完成
                    </button>
                  </form>
                ) : (
                  <span
                    className={
                      task.status === "DONE"
                        ? "text-emerald-600"
                        : task.status === "PENDING_REVIEW"
                          ? "text-amber-600"
                          : "text-slate-400"
                    }
                  >
                    {task.status === "DONE"
                      ? "已完成"
                      : task.status === "PENDING_REVIEW"
                        ? "待审核"
                        : "未完成"}
                  </span>
                )}
              </li>
            ))}
          </ul>
        )}
      </div>

      <div className="flex flex-wrap gap-4 text-sm text-slate-500">
        <Link href="/admin/history" className="hover:text-slate-800">
          打卡日历和完整记录 →
        </Link>
        <Link href="/admin/stats" className="hover:text-slate-800">
          数据明细（达标率、分类、收支、趋势）→
        </Link>
      </div>
    </div>
  );
}

/** 关键数字小块。手机上两两并排，所以字号比原来的 text-3xl 小一档。 */
function KeyNumber({
  label,
  value,
  sub,
  href,
}: {
  label: string;
  value: React.ReactNode;
  sub: string;
  href?: string;
}) {
  const body = (
    <>
      <p className="text-xs text-slate-500">{label}</p>
      <p className="text-2xl font-bold tabular-nums">{value}</p>
      <p className="text-xs text-slate-400">{sub}</p>
    </>
  );
  return href ? (
    <Link href={href} className="pixel-card bg-white p-4 transition hover:bg-amber-50">
      {body}
    </Link>
  ) : (
    <div className="pixel-card bg-white p-4">{body}</div>
  );
}
