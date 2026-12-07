// Accolades are one small settings document: validated when an operator saves
// it, and validated again by the publisher before it becomes static HTML.
export type Award = { title: string; result: string; source?: string; featured?: true }
export type AwardGroup = { year: string; awards: Award[] }
export type Awards = { groups: AwardGroup[] }
export type HomeAward = { year: string; title: string; result: string }

export const awardLimits = { groups: 40, awards: 400, title: 120, result: 160, source: 300, featured: 4, bytes: 128 * 1024 } as const

const control = /[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f]/
function line(value: unknown, label: string, max: number) {
  if (typeof value !== "string" || control.test(value)) throw new Error(`${label} 형식을 확인해 주세요.`)
  const text = value.replace(/\s+/g, " ").trim()
  if (!text) throw new Error(`${label} 입력이 필요합니다.`)
  if (text.length > max) throw new Error(`${label}: ${max}자 이하로 입력해 주세요.`)
  return text
}
function source(value: unknown, label: string) {
  if (value === undefined || value === null || (typeof value === "string" && !value.trim())) return undefined
  if (typeof value !== "string" || value.trim().length > awardLimits.source) throw new Error(`${label}: ${awardLimits.source}자 이하의 주소를 입력해 주세요.`)
  let url: URL
  try { url = new URL(value.trim()) } catch { throw new Error(`${label}: https://로 시작하는 주소를 입력해 주세요.`) }
  if (url.protocol !== "https:" || url.username || url.password) throw new Error(`${label}: https://로 시작하는 주소를 입력해 주세요.`)
  return url.href
}

/** Normalizes and validates. The output is canonical: parsing it again yields identical JSON. */
export function parseAwards(value: unknown): Awards {
  const raw = value && typeof value === "object" ? (value as { groups?: unknown }).groups : undefined
  if (!Array.isArray(raw)) throw new Error("수상 실적 형식을 확인해 주세요.")
  if (raw.length > awardLimits.groups) throw new Error(`연도는 ${awardLimits.groups}개까지 등록할 수 있습니다.`)
  const years = new Set<string>()
  let count = 0, featured = 0
  const groups: AwardGroup[] = []
  for (const group of raw) {
    if (!group || typeof group !== "object") throw new Error("수상 실적 형식을 확인해 주세요.")
    const g = group as { year?: unknown; awards?: unknown }
    const year = String(g.year ?? "").trim()
    if (!/^\d{4}$/.test(year) || Number(year) < 1990 || Number(year) > 2100) throw new Error("연도는 2026처럼 네 자리 숫자로 입력해 주세요.")
    if (years.has(year)) throw new Error(`${year}년이 두 번 등록되어 있습니다. 한 연도로 합쳐 주세요.`)
    years.add(year)
    if (!Array.isArray(g.awards)) throw new Error(`${year}년 수상 목록을 확인해 주세요.`)
    const awards: Award[] = g.awards.map((item, index) => {
      if (!item || typeof item !== "object") throw new Error(`${year}년 ${index + 1}번째 수상을 확인해 주세요.`)
      const a = item as Record<string, unknown>, at = `${year}년 ${index + 1}번째 수상의`
      const link = source(a.source, `${at} 출처 링크`)
      const award: Award = { title: line(a.title, `${at} 대회명`, awardLimits.title), result: line(a.result, `${at} 수상 내역`, awardLimits.result) }
      if (link) award.source = link
      if (a.featured === true) { award.featured = true; featured++ }
      return award
    })
    count += awards.length
    // An emptied year disappears instead of rendering an empty section.
    if (awards.length) groups.push({ year, awards })
  }
  if (count > awardLimits.awards) throw new Error(`수상은 ${awardLimits.awards}건까지 등록할 수 있습니다.`)
  if (featured > awardLimits.featured) throw new Error(`홈 화면에는 최대 ${awardLimits.featured}건까지 표시할 수 있습니다.`)
  groups.sort((a, b) => Number(b.year) - Number(a.year))
  const result = { groups }
  if (new TextEncoder().encode(JSON.stringify(result)).length > awardLimits.bytes) throw new Error("수상 실적이 저장 한도를 넘었습니다. 오래된 항목을 정리해 주세요.")
  return result
}

/** Home cards: operator-selected awards first; free slots take the most recent others. */
export function homeAwards(awards: Awards): HomeAward[] {
  const all = awards.groups.flatMap(group => group.awards.map(award => ({ year: group.year, title: award.title, result: award.result, featured: award.featured === true })))
  return [...all.filter(award => award.featured), ...all.filter(award => !award.featured)]
    .slice(0, awardLimits.featured).map(({ year, title, result }) => ({ year, title, result }))
}

/** Anchors follow the year order of the published page (`/achievements#awards-N`). */
export function awardSearchEntries(awards: Awards) {
  return awards.groups.flatMap((group, index) => group.awards.map(award => ({ title: award.title, text: `${group.year} · ${award.result}`, href: `/achievements#awards-${index}` })))
}
