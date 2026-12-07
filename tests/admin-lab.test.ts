import assert from "node:assert/strict"
import { test } from "node:test"
import { readFile } from "node:fs/promises"
import { approveDraft, checkCapacity, editDraft, emptyFields, limits, reportCategories, reportSummary, reviewErrors, semesterOf, statusOf, trashDraft, validDate, validateFile, type Draft } from "../admin-lab/model"
import { extractFields } from "../admin-lab/extract"
import { fields as draftFields } from "../admin-server/validation"
import { publicReport } from "../admin-publication/model"
import { researchFacts } from "../lib/research-metadata"
import { fingerprint } from "../admin-lab/pdf"
import { samplePdf } from "../admin-lab/sample"
import { adminError } from "../admin-lab/errors"

const now = "2026-10-24T00:00:00Z"
function fixture(): Draft {
  return { id: "test", hash: "a".repeat(64), filename: "report.pdf", fileBytes: 100, storedBytes: 200, pages: 3,
    fields: { ...emptyFields(), title: "리포트", company: "인바디", ticker: "041830", date: "2026-10-20", semester: "2026-2", author: "R1", notRated: true },
    evidence: [], warnings: [], revision: 1, approvedRevision: null, approvedAt: null, updatedAt: now, createdAt: now, trashedAt: null }
}
test("admin lab validates actual PDF bytes and rejects misleading files before parsing", async () => {
  const signal = new AbortController().signal
  const a = await fingerprint(samplePdf(0), signal)
  const b = await fingerprint(new File([samplePdf(0)], "renamed.pdf", { type: "application/pdf" }), signal)
  assert.equal(a.hash, b.hash)
  assert.equal(a.hash.length, 64)
  await assert.rejects(fingerprint(new File(["<html>fake pdf</html>"], "fake.pdf", { type: "application/pdf" }), signal), /헤더/)
  assert.throws(() => validateFile({ name: "huge.pdf", size: limits.fileBytes + 1, type: "application/pdf" }), /32 MB/)
  assert.throws(() => validateFile({ name: "bad.html", size: 50, type: "text/html" }), /PDF 파일/)
  assert.throws(() => validateFile({ name: "empty.pdf", size: 0, type: "application/pdf" }), /비어/)
})
test("metadata extraction preserves evidence, leading zero tickers and uncertain fields", () => {
  const result = extractFields("[인바디] 새로운 기회.pdf", ["인바디 (041830)\n발표일: 2026.10.20\n목표주가: 35,000원\n상승여력: 25.5%\n타겟년도: 2027\n작성팀: 리서치 1팀"])
  assert.equal(result.fields.company, "인바디")
  assert.equal(result.fields.ticker, "041830")
  assert.equal(result.fields.date, "2026-10-20")
  assert.equal(result.fields.semester, "") // Do not infer an academic term from an arbitrary month.
  assert.equal(result.fields.targetPrice, "35,000원")
  assert.equal(result.fields.upside, "25.5%")
  assert.equal(result.evidence.find(item => item.field === "date")?.page, 1)
  const ambiguous = extractFields("새 리포트.pdf", ["주가 123456\n매출 041830\n2026.10.20"])
  assert.equal(ambiguous.fields.ticker, "")
  assert.equal(ambiguous.fields.date, "")
  assert.equal(ambiguous.fields.notRated, false) // Missing target is not an explicit rating.
  assert.ok(ambiguous.warnings.length)
})
test("conflicting companies, ratings and impossible dates remain review cases", () => {
  assert.equal(extractFields("[인바디] 분석.pdf", ["HPSP (403870)"]).fields.ticker, "")
  assert.equal(extractFields("산업분석.pdf", ["인바디 (041830)"]).fields.company, "")
  const conflict = extractFields("test.pdf", ["Target price: 50,000 KRW\nNot Rated"])
  assert.equal(conflict.fields.notRated, false)
  assert.ok(conflict.warnings.some(item => item.includes("함께")))
  assert.equal(extractFields("test.pdf", ["Date: 2026-02-31"]).fields.date, "")
  assert.equal(validDate("2026-02-31"), false)
  assert.equal(validDate("2024-02-29"), true)
})
test("fragmented PDF currency values are complete and report headers supply attributed candidates", () => {
  const result = extractFields("original.pdf", ["효성중공업 (298040 KOSPI)\n현재주가 2,679,000 원\n목표주가 4 , 555   , 000   원 으로\n상승\n여력 70 %\nTeam R3"])
  assert.equal(result.fields.targetPrice, "4,555,000   원")
  assert.equal(result.fields.upside, "70%")
  assert.equal(result.fields.author, "리서치 3팀")
  assert.equal(result.fields.title, "original")
  const title = extractFields("inbody-original.pdf", ["Company\nAnalysis 2026.09.27\n인바디 (041830)\n미국 의료시장 침투와 중국 채널 확장, 가정용까지 이어지는 성장\n목표주가 79 , 500 원"])
  assert.equal(title.fields.date, "2026-09-27")
  assert.equal(title.fields.targetPrice, "79,500 원")
  assert.match(title.fields.title, /^\[인바디\] 미국 의료시장/)
  assert.equal(extractFields("test.pdf", ["목표주가 4 , 55 , 000 원"]).fields.targetPrice, "")
  const team = extractFields("test.pdf", ["리서치팀 은 단순히 NAND 공장을 증설할 때 큰 수혜를 받는 섹터보다는\nTeam’s Opinion\nStock Price\nSRS 38th Research Team 1\nBUY"])
  assert.equal(team.fields.author, "SRS 38th Research Team 1")
  assert.equal(extractFields("test.pdf", ["Team's Opinion\nStock Price"]).fields.author, "")
  assert.equal(extractFields("test.pdf", ["리서치팀 은 단순히 NAND 공장을 증설할 때\n리서치팀은 단순히 NAND 공장을 증설할 때"]).fields.author, "")
})
test("approval requires manual review and complete fields; edits invalidate approval", () => {
  const original = fixture()
  assert.deepEqual(reviewErrors(original.fields), [])
  assert.throws(() => approveDraft(original, false, now), /확인/)
  assert.throws(() => approveDraft({ ...original, fields: emptyFields() }, true, now), /제목/)
  const approved = approveDraft(original, true, now)
  assert.equal(statusOf(approved), "입력 승인")
  const edited = editDraft(approved, { ...approved.fields, title: "수정본" }, now)
  assert.equal(statusOf(edited), "검토 대기")
  assert.equal(edited.revision, 2)
  assert.equal(edited.approvedAt, null)
  assert.equal(editDraft(approved, { ...approved.fields }, now), approved)
})
test("Not Rated clears conflicting values and trash/restore never restores old approval", () => {
  const approved = approveDraft(fixture(), true, now)
  const cleaned = editDraft(approved, { ...approved.fields, targetPrice: "50000원", upside: "25%" }, now)
  assert.equal(cleaned.fields.targetPrice, "")
  assert.equal(reportSummary(cleaned.fields), "Not Rated")
  const trash = trashDraft(approved, true, now)
  assert.throws(() => approveDraft(trash, true, now), /복원/)
  assert.equal(statusOf(trash), "휴지통")
  assert.equal(statusOf(trashDraft(trash, false, now)), "검토 대기")
})
test("classification offers the archive's categories; an activity is chosen only when the file or team names it", () => {
  assert.deepEqual([...reportCategories], ["기업분석", "산업분석", "부증련", "UIC", "신입세션", "개인스터디"])
  const category = (filename: string, page = "") => extractFields(filename, [page]).fields.reportType
  assert.equal(category("부증련 - 산일전기.pdf"), "부증련")
  assert.equal(category("산일전기.pdf", "제12회 부증련 리서치 대회"), "부증련")
  assert.equal(category("UIC_삼성생명.pdf"), "UIC")
  assert.equal(category("QUICK_BUILD.pdf", "QUICK 서비스와 SUICA"), "기업분석")
  assert.equal(category("신입세션 2팀.pdf"), "신입세션")
  assert.equal(category("효성중공업.pdf", "효성중공업 (298040)\nTeam N1"), "신입세션")
  assert.equal(category("인바디.pdf", "인바디 (041830)\nTeam R1"), "기업분석")
  assert.equal(category("개인스터디_대덕전자.pdf"), "개인스터디")
  assert.equal(category("반도체 산업분석.pdf"), "산업분석")
  assert.equal(category("심의 한 수_심텍.pdf", "심텍 (KOSDAQ, 222800)"), "기업분석")
  assert.equal(extractFields("부증련 - 산일전기.pdf", [""]).evidence.find(item => item.field === "reportType")?.excerpt, "부증련")
  // An activity report still analyses one company; only an industry report may leave it empty.
  const complete = fixture().fields
  assert.deepEqual(reviewErrors({ ...complete, reportType: "부증련" }), [])
  assert.match(reviewErrors({ ...complete, reportType: "부증련", company: "" }).join(), /기업명/)
  assert.deepEqual(reviewErrors({ ...complete, reportType: "산업분석", company: "", ticker: "" }), [])
  assert.equal(draftFields({ ...complete, reportType: "신입세션" }).reportType, "신입세션")
  assert.throws(() => draftFields({ ...complete, reportType: "정규 세션" }))
  const report = (reportType: typeof complete.reportType) => publicReport({ id: "a".repeat(32), revision: 1, approvedAt: now, filename: "report.pdf", pages: 3, bytes: 100, identity: "b".repeat(64),
    fields: { ...complete, reportType, ...(reportType === "산업분석" ? { company: "", ticker: "" } : {}) } }, 1)
  // Visitors filter by category; the nature of the report stays one of the two original types.
  assert.deepEqual([report("부증련").category, report("부증련").reportType], ["부증련", "기업분석"])
  assert.deepEqual([report("기업분석").category, report("기업분석").reportType], ["기업분석", "기업분석"])
  assert.deepEqual([report("산업분석").category, report("산업분석").reportType], ["산업분석", "산업분석"])
  // The published summary is the line the reviewer approved, in the form the public page reads back.
  const rated = { ...complete, notRated: false, targetYear: "2027", targetPrice: "50,000원", upside: "25.0%" }
  const published = publicReport({ id: "a".repeat(32), revision: 1, approvedAt: now, filename: "report.pdf", pages: 3, bytes: 100, identity: "b".repeat(64), fields: rated }, 1).summary
  assert.equal(published, reportSummary(rated))
  assert.equal(published, "타겟년도: 2027 · Target price: 50,000원 · 상승여력: 25.0%")
  assert.deepEqual(researchFacts(published), { targetYear: "2027", targetPrice: "50,000원", upside: "25.0%", notRated: false })
  assert.deepEqual(researchFacts(reportSummary({ ...rated, notRated: true, targetPrice: "", upside: "" })), { targetYear: "2027", targetPrice: undefined, upside: undefined, notRated: true })
  assert.equal(semesterOf("2026-06-30"), "2026-1"); assert.equal(semesterOf("2026-07-01"), "2026-2")
  assert.equal(semesterOf("2026-01-20"), "2026-1"); assert.equal(semesterOf("2026-02-31"), "")
})
test("capacity counts PDF, cover and trash; cannot exceed storage or record caps", () => {
  const trash = { ...fixture(), storedBytes: limits.totalBytes - 10, trashedAt: now }
  assert.throws(() => checkCapacity([trash], 11), /200 MB/)
  assert.doesNotThrow(() => checkCapacity([trash], 10))
  assert.throws(() => checkCapacity(Array.from({ length: limits.drafts }, fixture), 1), /50개/)
})
test("admin prototype is isolated from deployment, runtime routes and external connections", async () => {
  const config = await readFile(new URL("../admin-lab/vite.config.ts", import.meta.url), "utf8")
  assert.match(config, /envDir: false/)
  assert.match(config, /connect-src 'self' ws:\/\/127\.0\.0\.1:3012 ws:\/\/localhost:3012;/)
  assert.match(config, /host: "127\.0\.0\.1"/)
  const deployment = await readFile(new URL("../scripts/deploy-free.mjs", import.meta.url), "utf8")
  const production = await readFile(new URL("../free/server/worker.ts", import.meta.url), "utf8")
  assert.doesNotMatch(deployment + production, /admin-lab/)
  const script = await readFile(new URL("../scripts/admin-lab.mjs", import.meta.url), "utf8")
  assert.doesNotMatch(script, /wrangler|NOTION_TOKEN|CLOUDFLARE_API_TOKEN/)
})
test("admin module load errors are actionable across Safari and Chromium without masking PDF errors", () => {
  assert.match(adminError(new TypeError("Importing a module script failed.")), /새로고침/)
  assert.match(adminError(new TypeError("Failed to fetch dynamically imported module: /old.js")), /새로고침/)
  assert.equal(adminError(new Error("PDF 구조가 손상됐습니다.")), "PDF 구조가 손상됐습니다.")
})
