import type { Database } from '../cloudflare/bindings'
import type { ContentItem } from '../lib/content-model'
import { driveDownloadUrl, isAllowedPdfUrl } from '../lib/pdf-source'
import { limits, sizeLabel } from '../admin-lab/model'
import { HttpError } from '../admin-server/validation'
import { cmsLimits, type Entry } from './model'

// Reports published before uploads existed still stream a publicly shared Drive
// file. `move` can be uploaded now; `publish` was uploaded but not published yet.
export type LegacyStage = 'move' | 'publish' | 'edited' | 'pending' | 'failed'
export type LegacyReport = { id: string; revision: number; stage: LegacyStage; item: ContentItem }
export type LegacyReports = { reports: LegacyReport[]; moved: { id: string; title: string; url: string }[] }

export async function legacyReports(db: Database): Promise<LegacyReports> {
  const [live, moved] = await Promise.all([
    db.prepare(`SELECT e.id,e.revision,e.approved_revision AS approved,json_extract(e.draft,'$.item') AS item,
      json_extract(e.draft,'$.upload.id') IS NOT NULL AS uploaded,j.id IS NOT NULL AS pending,
      j.error IS NOT NULL OR (j.attempts>=3 AND j.lease_until<CAST(strftime('%s','now') AS INTEGER)*1000) AS failed
      FROM cms_entries e JOIN free_content c ON c.id=e.id AND c.kind='research' LEFT JOIN cms_jobs j ON j.id=e.id
      WHERE e.kind='research' AND e.trashed_at IS NULL AND e.approved_revision IS NOT NULL
      AND instr(json_extract(c.item,'$.externalUrl'),'https://drive.google.com/')=1
      AND NOT EXISTS(SELECT 1 FROM cms_pdf_aliases a WHERE instr(json_extract(c.item,'$.externalUrl'),a.source_id)>0)
      ORDER BY e.rank,e.id LIMIT ?`).bind(cmsLimits.entries)
      .all<{ id: string; revision: number; approved: number; item: string; uploaded: number; pending: number; failed: number }>(),
    // Moving a report does not change who can open its former Drive file.
    db.prepare(`SELECT DISTINCT e.id,json_extract(c.item,'$.title') AS title,json_extract(h.payload,'$.item.externalUrl') AS url
      FROM cms_history h JOIN cms_entries e ON e.id=h.id JOIN free_content c ON c.id=e.id AND c.kind='research'
      WHERE json_extract(c.item,'$.managedPdf.identity') IS NOT NULL
      AND instr(json_extract(h.payload,'$.item.externalUrl'),'https://drive.google.com/')=1 ORDER BY e.rank,e.id LIMIT ?`)
      .bind(cmsLimits.entries).all<{ id: string; title: string; url: string }>(),
  ])
  return {
    reports: live.results.map(r => ({ id: r.id, revision: r.revision, item: JSON.parse(r.item) as ContentItem,
      stage: r.failed ? 'failed' : r.pending ? 'pending' : r.uploaded ? 'publish' : r.approved !== r.revision ? 'edited' : 'move' })),
    moved: moved.results,
  }
}

// Streams only the file already linked from this published report. The caller
// names a report, never a URL, and every redirect must stay on the allowlist.
export async function legacyPdf(entry: Entry): Promise<Response> {
  const item = entry.draft.item as ContentItem
  let url = entry.kind === 'research' && !entry.trashedAt && entry.approvedRevision !== null && item.externalUrl
    ? driveDownloadUrl(item.externalUrl) : null
  if (!url) throw new HttpError(409, '예전 Drive PDF가 연결된 공개 리포트가 아닙니다. 목록을 새로고침해 주세요.')
  for (let redirects = 0; redirects <= 3; redirects++) {
    if (!isAllowedPdfUrl(url)) break
    const upstream: Response = await fetch(url, { redirect: 'manual', headers: { 'Accept-Encoding': 'identity' }, signal: AbortSignal.timeout(180_000) })
    const location = upstream.headers.get('location')
    if (upstream.status >= 300 && upstream.status < 400 && location) {
      await upstream.body?.cancel()
      url = new URL(location, url).href
      continue
    }
    const bytes = Number(upstream.headers.get('content-length')),
      type = upstream.headers.get('content-type')?.split(';')[0].trim().toLowerCase() ?? ''
    // Drive answers a missing or restricted file with an HTML page and status 200.
    if (upstream.status !== 200 || !upstream.body || !['application/pdf', 'application/octet-stream'].includes(type)) {
      await upstream.body?.cancel()
      break
    }
    if (bytes > limits.fileBytes) {
      await upstream.body.cancel()
      throw new HttpError(413, `PDF가 ${sizeLabel(bytes)}로 한 개당 32 MB 한도를 넘습니다. 용량을 줄인 파일을 리포트 편집의 ‘PDF 교체’로 올려 주세요.`)
    }
    return new Response(upstream.body, { headers: { 'Content-Type': 'application/octet-stream', 'Content-Security-Policy': 'sandbox' } })
  }
  throw new HttpError(502, '예전 Drive PDF를 내려받지 못했습니다. 원본의 공유 상태를 확인한 뒤 다시 시도해 주세요.')
}
