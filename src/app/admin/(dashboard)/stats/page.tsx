import { CategoryPanel } from "@/components/CategoryPanel";
import { DisciplinePanel } from "@/components/DisciplinePanel";
import { MonthStatsPanel, MonthTrend } from "@/components/MonthStatsPanel";
import { getMonthStats, getRecentMonthsStats } from "@/lib/analytics";
import { getCategoryStats } from "@/lib/categoryStats";
import { getPrimaryChild } from "@/lib/child";
import { currentMonthString } from "@/lib/date";
import { getDisciplineStats } from "@/lib/discipline";

/**
 * 数据明细：原来摊在首页的四块统计面板。
 *
 * 首页改成了「要处理的事 + 一句话结论」（见 lib/insights.ts），这些面板的数字都对，
 * 但要家长自己拼起来看——想深挖的时候来这里。
 */
export default async function StatsPage() {
  const child = await getPrimaryChild();
  const [discipline, categories, stats, trend] = await Promise.all([
    getDisciplineStats(child.id, child.dailyGoalPoints),
    getCategoryStats(child.id),
    getMonthStats(child.id, currentMonthString()),
    getRecentMonthsStats(child.id, 6),
  ]);

  return (
    <div className="flex flex-col gap-6">
      <h1 className="text-2xl font-bold">数据明细</h1>
      <DisciplinePanel stats={discipline} />
      <CategoryPanel stats={categories} />
      <MonthStatsPanel stats={stats} />
      <MonthTrend months={trend} />
    </div>
  );
}
