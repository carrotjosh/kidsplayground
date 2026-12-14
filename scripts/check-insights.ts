/**
 * 首页「最近值得留意的」规则自检（lib/insights.ts 的 buildInsights）。
 *
 * 纯函数，不连数据库，几十毫秒跑完。每条规则测两边：该说的时候说，样本不够或不到门槛时闭嘴。
 * 后者更重要——首页说错一句话，比少说一句话伤害大。
 *
 * 用法：npm run check:insights
 */
import { TaskStatus } from "../src/generated/prisma/client";
import { addDays } from "../src/lib/date";
import { buildInsights, type InsightInput } from "../src/lib/insightRules";

let failures = 0;
function expect(what: string, actual: unknown, want: unknown) {
  const ok = JSON.stringify(actual) === JSON.stringify(want);
  if (ok) console.log(`  ✅ ${what}`);
  else {
    failures += 1;
    console.log(`  ❌ ${what} —— 期望 ${JSON.stringify(want)}，实际 ${JSON.stringify(actual)}`);
  }
}

const TODAY = "2026-12-14";
const GOAL = 15;

function base(over: Partial<InsightInput> = {}): InsightInput {
  return {
    today: TODAY,
    goal: GOAL,
    startDate: "2026-09-01",
    tasks: [],
    excused: new Set(),
    templates: [],
    balance: 0,
    net28: 0,
    lastRedemptionAt: null,
    rewards: [],
    encounters: null,
    fled30: 0,
    ...over,
  };
}

/** 往前第 from 天到第 to 天，每天一项 points 分、完成与否由 done 决定 */
function days(from: number, to: number, points: number, done = true, templateId: string | null = null) {
  const rows: InsightInput["tasks"] = [];
  for (let i = from; i >= to; i--) {
    rows.push({
      date: addDays(TODAY, -i),
      status: done ? TaskStatus.DONE : TaskStatus.PENDING,
      points,
      templateId,
      submittedAt: null,
      completedAt: null,
    });
  }
  return rows;
}

const keys = (input: InsightInput) => buildInsights(input).insights.map((i) => i.key);
const find = (input: InsightInput, key: string) => buildInsights(input).insights.find((i) => i.key === key);

console.log("\n【趋势】");
{
  // 基线 20 分（达标线 15 以上），最近 7 天掉到 3 分
  const down = base({ tasks: [...days(35, 8, 20), ...days(7, 1, 3)] });
  const t = find(down, "trend");
  expect("掉了 85% → 报警", t?.tone, "alert");
  expect("标题带两个日均", t?.title.includes("3 阳光") && t?.title.includes("（20）"), true);
  expect("连续 7 天没达标写进说明", t?.detail.includes("连续 7 天没达标"), true);

  expect("涨了 → 夸", find(base({ tasks: [...days(35, 8, 5), ...days(7, 1, 10)] }), "trend")?.tone, "good");
  // 15、10 交替：日均持平，连续达标 / 没达标都只有 1 天
  const alternating = days(35, 1, 0).map((r, i) => ({ ...r, points: i % 2 === 0 ? 15 : 10 }));
  expect("持平且没有连击 → 不说", keys(base({ tasks: alternating })).includes("trend"), false);
  expect("近 7 天只有 3 天数据 → 不比较", keys(base({ tasks: [...days(35, 8, 20), ...days(3, 1, 0)] })).includes("trend"), false);

  // 请假日不算：最近 7 天里把 0 分的那几天全标请假，剩下的照常 10 分 → 不该报警
  const sick = new Set([1, 2, 3].map((i) => addDays(TODAY, -i)));
  const withSick = base({
    tasks: [...days(35, 8, 20), ...days(7, 4, 20), ...days(3, 1, 0)],
    excused: sick,
  });
  expect("请假日的 0 分不拉低日均、不打断连续达标", find(withSick, "trend")?.tone, "good");
  // 对照组：同样的数据不请假，就该报警（证明上面那条不是碰巧过的）
  expect("同样的数据不请假 → 不再是好消息", find(base({ tasks: withSick.tasks }), "trend")?.tone !== "good", true);

  // 一直很低、没有「掉」，但连续两周没达标 → 也要说
  expect("一直低迷连续 14 天没达标 → 报警", find(base({ tasks: days(35, 1, 5) }), "trend")?.title, "已经连续 35 天没达标");
  expect("连续 3 天达标 → 夸", find(base({ tasks: [...days(35, 4, 15), ...days(3, 1, 15)] }), "trend")?.title, "连续 35 天达标");
  // 今天的不算
  expect("今天的 0 分不算进连续没达标", find(base({ tasks: [...days(35, 1, 15), ...days(0, 0, 0)] }), "trend")?.tone, "good");
}

console.log("\n【阳光攒着不花】");
{
  const rewards = [
    { title: "看动画", cost: 15 },
    { title: "玩具车", cost: 450 },
    { title: "去奈尔宝", cost: 1000 },
  ];
  const s = find(
    base({ balance: 540, net28: 200, rewards, lastRedemptionAt: new Date("2026-09-23T04:00:00Z") }),
    "savings"
  );
  expect("82 天没换 → 报警", s?.title, "阳光攒到 540，82 天没换过礼物");
  expect("说出够换的最贵那个", s?.detail.includes("「玩具车」（450）"), true);
  expect("算出到下一个还要几周（(1000-540)/50 = 9.2 → 10）", s?.detail.includes("还要 10 周"), true);
  expect(
    "5 天前刚换过 → 不说",
    keys(base({ balance: 540, rewards, lastRedemptionAt: new Date("2026-12-09T04:00:00Z") })).includes("savings"),
    false
  );
  expect("余额不到 3 天达标线 → 不说", keys(base({ balance: 40, rewards })).includes("savings"), false);
  expect(
    "从来没换过的写法不同",
    find(base({ balance: 540, rewards, startDate: "2026-09-01" }), "savings")?.title,
    "阳光攒到 540，还从来没换过礼物"
  );
  expect("花得比挣得快 → 提醒", find(base({ balance: 20, net28: -80, rewards }), "savings")?.tone, "info");
}

console.log("\n【宝可梦】");
{
  const enc = (n: number, tried: number) =>
    Array.from({ length: n }, (_, i) => ({
      date: addDays(TODAY, -1 - Math.floor(i / 2)),
      status: i < tried ? "CAUGHT" : "AVAILABLE",
      attemptsUsed: i < tried ? 1 : 0,
    }));
  const p = find(base({ encounters: enc(25, 2), fled30: 2, balance: 540 }), "pokemon");
  expect("25 只只出手 2 只 → 说", p?.title, "最近 30 天遇到 25 只宝可梦，只出手了 2 只");
  expect("跑掉 2 只 → 报警", p?.tone, "alert");
  expect("出手一半以上 → 不说", keys(base({ encounters: enc(20, 10) })).includes("pokemon"), false);
  expect("样本不到 10 只 → 不说", keys(base({ encounters: enc(8, 0) })).includes("pokemon"), false);
  expect("没开宝可梦主题 → 不说", keys(base({ encounters: null })).includes("pokemon"), false);
  // 今天还能抓的不算「没出手」
  const todayOnly = [...enc(10, 5), { date: TODAY, status: "AVAILABLE", attemptsUsed: 0 }, { date: TODAY, status: "AVAILABLE", attemptsUsed: 0 }];
  expect("今天的两只不算没出手", keys(base({ encounters: todayOnly })).includes("pokemon"), false);
}

console.log("\n【沉睡的任务 / 最常完成】");
{
  const templates = [
    { id: "sleep", title: "早睡", emoji: null, lastDone: null },
    { id: "write", title: "练字", emoji: null, lastDone: "2026-11-17" },
    { id: "rope", title: "跳绳", emoji: null, lastDone: TODAY },
  ];
  const tasks = [
    ...days(30, 1, 5, false, "sleep"),
    ...days(30, 22, 5, true, "write"),
    ...days(21, 1, 5, false, "write"),
    ...days(30, 1, 5, true, "rope"),
  ];
  const d = find(base({ templates, tasks }), "dead-tasks");
  expect("两个三周没做的", d?.title, "2 个任务三周没完成过：「早睡」「练字」");
  expect("点名从来没做过的", d?.detail.includes("其中「早睡」从来没完成过"), true);
  // 练字 30 天里前 9 天做了（30%），但后三周一次没做 → 不能同时被夸成「最常完成」
  expect("沉睡的任务不进「最常完成」", find(base({ templates, tasks }), "top-tasks")?.title, "他最常完成的是「跳绳」（100%）");

  // 只排了 5 次的不算沉睡（可能是周末任务）
  const weekendOnly = base({
    templates: [{ id: "w", title: "周末大扫除", emoji: null, lastDone: null }],
    tasks: [0, 7, 14].map((i) => ({ ...days(1 + i, 1 + i, 5, false, "w")[0] })),
  });
  expect("排得少的不算沉睡", keys(weekendOnly).includes("dead-tasks"), false);
}

console.log("\n【打卡时间】");
{
  // 北京时间 20:30 = UTC 12:30
  const at = (i: number, utcHour: number) => ({
    ...days(i, i, 5)[0],
    submittedAt: new Date(`${addDays(TODAY, -i)}T${String(utcHour).padStart(2, "0")}:30:00Z`),
    completedAt: new Date(`${addDays(TODAY, -i)}T${String(utcHour).padStart(2, "0")}:40:00Z`),
  });
  const evening = base({ tasks: Array.from({ length: 20 }, (_, i) => at(i + 1, 12)) });
  expect("全在 20 点多 → 说 20–22 点", find(evening, "timing")?.title, "他多半在 20–22 点打卡（20/20 次）");
  const spread = base({ tasks: Array.from({ length: 24 }, (_, i) => at(i + 1, i % 24)) });
  expect("时间分散 → 不说", keys(spread).includes("timing"), false);
  expect("不到 15 次 → 不说", keys(base({ tasks: Array.from({ length: 10 }, (_, i) => at(i + 1, 12)) })).includes("timing"), false);
}

console.log("\n【星期几】");
{
  // 8 周，周三 0 分，其余 15 分
  const tasks = days(56, 1, 15).map((t) =>
    new Date(`${t.date}T00:00:00Z`).getUTCDay() === 3 ? { ...t, status: TaskStatus.PENDING } : t
  );
  expect("周三最难", find(base({ tasks }), "weekday")?.title.startsWith("周三最难"), true);
  expect("每天都一样 → 不说", keys(base({ tasks: days(56, 1, 15) })).includes("weekday"), false);
}

console.log("\n【整体】");
{
  expect("全新账号什么都不说", buildInsights(base()).insights.length, 0);
  expect("全新账号没有日均", buildInsights(base()).numbers, { avg7: null, avg28: null });
  const mixed = buildInsights(
    base({
      tasks: [...days(35, 8, 10), ...days(7, 1, 3)],
      templates: [{ id: "x", title: "跳绳", emoji: null, lastDone: TODAY }],
    })
  ).insights.map((i) => i.tone);
  expect("报警排在最前", mixed[0], "alert");
}

console.log(failures === 0 ? "\n✅ insights 规则全部通过" : `\n❌ ${failures} 项未通过`);
process.exit(failures === 0 ? 0 : 1);
