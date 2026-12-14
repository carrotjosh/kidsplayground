import { CaughtStatus } from "@/generated/prisma/client";
import { addDays, dateStringToUtcDate, formatStoredDate, todayDateString } from "@/lib/date";
import { prisma } from "@/lib/db";

/**
 * 家长后台看「最近几天遇到了哪些宝可梦」。
 *
 * **只读，不生成**。遇怪是孩子打开图鉴时才摇出来的，而且摇之前要先跑结算和升级检查
 * （见 kid/[slug]/pokedex/page.tsx）——等级决定能遇到第几号以前的宝可梦。
 * 家长这边要是先生成了，会按升级前的旧等级摇；顺手跑结算的话，又会提前判掉逃跑。
 * 所以今天还没生成就老实说「还没打开图鉴」。
 *
 * 也看不到未来几天：遇怪是生成时现摇的（Math.random），之前根本不存在。
 *
 * 已知局限：刷新会把没抓到的那几只**删掉**再摇新的（refreshEncounters），
 * 所以刷新过的日子只看得到最后一批 + 刷新前抓到的。refreshRounds 用来在界面上说明这一点。
 */

export type RecentEncounterDay = {
  date: string;
  /** 今天 / 昨天 / 前天 */
  label: string;
  isToday: boolean;
  /** 这天花阳光刷新过几次 */
  refreshRounds: number;
  encounters: {
    id: string;
    speciesId: number;
    nameZh: string;
    rarity: number;
    isShiny: boolean;
    status: "AVAILABLE" | "CAUGHT" | "FLED";
    attemptsUsed: number;
    /** 他现在有几只同种的（不含跑掉的） */
    ownedCount: number;
  }[];
};

const LABELS = ["今天", "昨天", "前天"];

export async function getRecentEncounters(childId: string, days = 3): Promise<RecentEncounterDay[]> {
  const today = todayDateString();
  const from = addDays(today, -(days - 1));
  const rows = await prisma.dailyEncounter.findMany({
    where: { childId, date: { gte: dateStringToUtcDate(from), lte: dateStringToUtcDate(today) } },
    orderBy: [{ date: "desc" }, { slot: "asc" }],
  });
  const owned = await prisma.caught.groupBy({
    by: ["speciesId"],
    where: { childId, status: CaughtStatus.OWNED, speciesId: { in: [...new Set(rows.map((r) => r.speciesId))] } },
    _count: { _all: true },
  });
  const ownedBySpecies = new Map(owned.map((o) => [o.speciesId, o._count._all]));

  return Array.from({ length: days }, (_, i) => {
    const date = addDays(today, -i);
    const list = rows.filter((r) => formatStoredDate(r.date) === date);
    return {
      date,
      label: LABELS[i] ?? date.slice(5),
      isToday: i === 0,
      refreshRounds: Math.max(0, ...list.map((r) => r.refreshRound)),
      encounters: list.map((r) => ({
        id: r.id,
        speciesId: r.speciesId,
        nameZh: r.nameZh,
        rarity: r.rarity,
        isShiny: r.isShiny,
        status: r.status,
        attemptsUsed: r.attemptsUsed,
        ownedCount: ownedBySpecies.get(r.speciesId) ?? 0,
      })),
    };
  });
}
