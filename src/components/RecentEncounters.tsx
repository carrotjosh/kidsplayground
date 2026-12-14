import Image from "next/image";

import type { RecentEncounterDay } from "@/lib/encounterHistory";
import { MAX_ATTEMPTS_PER_ENCOUNTER } from "@/lib/pokedex";
import { pokemonArtPath } from "@/lib/pokemonArt";
import { RARITY_LABELS } from "@/lib/rarity";

/** 稀有度的底色，和孩子端卡片同一套思路：越稀有越暖 */
const RARITY_TONE = ["", "bg-slate-100 text-slate-600", "bg-sky-100 text-sky-700", "bg-violet-100 text-violet-700", "bg-amber-200 text-amber-800"];

/**
 * 最近几天遇到的宝可梦，家长后台用。只有今天的还能抓（扔球只认今天，见 throwBall），
 * 过去的显示结果。数据和「只读不生成」的理由见 lib/encounterHistory.ts。
 */
export function RecentEncounters({ days }: { days: RecentEncounterDay[] }) {
  return (
    <div className="flex flex-col gap-3">
      {days.map((day) => (
        <div key={day.date} className="flex flex-col gap-2">
          <p className="text-sm">
            <b>{day.label}</b>
            <span className="ml-2 text-xs text-slate-400">{day.date.slice(5)}</span>
            {day.refreshRounds > 0 && (
              <span className="ml-2 text-xs text-slate-400">
                刷新过 {day.refreshRounds} 次，只看得到最后一批和之前抓到的
              </span>
            )}
          </p>
          {day.encounters.length === 0 ? (
            <p className="text-sm text-slate-400">
              {day.isToday
                ? "他今天还没打开图鉴——打开的时候才会出现今天的两只。"
                : "这天没打开图鉴。"}
            </p>
          ) : (
            <div className="flex flex-wrap gap-2">
              {day.encounters.map((e) => (
                <div
                  key={e.id}
                  className={`flex w-36 flex-col items-center gap-1 border-2 p-2 text-center ${
                    day.isToday && e.status === "AVAILABLE" ? "border-nes-black bg-white" : "border-slate-200 bg-slate-50"
                  }`}
                >
                  <Image src={pokemonArtPath(e.speciesId)} alt={e.nameZh} width={64} height={64} unoptimized />
                  <p className="text-sm font-semibold">
                    {e.isShiny && <span title="闪光">✨</span>}
                    {e.nameZh}
                  </p>
                  <span className={`px-1.5 text-xs ${RARITY_TONE[e.rarity] ?? ""}`}>{RARITY_LABELS[e.rarity]}</span>
                  <p className="text-xs">{statusText(e, day.isToday)}</p>
                  <p className="text-xs text-slate-400">
                    {e.ownedCount > 0 ? `已经有 ${e.ownedCount} 只` : e.status === "CAUGHT" ? "" : "还没有这种"}
                  </p>
                </div>
              ))}
            </div>
          )}
        </div>
      ))}
    </div>
  );
}

function statusText(e: RecentEncounterDay["encounters"][number], isToday: boolean) {
  if (e.status === "CAUGHT") return <span className="text-emerald-600">抓到了</span>;
  if (e.status === "FLED") return <span className="text-nes-red">{MAX_ATTEMPTS_PER_ENCOUNTER} 次都没抓到</span>;
  const left = MAX_ATTEMPTS_PER_ENCOUNTER - e.attemptsUsed;
  if (isToday) return <span className="font-semibold text-nes-green">还能抓（剩 {left} 次）</span>;
  return (
    <span className="text-slate-400">{e.attemptsUsed === 0 ? "没出手" : `试了 ${e.attemptsUsed} 次没抓到`}</span>
  );
}
