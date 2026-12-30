import type { ContentItem } from "./content-model"
import { latestResearchEdition } from "./latest-research"

export type HomeReports = { ids: string[] }
export const homeReportLimit = 7

const key = (id: string) => id.replaceAll("-", "")

export function parseHomeReports(value: unknown): HomeReports {
  const ids = (value as HomeReports | null)?.ids
  if (!Array.isArray(ids) || !ids.every(id => typeof id === "string" && /^[a-f0-9]{32}$/.test(id))) throw new Error("메인 리포트 형식을 확인해 주세요.")
  if (new Set(ids).size !== ids.length) throw new Error("같은 리포트를 두 번 고를 수 없습니다.")
  if (ids.length > homeReportLimit) throw new Error(`메인에는 최대 ${homeReportLimit}건까지 고를 수 있습니다.`)
  return { ids: [...ids] }
}

// Only published reports are in the catalog, so a pick that is still private
// (or was withdrawn) stays off the page until it is published. Without any
// visible pick the home page falls back to the latest edition.
export function homeResearch(items: ContentItem[], picks: HomeReports) {
  const byId = new Map(items.filter(item => item.kind === "research").map(item => [key(item.id), item]))
  const picked = picks.ids.flatMap(id => byId.get(id) ?? []).slice(0, homeReportLimit)
  if (!picked.length) return { items: latestResearchEdition(items).slice(0, homeReportLimit), latest: true }
  const newest = [...byId.values()].reduce((max, item) => (item.semester ?? "") > max ? item.semester! : max, "")
  return { items: picked, latest: picked.every(item => (item.semester ?? "") === newest) }
}
