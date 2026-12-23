/**
 * AI 素材预算控制（纯函数，不依赖 Electron，便于单测——与 sse.ts 同一口径）。
 * ai.ts 只负责请求构造与流式消费，素材的截断 / 省略规则集中在这里。
 */

/** 素材条目（listDailyMaterial 返回结构） */
export interface DailyMaterial {
  date: string
  title: string
  content: string
  workHours: number
  overtimeHours: number
}

/** 单篇素材正文的截断上限（字符）：超长的日报只取开头，保证多篇素材都能进上下文 */
export const PER_DAILY_CAP = 1200
/** 素材正文的总预算（字符）：半年报/年报素材可达几十万字，超预算时省略最早的若干天 */
export const MATERIAL_BUDGET = 60_000

/**
 * 素材预算控制：单篇超长截断（文末加省略标注）；总量超预算时从最早一天起整篇省略
 * （最新一篇无论如何保留，避免素材为空）。返回省略与截断信息供 prompt 说明。
 */
export function capMaterial(
  material: DailyMaterial[],
  budget = MATERIAL_BUDGET,
  perCap = PER_DAILY_CAP
): { kept: DailyMaterial[]; omittedCount: number; anyTruncated: boolean } {
  let anyTruncated = false
  const capped = material.map((m) => {
    if (m.content.length <= perCap) return m
    anyTruncated = true
    return { ...m, content: `${m.content.slice(0, perCap)}\n（……正文过长已截断）` }
  })
  // 从最新往回收，装不下的最早若干天整篇省略
  const keptDesc: DailyMaterial[] = []
  let used = 0
  for (let i = capped.length - 1; i >= 0; i--) {
    const m = capped[i]
    if (used + m.content.length > budget && keptDesc.length > 0) break
    used += m.content.length
    keptDesc.push(m)
  }
  const kept = keptDesc.reverse()
  return { kept, omittedCount: material.length - kept.length, anyTruncated }
}
