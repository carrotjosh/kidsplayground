import { CaughtStatus, RedemptionStatus, TaskStatus } from "@/generated/prisma/client";
import { addDays, dateStringToUtcDate, formatStoredDate, todayDateString } from "@/lib/date";
import { prisma } from "@/lib/db";
import { getExcusedDates } from "@/lib/excused";
import { buildInsights } from "@/lib/insightRules";

export type { DashboardNumbers, Insight, InsightTone } from "@/lib/insightRules";

/**
 * 首页「最近值得留意的」：查库，再交给 lib/insightRules.ts 的 buildInsights。
 * 规则、门槛和为什么要有这一块，都写在 insightRules.ts 里。
 */
export async function getInsights(child: {
  id: string;
  dailyGoalPoints: number;
  createdAt: Date;
  theme: string;
}) {
  const childId = child.id;
  const today = todayDateString();
  const from63 = addDays(today, -63);
  const from30 = addDays(today, -30);

  const [tasks, excused, templates, lastDone, balance, net28, lastRedemption, rewards, encounters, fled30] =
    await Promise.all([
      prisma.dailyTask.findMany({
        where: {
          childId,
          date: { gte: dateStringToUtcDate(from63), lte: dateStringToUtcDate(today) },
          status: { not: TaskStatus.CANCELLED },
        },
        select: { date: true, status: true, points: true, templateId: true, submittedAt: true, completedAt: true },
      }),
      getExcusedDates(prisma, childId, from63, today),
      prisma.taskTemplate.findMany({
        where: { childId, active: true },
        select: { id: true, title: true, emoji: true },
        orderBy: { createdAt: "asc" },
      }),
      // 每个模板最后一次完成是哪天（不限窗口，用来说「从来没完成过」）
      prisma.dailyTask.groupBy({
        by: ["templateId"],
        where: { childId, status: TaskStatus.DONE, templateId: { not: null } },
        _max: { date: true },
      }),
      prisma.pointsLedger.aggregate({ where: { childId }, _sum: { amount: true } }),
      prisma.pointsLedger.aggregate({
        where: { childId, createdAt: { gte: dateStringToUtcDate(addDays(today, -28)) } },
        _sum: { amount: true },
      }),
      prisma.redemption.findFirst({
        where: { childId, status: { in: [RedemptionStatus.REQUESTED, RedemptionStatus.FULFILLED] } },
        orderBy: { createdAt: "desc" },
        select: { createdAt: true },
      }),
      prisma.reward.findMany({
        where: { childId, active: true },
        select: { title: true, cost: true },
        orderBy: { cost: "asc" },
      }),
      child.theme === "POKEDEX"
        ? prisma.dailyEncounter.findMany({
            where: { childId, date: { gte: dateStringToUtcDate(from30), lte: dateStringToUtcDate(today) } },
            select: { date: true, status: true, attemptsUsed: true },
          })
        : Promise.resolve(null),
      prisma.caught.count({
        where: { childId, status: CaughtStatus.FLED, fledOnDate: { gte: dateStringToUtcDate(from30) } },
      }),
    ]);

  const lastDoneById = new Map(lastDone.map((r) => [r.templateId, r._max.date]));
  return buildInsights({
    today,
    goal: child.dailyGoalPoints,
    startDate: todayDateString(child.createdAt),
    tasks: tasks.map((t) => ({ ...t, date: formatStoredDate(t.date) })),
    excused: new Set(excused.keys()),
    templates: templates.map((t) => {
      const d = lastDoneById.get(t.id);
      return { ...t, lastDone: d ? formatStoredDate(d) : null };
    }),
    balance: balance._sum.amount ?? 0,
    net28: net28._sum.amount ?? 0,
    lastRedemptionAt: lastRedemption?.createdAt ?? null,
    rewards,
    encounters: encounters
      ? encounters.map((e) => ({ date: formatStoredDate(e.date), status: e.status, attemptsUsed: e.attemptsUsed }))
      : null,
    fled30,
  });
}
