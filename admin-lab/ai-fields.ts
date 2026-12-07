import companies from "../data/report-companies.json"
import { companyMatches, normalizeCompany } from "../lib/report-identity"
import { publicReportAuthor } from "../lib/research-metadata"
import { canonicalIndustry } from "../lib/wics"
import { semesterOf, validDate, type Evidence, type Fields } from "./model"

export const aiFields = ["company", "ticker", "title", "date", "industry", "targetYear", "targetPrice", "upside", "author", "notRated"] as const
export type AiField = typeof aiFields[number]
export const aiFieldLabels: Record<AiField, string> = { company: "기업명", ticker: "종목코드", title: "제목", date: "발표일", industry: "업종",
  targetYear: "타겟년도", targetPrice: "목표주가", upside: "상승여력", author: "작성팀", notRated: "Not Rated" }
export type AiCandidate = { field: AiField; value: string; quote: string; page: number }
export const aiTextLimit = 12_000 // UTF-8 bytes across at most three pages.
export const compact = (value: string) => value.normalize("NFKC").replace(/\s+/g, "").toLocaleLowerCase()

// Pattern masking is not anonymization: names, addresses and unusual contacts
// still require the administrator's review in the local transmission preview.
export function maskContacts(value: string) {
  return value.normalize("NFKC")
    .replace(/[\w.+-]+@[\w.-]+\.[A-Za-z]{2,}/g, "[이메일 생략]")
    .replace(/(?<!\d)(?:\+82[ .()-]*(?:0[ .()-]*)?|0)(?:2|[1-9]\d)[ .()-]*\d{3,4}[ .()-]*\d{4}(?!\d)/g, "[연락처 생략]")
    .replace(/(?<![\d+])\+[1-9]\d{0,2}(?:[ .()-]*\d){7,12}(?!\d)/g, "[연락처 생략]")
}

export function aiPages(pages: string[]) {
  let left = aiTextLimit
  const encoder = new TextEncoder()
  return pages.slice(0, 3).map(page => {
    const clean = maskContacts(page)
    let text = ""
    for (const char of clean) { const bytes = encoder.encode(char).length; if (bytes > left) break; text += char; left -= bytes }
    return text
  })
}

// Model output is untrusted: values must have a literal, page-specific quote.
export function validateAiCandidates(raw: unknown, pages: string[]): AiCandidate[] {
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) return []
  const result: AiCandidate[] = []
  for (const field of aiFields) {
    const item = (raw as Record<string, unknown>)[field] as Partial<AiCandidate> | undefined
    if (!item || typeof item.value !== "string" || typeof item.quote !== "string" || !Number.isInteger(item.page)) continue
    let value = item.value.trim(), quote = item.quote.trim()
    const page = Number(item.page), source = compact(pages[page - 1] ?? "")
    if (!value || value.length > (field === "title" ? 140 : 80) || !quote || quote.length > 240 || page < 1 || page > 3 || !source.includes(compact(quote))) continue
    if (field === "date") {
      const match = value.match(/^(20\d{2})[.\/-](\d{1,2})[.\/-](\d{1,2})$/)
      if (!match) continue
      const iso = (year: string, month: string, day: string) => `${year.length === 2 ? "20" : ""}${year}-${month.padStart(2, "0")}-${day.padStart(2, "0")}`
      value = iso(match[1], match[2], match[3])
      // Covers print the date as 2026.11.18, 26.11.18 or 2026년 11월 18일.
      const printed = Array.from(quote.matchAll(/(?<!\d)(20\d{2}|\d{2})\s*(?:[.\/-]|년)\s*(\d{1,2})\s*(?:[.\/-]|월)\s*(\d{1,2})(?!\d)/g), m => iso(m[1], m[2], m[3]))
      if (!validDate(value) || !printed.includes(value)) continue
    } else if (field === "industry") {
      // A classification, not a quotation: the value must be one of the listed industries and the quote must exist.
      const listed = canonicalIndustry(value)
      if (!listed) continue
      value = listed
    } else if (field === "ticker") {
      if (!/^\d{6}$/.test(value) || value === "000000" || !new RegExp(`(?<!\\d)${value}(?!\\d)`).test(compact(quote))) continue
    } else if (field === "targetPrice") {
      const labeled = quote.match(/(?:목표\s*주가|target\s*price)\s*[:：]?\s*(?:₩\s*)?(\d+(?:\s*,\s*\d{3})*)(?![\s,]*\d)/i)?.[1]
      if (!labeled || !/^(?:₩\s*)?\d[\d, ]*(?:원|KRW)?$/i.test(value) || labeled.replace(/\D/g, "") !== value.replace(/\D/g, "")) continue
      const number = Number(value.replace(/\D/g, ""))
      if (!Number.isSafeInteger(number) || number <= 0 || number > 100_000_000) continue
      value = `${number.toLocaleString("en-US")}원`
    } else if (field === "upside") {
      value = value.replace(/\s/g, "")
      const labeled = quote.match(/(?:상승\s*여력|upside)\s*[:：]?\s*([+-]?\d+(?:\s*\.\s*\d+)?\s*%)/i)?.[1]
      if (!labeled || !/^[+-]?\d+(?:\.\d+)?%$/.test(value) || compact(labeled) !== compact(value)) continue
    } else if (field === "targetYear") {
      const labeled = quote.match(/(?:목표\s*연도|타겟\s*(?:연도|년도)|target\s*year)\s*[:：]?\s*(20\d{2})(?!\d)/i)?.[1]
      if (!labeled || labeled !== value) continue
    } else if (field === "notRated") {
      if (compact(value) !== "notrated" || !/not\s*rated/i.test(quote)) continue
      value = "Not Rated"
    } else if (!compact(quote).includes(compact(value))) continue
    if (/[<>\u0000-\u001f]/.test(value)) continue
    result.push({ field, value, quote, page })
  }
  // A six-digit price cannot stand in for a stock code. Require a marked code
  // next to the company in the same source heading, or a known matching pair.
  const company = result.find(c => c.field === "company"), ticker = result.find(c => c.field === "ticker")
  if (company && ticker) {
    const source = compact(pages[company.page - 1] ?? ""), name = compact(company.value), code = ticker.value
    // (222800), (KQ.222800), (KOSDAQ, 222800), (222800 KOSPI), (A222800), or the market name right before the code.
    const market = "(?:ks|kq|kospi|kosdaq|krx|코스피|코스닥)", mark = "[.:,·/|-]?"
    const bracketed = new RegExp(`^[(\\[]${market}?${mark}a?(\\d{6})(?!\\d)${mark}${market}?[)\\]]`), labelled = new RegExp(`^${mark}${market}${mark}a?(\\d{6})(?!\\d)`)
    // The name can appear earlier on the page (a shareholder, a header), so check every occurrence.
    let marked = false
    for (let at = source.indexOf(name); at >= 0 && !marked; at = source.indexOf(name, at + 1)) {
      const heading = source.slice(at + name.length, at + name.length + 50)
      marked = (heading.match(bracketed) ?? heading.match(labelled))?.[1] === code
    }
    const record = companies.find(c => c.ticker === code)
    const known = record && companyMatches(record, company.value)
    if (company.page !== ticker.page || !marked && !known || record && !known) return result.filter(c => !["company", "ticker"].includes(c.field))
  } else return result.filter(c => !["company", "ticker"].includes(c.field))
  return result
}

export function mergeAiFields(base: { fields: Fields; evidence: Evidence[]; warnings: string[] }, candidates: AiCandidate[], filename: string) {
  const fields = { ...base.fields }, evidence = [...base.evidence], warnings = [...base.warnings]
  const fallbackTitle = filename.replace(/\.pdf$/i, "").replace(/_+/g, " ").trim()
  const company = candidates.find(c => c.field === "company"), ticker = candidates.find(c => c.field === "ticker")
  const industryReport = fields.reportType === "산업분석"
  const identityConflict = industryReport || company && fields.company && normalizeCompany(fields.company) !== normalizeCompany(company.value)
    || ticker && fields.ticker && fields.ticker !== ticker.value
  if (identityConflict && !industryReport) warnings.push("AI가 찾은 기업 정보와 기존 입력이 달라 기존 값을 유지했습니다. 원문을 확인해 주세요.")
  let titled = false
  for (const item of candidates) {
    const { field } = item
    let value = item.value
    if (["company", "ticker"].includes(field) && identityConflict) continue
    if (field === "industry") continue // Filled below, after the company table.
    if (field === "notRated") {
      if (fields.targetPrice || candidates.some(c => c.field === "targetPrice")) continue
      fields.notRated = true
      fields.upside = ""
    } else {
      if (["targetPrice", "upside"].includes(field) && fields.notRated) continue
      if (fields[field] && !(field === "title" && fields.title === fallbackTitle)) continue
      if (field === "author") value = publicReportAuthor(value)
      fields[field] = value
      if (field === "title") titled = true
      // A price date stands in when the cover prints no publication date. Say so instead of presenting it as certain.
      if (field === "date" && !/발표|작성|발간|발행|date|research|analysis/i.test(item.quote))
        warnings.push(`발표일을 원문의 ‘${item.quote.slice(0, 40)}’ 표기에서 가져왔습니다. 실제 발표일과 다르면 고쳐 주세요.`)
    }
    evidence.push({ field, source: "AI 추출 · PDF 근거 확인 · 관리자 검토 필요", excerpt: item.quote, page: item.page })
  }
  // Archive titles lead with the company in brackets.
  if (titled && fields.company && !industryReport && !fields.title.startsWith("[")) fields.title = `[${fields.company}] ${fields.title}`.slice(0, 200)
  if (!fields.industry && fields.company && fields.ticker) {
    const record = companies.find(c => c.ticker === fields.ticker && companyMatches(c, fields.company))
    if (record) fields.industry = record.industry
  }
  const industry = candidates.find(c => c.field === "industry")
  if (!fields.industry && industry) {
    fields.industry = industry.value
    evidence.push({ field: "industry", source: "AI 분류 · 원문의 사업 설명 기준 · 관리자 검토 필요", excerpt: industry.quote, page: industry.page })
  }
  // Same signal the rule-based pass uses: a newcomer team (Team N1) files under the newcomer session.
  if (fields.reportType === "기업분석" && /^신입 \d+팀$/.test(fields.author)) {
    fields.reportType = "신입세션"
    evidence.push({ field: "reportType", source: "작성팀 표기 · 확인 필요", excerpt: fields.author })
  }
  if (!fields.semester && validDate(fields.date)) {
    fields.semester = semesterOf(fields.date)
    evidence.push({ field: "semester", source: "발표일 기준 자동 계산 · 확인 필요", excerpt: `${fields.date} → ${fields.semester}` })
  }
  return { fields, evidence: evidence.slice(-40), warnings: warnings.filter(w => !(fields.company && fields.ticker && w.startsWith("분석 대상 기업·종목코드"))
    && !(fields.date && w.startsWith("발표일을 확정")) && !((fields.targetPrice || fields.notRated) && w.startsWith("목표주가를 찾지"))).slice(0, 20) }
}
