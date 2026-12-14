import { TaskStatus } from "@/generated/prisma/client";
import { addDays, todayDateString } from "@/lib/date";

/**
 * 首页看板的「最近值得留意的」。
 *
 * 原来的首页是一堆面板：达标率、自觉率、收支构成、半年趋势、分类完成率……数字都对，
 * 但家长得自己把它们拼起来才看得出问题。拿蓬蓬 2026-12 的真实数据看，最要紧的几件事
 * 原来那些面板一件都没直接说：
 *   - 最近两周一天都没达标，是开始打卡以来最低的一周
 *   - 阳光攒到 540、够换 450 的玩具，但三个月没换过礼物
 *   - 最近 30 天遇到 25 只宝可梦只出手了 2 只
 *   - 5 个任务三周没做过
 *
 * 这里把这类结论直接写成一句话。每条规则都有**最小样本量**和**触发门槛**，
 * 不够就不说——宁可少说一条，也别让家长被一个 1/1 = 100% 带偏。
 *
 * 分两个文件：这里是纯规则（不碰数据库，scripts/check-insights.ts 直接喂数据测），
 * lib/insights.ts 负责查库再交给 buildInsights。
 *
 * 所有窗口都**不含今天**（还没过完）、**不含请假日**（见 lib/excused.ts）。
 */

export type InsightTone = "alert" | "good" | "info";

export type Insight = {
  key: string;
  tone: InsightTone;
  /** 一句话结论，带关键数字 */
  title: string;
  /** 依据和怎么看 */
  detail: string;
  action?: { label: string; href: string };
};

export type InsightInput = {
  today: string;
  goal: number;
  /** 孩子开始用的那天（建档日），用来算「从来没换过礼物」有多少天 */
  startDate: string;
  /** 近 63 天的任务（不含已取消）。今天的也可以传进来，规则里会排除 */
  tasks: {
    date: string;
    status: TaskStatus;
    points: number;
    templateId: string | null;
    submittedAt: Date | null;
    completedAt: Date | null;
  }[];
  excused: Set<string>;
  templates: { id: string; title: string; emoji: string | null; lastDone: string | null }[];
  balance: number;
  /** 最近 28 天的流水净额（挣的减花的） */
  net28: number;
  lastRedemptionAt: Date | null;
  rewards: { title: string; cost: number }[];
  /** 近 30 天（含今天）的遇怪；没开宝可梦主题就是 null */
  encounters: { date: string; status: string; attemptsUsed: number }[] | null;
  /** 近 30 天跑掉的宝可梦数 */
  fled30: number;
};

export type DashboardNumbers = {
  /** 近 7 天日均挣到的阳光；数据不够是 null */
  avg7: number | null;
  /** 再往前 4 周的日均 */
  avg28: number | null;
};

// ---------- 小工具 ----------

function diffDays(from: string, to: string): number {
  return Math.round((Date.parse(`${to}T00:00:00Z`) - Date.parse(`${from}T00:00:00Z`)) / 86400_000);
}

function round1(n: number): number {
  return Math.round(n * 10) / 10;
}

function pct(n: number): string {
  return `${Math.round(n * 100)}%`;
}

/** 北京时间的小时数 */
function hourInChina(d: Date): number {
  return Number(
    new Intl.DateTimeFormat("en-GB", { timeZone: "Asia/Shanghai", hour: "2-digit", hourCycle: "h23" }).format(d)
  );
}

const WEEKDAY = ["日", "一", "二", "三", "四", "五", "六"];

type Day = { date: string; earned: number; total: number; done: number };

/** 按天汇总：只要过去的、有任务的、不是请假的日子 */
function summarizeDays(input: InsightInput): Map<string, Day> {
  const days = new Map<string, Day>();
  for (const t of input.tasks) {
    if (t.date >= input.today || input.excused.has(t.date)) continue;
    const d = days.get(t.date) ?? { date: t.date, earned: 0, total: 0, done: 0 };
    d.total += 1;
    if (t.status === TaskStatus.DONE) {
      d.done += 1;
      d.earned += t.points;
    }
    days.set(t.date, d);
  }
  return days;
}

/** [today-from, today-to] 区间（含两端）里有任务的日子 */
function daysIn(days: Map<string, Day>, today: string, from: number, to: number): Day[] {
  const start = addDays(today, -from);
  const end = addDays(today, -to);
  return [...days.values()].filter((d) => d.date >= start && d.date <= end);
}

function avg(days: Day[]): number {
  return days.reduce((s, d) => s + d.earned, 0) / days.length;
}

// ---------- 规则 ----------

/** 趋势：近 7 天对比再往前 4 周；再看连续达标 / 连续没达标。 */
function trendInsight(input: InsightInput, days: Map<string, Day>): Insight | null {
  const { today, goal } = input;
  const last7 = daysIn(days, today, 7, 1);
  const prev28 = daysIn(days, today, 35, 8);

  // 从昨天往回数连续达标 / 连续没达标（只在有任务的日子上连，请假日已经剔掉了）
  const sorted = [...days.values()].sort((a, b) => (a.date < b.date ? 1 : -1));
  let missStreak = 0;
  for (const d of sorted) {
    if (d.earned >= goal) break;
    missStreak += 1;
  }
  let hitStreak = 0;
  for (const d of sorted) {
    if (d.earned < goal) break;
    hitStreak += 1;
  }

  if (last7.length >= 4 && prev28.length >= 14) {
    const a7 = avg(last7);
    const a28 = avg(prev28);
    const change = a28 > 0 ? a7 / a28 - 1 : 0;
    const hit7 = last7.filter((d) => d.earned >= goal).length;

    // 按 7 天一段往回切，看最近这段是不是有数据以来最低
    const windows: number[] = [];
    for (let i = 0; i < 9; i++) {
      const w = daysIn(days, today, 7 * (i + 1), 7 * i + 1);
      if (w.length >= 4) windows.push(avg(w));
    }
    const isLowest = windows.length >= 4 && windows.slice(1).every((w) => a7 < w);

    if (change <= -0.3) {
      return {
        key: "trend",
        tone: "alert",
        title: `最近 7 天日均 ${round1(a7)} 阳光，比之前 4 周（${round1(a28)}）少了 ${pct(-change)}${
          isLowest ? "，是开始打卡以来最低的一周" : ""
        }`,
        detail:
          `这 7 天 ${hit7}/${last7.length} 天达标（达标线 ${goal}）。` +
          (missStreak >= 5 ? `已经连续 ${missStreak} 天没达标。` : "") +
          "可以问问他最近是太累、任务太多，还是奖励不再吸引他了。",
        action: { label: "看打卡日历", href: "/admin/history" },
      };
    }
    if (change >= 0.3) {
      return {
        key: "trend",
        tone: "good",
        title: `最近 7 天日均 ${round1(a7)} 阳光，比之前 4 周（${round1(a28)}）多了 ${pct(change)}`,
        detail: `这 7 天 ${hit7}/${last7.length} 天达标。值得当面夸一句，说具体点（"这周天天都跳绳了"）比"真棒"管用。`,
      };
    }
  }
  if (missStreak >= 7) {
    return {
      key: "trend",
      tone: "alert",
      title: `已经连续 ${missStreak} 天没达标`,
      detail: `达标线是 ${goal} 阳光。如果是线定得太高，可以在「孩子档案」里调；如果是最近状态不好，聊聊比调数字管用。`,
      action: { label: "调达标线", href: "/admin/children" },
    };
  }
  if (hitStreak >= 3) {
    return {
      key: "trend",
      tone: "good",
      title: `连续 ${hitStreak} 天达标`,
      detail: "连击是最容易断的时候，这几天多留意一下。",
    };
  }
  return null;
}

/** 阳光攒着不花：奖励回路可能断了。或者反过来，花得比挣得快。 */
function savingsInsight(input: InsightInput): Insight | null {
  const { balance, rewards, today, goal, net28 } = input;
  const since = input.lastRedemptionAt ? todayDateString(input.lastRedemptionAt) : input.startDate;
  const idleDays = diffDays(since, today);
  const affordable = rewards.filter((r) => r.cost <= balance);
  const best = affordable[affordable.length - 1];

  if (best && idleDays >= 30 && balance >= goal * 3) {
    const next = rewards.find((r) => r.cost > balance);
    const perWeek = net28 / 4;
    const eta =
      next && perWeek > 0 ? `按最近 4 周的速度（每周净攒约 ${Math.round(perWeek)}），攒到「${next.title}」（${next.cost}）还要 ${Math.ceil((next.cost - balance) / perWeek)} 周。` : "";
    return {
      key: "savings",
      tone: "alert",
      title: `阳光攒到 ${balance}，${input.lastRedemptionAt ? `${idleDays} 天没换过礼物` : "还从来没换过礼物"}`,
      detail:
        `已经够换「${best.title}」（${best.cost}）。${eta}` +
        "问问他是在攒什么。要是礼物里没有他想要的，阳光就只是个数字，打卡的劲儿也会跟着掉——可能该换一批礼物了。",
      action: { label: "礼物商店", href: "/admin/rewards" },
    };
  }
  if (net28 < 0 && balance < goal * 3) {
    return {
      key: "savings",
      tone: "info",
      title: `最近 4 周花的比挣的多（净 ${net28}）`,
      detail: `余额只剩 ${balance}。这不一定是坏事——说明他在用阳光——但如果是在宝可梦上一下子花光的，可以聊聊怎么攒钱。`,
      action: { label: "阳光记录", href: "/admin/points" },
    };
  }
  return null;
}

/** 宝可梦还玩不玩：遇到了却不出手。 */
function pokemonInsight(input: InsightInput): Insight | null {
  if (!input.encounters) return null;
  const { today } = input;
  const past = input.encounters.filter((e) => e.date < today);
  if (past.length < 10) return null;
  const untouched = past.filter((e) => e.status === "AVAILABLE" && e.attemptsUsed === 0).length;
  if (untouched / past.length < 0.6) return null;

  const from14 = addDays(today, -13);
  const opened14 = new Set(input.encounters.filter((e) => e.date >= from14).map((e) => e.date)).size;
  const tried = past.length - untouched;
  return {
    key: "pokemon",
    tone: input.fled30 >= 2 ? "alert" : "info",
    title: `最近 30 天遇到 ${past.length} 只宝可梦，只出手了 ${tried} 只`,
    detail:
      `过去 14 天他打开图鉴 ${opened14} 天。` +
      (input.fled30 > 0 ? `这 30 天还跑掉了 ${input.fled30} 只（当天挣不到 5 阳光就会跑）。` : "") +
      (input.balance >= 50 ? `他的阳光够买球（余额 ${input.balance}），不是买不起。` : "") +
      "抓宝可梦可能不新鲜了。",
  };
}

/** 三周里排了至少 7 次、一次都没完成。只排了几次的（比如周末任务）样本不够，不算。 */
function isDead(input: InsightInput, templateId: string): boolean {
  const from = addDays(input.today, -21);
  const rows = input.tasks.filter(
    (x) => x.templateId === templateId && x.date >= from && x.date < input.today && !input.excused.has(x.date)
  );
  return rows.length >= 7 && rows.every((x) => x.status !== TaskStatus.DONE);
}

/** 沉睡的任务：三周都没完成过一次。 */
function deadTasksInsight(input: InsightInput): Insight | null {
  const dead = input.templates.filter((t) => isDead(input, t.id));
  if (dead.length === 0) return null;

  const never = dead.filter((t) => t.lastDone === null);
  const names = dead.map((t) => `「${t.title}」`).join("");
  return {
    key: "dead-tasks",
    tone: "info",
    title: `${dead.length} 个任务三周没完成过：${names}`,
    detail:
      (never.length > 0
        ? `其中${never.map((t) => `「${t.title}」`).join("")}从来没完成过。`
        : "") +
      "可能是太难、不想做，或者早就不做了但没停用。它们不扣阳光，但会让他每天的清单看起来永远做不完。" +
      "停用、换个说法、或者降低一点要求，都比放着强。",
    action: { label: "任务模板", href: "/admin/templates" },
  };
}

/**
 * 他最常完成的两件事。
 *
 * 排除沉睡的任务：30 天窗口前面做过几次、后三周一次没做的任务，完成率也能有 30%，
 * 不排除的话同一个任务会同时出现在「三周没完成」和「最常完成」里。
 */
function topTasksInsight(input: InsightInput): Insight | null {
  const from = addDays(input.today, -30);
  const scored = input.templates
    .filter((t) => !isDead(input, t.id))
    .map((t) => {
      const rows = input.tasks.filter(
        (x) => x.templateId === t.id && x.date >= from && x.date < input.today && !input.excused.has(x.date)
      );
      const done = rows.filter((x) => x.status === TaskStatus.DONE).length;
      return { t, due: rows.length, rate: rows.length > 0 ? done / rows.length : 0 };
    })
    .filter((s) => s.due >= 10 && s.rate >= 0.3)
    .sort((a, b) => b.rate - a.rate)
    .slice(0, 2);
  if (scored.length === 0) return null;
  const names = scored.map((s) => `「${s.t.title}」（${pct(s.rate)}）`).join("和");
  return {
    key: "top-tasks",
    tone: "good",
    title: `他最常完成的是${names}`,
    detail: "近 30 天的完成率。想培养新习惯的话，挂在这几件事后面一起做（比如跳完绳就读一页书），比单独排一项容易坚持。",
  };
}

/** 一般几点打卡；顺带看家长批得及不及时。 */
function timingInsight(input: InsightInput): Insight | null {
  const from = addDays(input.today, -60);
  const submitted = input.tasks.filter((t) => t.submittedAt && t.date >= from);
  if (submitted.length < 15) return null;

  const byHour = new Array(24).fill(0);
  for (const t of submitted) byHour[hourInChina(t.submittedAt!)] += 1;
  let bestStart = 0;
  let bestCount = 0;
  for (let h = 0; h < 23; h++) {
    const c = byHour[h] + byHour[h + 1];
    // 平手时挪到「起点那个小时有数据」的窗口：全在 20 点多的话，
    // 19–21 和 20–22 都是满的，但说「19 点」是错的。
    if (c > bestCount || (c === bestCount && c > 0 && byHour[bestStart] === 0)) {
      bestCount = c;
      bestStart = h;
    }
  }
  if (bestCount / submitted.length < 0.6) return null;

  const from30 = addDays(input.today, -30);
  const slow = submitted.filter(
    (t) =>
      t.date >= from30 &&
      t.completedAt &&
      t.completedAt.getTime() - t.submittedAt!.getTime() > 12 * 3600_000
  ).length;
  return {
    key: "timing",
    tone: "info",
    title: `他多半在 ${bestStart}–${bestStart + 2} 点打卡（${bestCount}/${submitted.length} 次）`,
    detail:
      "这个时间前后看一眼待审核，他睡前就能看到阳光到账。" +
      (slow >= 3 ? `最近 30 天有 ${slow} 次隔了半天以上才批——批晚了，他当天看到的就是"白做了"。` : ""),
  };
}

/** 一周里哪天最难。 */
function weekdayInsight(input: InsightInput, days: Map<string, Day>): Insight | null {
  const recent = daysIn(days, input.today, 56, 1);
  const byWd = new Map<number, number[]>();
  for (const d of recent) {
    const wd = new Date(`${d.date}T00:00:00Z`).getUTCDay();
    byWd.set(wd, [...(byWd.get(wd) ?? []), d.earned]);
  }
  const avgs = [...byWd.entries()]
    .filter(([, list]) => list.length >= 4)
    .map(([wd, list]) => ({ wd, avg: list.reduce((s, x) => s + x, 0) / list.length }));
  if (avgs.length < 5) return null;
  avgs.sort((a, b) => a.avg - b.avg);
  const worst = avgs[0];
  const best = avgs[avgs.length - 1];
  if (best.avg - worst.avg < Math.max(4, input.goal * 0.3)) return null;
  return {
    key: "weekday",
    tone: "info",
    title: `周${WEEKDAY[worst.wd]}最难（日均 ${round1(worst.avg)}），周${WEEKDAY[best.wd]}最好（${round1(best.avg)}）`,
    detail: `近 8 周的数据。周${WEEKDAY[worst.wd]}可能课外班多或者太累，那天少排一两项，比天天完不成强。`,
  };
}

const TONE_ORDER: Record<InsightTone, number> = { alert: 0, good: 1, info: 2 };

export function buildInsights(input: InsightInput): { insights: Insight[]; numbers: DashboardNumbers } {
  const days = summarizeDays(input);
  const insights = [
    trendInsight(input, days),
    savingsInsight(input),
    pokemonInsight(input),
    deadTasksInsight(input),
    topTasksInsight(input),
    timingInsight(input),
    weekdayInsight(input, days),
  ].filter((x): x is Insight => x !== null);
  // 稳定排序：同一档里保持上面的先后（趋势 > 阳光 > 宝可梦 > 任务 > 时间）
  insights.sort((a, b) => TONE_ORDER[a.tone] - TONE_ORDER[b.tone]);

  const last7 = daysIn(days, input.today, 7, 1);
  const prev28 = daysIn(days, input.today, 35, 8);
  return {
    insights,
    numbers: {
      avg7: last7.length >= 3 ? round1(avg(last7)) : null,
      avg28: prev28.length >= 7 ? round1(avg(prev28)) : null,
    },
  };
}

