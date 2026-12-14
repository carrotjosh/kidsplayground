import Link from "next/link";

import type { Insight } from "@/lib/insights";

const TONE = {
  alert: { icon: "⚠️", box: "border-nes-red bg-red-50" },
  good: { icon: "👍", box: "border-nes-green bg-emerald-50" },
  info: { icon: "💡", box: "border-slate-300 bg-white" },
} as const;

/** 首页的「最近值得留意的」。规则和门槛在 lib/insights.ts。 */
export function InsightList({ insights, enoughData }: { insights: Insight[]; enoughData: boolean }) {
  if (insights.length === 0) {
    return (
      <p className="pixel-card bg-white p-4 text-sm text-slate-500">
        {enoughData
          ? "最近一切平稳，没有特别要留意的。"
          : "数据还不够。打卡满两周以后，这里会自动写出他最近的状态和变化。"}
      </p>
    );
  }
  return (
    <ul className="flex flex-col gap-3">
      {insights.map((i) => (
        <li key={i.key} className={`flex flex-col gap-1 border-2 p-4 ${TONE[i.tone].box}`}>
          <p className="font-semibold">
            <span className="mr-1">{TONE[i.tone].icon}</span>
            {i.title}
          </p>
          <p className="text-sm text-slate-600">{i.detail}</p>
          {i.action && (
            <Link href={i.action.href} className="self-start text-sm text-slate-500 underline hover:text-slate-800">
              {i.action.label} →
            </Link>
          )}
        </li>
      ))}
    </ul>
  );
}
