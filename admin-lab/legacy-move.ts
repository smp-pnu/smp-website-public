import type { Entry } from '../cms/model'
import type { LegacyReport } from '../cms/legacy-reports'
import type { ContentItem } from '../lib/content-model'
import { emptyFields, reportCategories, type Assets, type Draft, type Fields, type ReportCategory } from './model'

export const legacyBatch = 20
export type MoveSteps = {
  download(id: string): Promise<Blob>
  prepare(file: File): Promise<{ hash: string; pages: number; cover: Blob }>
  upload(draft: Draft, assets: Assets, progress: (step: string) => void): Promise<Draft>
  approveUpload(draft: Draft): Promise<void>
  entry(id: string): Promise<Entry>
  attach(upload: string, target: string): Promise<Entry>
  publish(id: string, revision: number): Promise<Entry>
}
export type MoveResult = { completed: string[]; failures: { id: string; title: string; message: string }[]; remaining: string[] }

// The archive kept the target year, price and upside in one summary line.
export function legacyFields(item: ContentItem): Fields {
  const summary = item.summary ?? '', find = (label: string) => summary.split(' · ').find(part => part.startsWith(label))?.slice(label.length).trim() ?? ''
  const targetPrice = find('Target price:'), category = item.category as ReportCategory
  return { ...emptyFields(), title: item.title.slice(0, 200), company: item.company ?? '', ticker: item.ticker ?? '', date: item.date.slice(0, 10),
    semester: item.semester ?? '', author: item.author ?? '', industry: item.industry ?? '',
    reportType: reportCategories.includes(category) ? category : '기업분석',
    targetYear: find('타겟년도:'), targetPrice, upside: targetPrice ? find('상승여력:') : '', notRated: /(^| · )Not Rated( · |$)/.test(summary) }
}
export const legacyFilename = (title: string) => `${title.normalize('NFC').replace(/[\\/\u0000-\u001f\u007f]/g, '_').slice(0, 170).trim()}.pdf`

class MoveStop extends Error {}
const unavailable = (error: unknown) => {
  const { name, status } = error as { name?: string; status?: number }
  return name === 'ApiConnectionError' || status === 401 || status === 429 || status === 503
}

async function moveOne(report: LegacyReport, steps: MoveSteps, progress: (step: string) => void) {
  let revision = report.revision
  if (report.stage === 'move') {
    progress('예전 PDF를 내려받는 중')
    const filename = legacyFilename(report.item.title), pdf = new File([await steps.download(report.id)], filename, { type: 'application/pdf' })
    progress('PDF를 확인하는 중')
    // A computer that wakes from sleep reports the elapsed time limit at once.
    const { hash, pages, cover } = await steps.prepare(pdf).catch(() => steps.prepare(pdf)), now = new Date().toISOString()
    let draft: Draft = { id: crypto.randomUUID(), hash, filename, fileBytes: pdf.size, storedBytes: pdf.size + cover.size, pages, fields: legacyFields(report.item),
      evidence: [], warnings: [], revision: 1, approvedRevision: null, approvedAt: null, updatedAt: now, createdAt: now, trashedAt: null }
    // An unfinished transfer keeps the only upload slot so that a retry resumes
    // it. Going on to another report would fail until that slot expires.
    try { draft = await steps.upload(draft, { id: draft.id, pdf, cover }, progress) }
    catch (error) { throw new MoveStop((error as Error).message) }
    if (draft.trashedAt) throw Error('같은 PDF가 ‘등록을 취소한 PDF’에 있습니다. 먼저 복원해 주세요.')
    progress('리포트에 연결하는 중')
    if (draft.approvedRevision !== draft.revision) await steps.approveUpload(draft)
    if ((await steps.entry(report.id)).revision !== report.revision) throw Error('옮기는 동안 리포트가 수정됐습니다. 목록을 새로고침해 주세요.')
    revision = (await steps.attach(draft.id, report.id)).revision
  }
  progress('게시를 요청하는 중')
  const entry = await steps.publish(report.id, revision)
  if (!entry.pending && entry.approvedRevision !== revision) throw Error('게시 요청 결과를 확인하지 못했습니다. 목록을 새로고침해 주세요.')
}

// One at a time: the store accepts a single unfinished upload, and a stopped run
// leaves every untouched report exactly as it was published.
export async function moveLegacyReports(reports: LegacyReport[], steps: MoveSteps, progress: (index: number, step: string) => void, stopped: () => boolean): Promise<MoveResult> {
  const result: MoveResult = { completed: [], failures: [], remaining: [] }
  let index = 0
  for (; index < reports.length && !stopped(); index++) {
    const report = reports[index]
    try {
      await moveOne(report, steps, step => progress(index, step))
      result.completed.push(report.id)
    } catch (error) {
      result.failures.push({ id: report.id, title: report.item.title, message: (error as Error).message })
      if (error instanceof MoveStop || unavailable(error)) { index++; break }
    }
  }
  result.remaining = reports.slice(index).map(report => report.id)
  return result
}
