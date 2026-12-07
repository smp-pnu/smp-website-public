import type { ContentItem } from "./content-model"

type ResearchFields = Pick<ContentItem, "title" | "category" | "company" | "reportType" | "activity">

// Team codes stay in the CMS for filing; visitors see a readable attribution.
// Only normalize code-only authors so named contributors remain intact.
export function publicReportAuthor(author: string) {
  const value = author.trim()
  const team = /^(?:SMP\s*[·:–-]?\s*)?([RN])\s*(\d+)$/i.exec(value)
  if (team) return `${team[1].toUpperCase() === "R" ? "리서치" : "신입"} ${team[2]}팀`
  if (!value || /^SMP$/i.test(value)) return "SMP 리서치팀"
  return value
}

export function reportType(item: Pick<ResearchFields, "category" | "reportType">) {
  return item.reportType || (item.category === "산업분석" ? "산업분석" : "기업분석")
}

export function reportActivity(item: Pick<ResearchFields, "category" | "activity">) {
  return item.activity || (["기업분석", "산업분석"].includes(item.category) ? "정규 세션" : item.category)
}

// Older reports already identify the company in square brackets. Keep the full
// editorial title intact, and never treat a semester or an industry as a company.
export function reportCompany(item: ResearchFields) {
  if (item.company) return item.company
  if (reportType(item) === "산업분석") return ""
  const match = item.title.match(/^\[([^\]]+)\]/)?.[1].trim() ?? ""
  return /^\d{4}[-–.]\s?[12]$/.test(match) ? "" : match
}

export function researchFacts(summary: string) {
  // A middle dot can be part of a value (e.g. 2015·2016년). Only a
  // space-delimited dot separates the summary's fields.
  const parts = summary.split(/\s+·\s+|\n/)
  const find = (label: string) =>
    summary.match(new RegExp(`(?:${label})\\s*[:：]\\s*([^\\n]+?)(?=\\s+·\\s+|$|\\n)`, "i"))?.[1].trim()
    // The admin wrote "목표년도 2027 · 목표주가 79,500원" without colons for a
    // while. Read those too, but only a field that opens with a figure.
    ?? parts.map(part => part.match(new RegExp(`^\\s*(?:${label})\\s+([+-]?\\d.*)$`, "i"))?.[1].trim()).find(Boolean)
  const targetYear = find("(?:타겟|목표)\\s*[년연]도")
  const targetPrice = find("target\\s*price|목표\\s*주가")
  const upside = find("상승\\s*여력")
  const notRated = /\bnot\s+rated\b/i.test(summary)
  return { targetYear, targetPrice: notRated ? undefined : targetPrice, upside: notRated ? undefined : upside, notRated }
}

export function relatedResearch(item: ContentItem, items: ContentItem[], limit = 3) {
  const candidates = items.filter(other => other.kind === "research" && other.id !== item.id)
  const company = reportCompany(item).toLocaleLowerCase()
  const groups = [
    { label: "같은 기업의 리포트", items: company ? candidates.filter(other => reportCompany(other).toLocaleLowerCase() === company) : [] },
    { label: "같은 업종의 리포트", items: item.industry ? candidates.filter(other => other.industry === item.industry) : [] },
    { label: "같은 학기의 리포트", items: item.semester ? candidates.filter(other => other.semester === item.semester) : [] },
  ]
  const group = groups.find(group => group.items.length)
  return group ? { label: group.label, items: group.items.slice(0, limit) } : null
}
