import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { test } from 'node:test'
import sharp from 'sharp'
import { fileIdentity, chunkBytes, sha256 } from '../admin-cloud/protocol'
import { legacyFields, legacyFilename, moveLegacyReports, type MoveSteps } from '../admin-lab/legacy-move'
import { reviewErrors, type Draft } from '../admin-lab/model'
import { samplePdf } from '../admin-lab/sample'
import { localDatabase } from '../admin-publisher/local-database'
import type { LegacyReport, LegacyReports } from '../cms/legacy-reports'
import type { Entry } from '../cms/model'
import type { ContentItem } from '../lib/content-model'
import { publicationFixture } from './publication-fixture'

const item = (id: string, extra: Partial<ContentItem> = {}) => ({ id, kind: 'research', title: `[시험] 예전 리포트 ${id[0]}`, date: '2025-11-18', editedAt: '2026-10-08T06:18:00.000Z',
  summary: '타겟년도: 2026년 · Target price: 53,900원 · 상승여력: 84.3%', category: '부증련', author: 'SMP', pinned: false, semester: '2025-2', industry: '전기장비', company: '시험',
  ticker: '123456', investmentPoints: [], externalUrl: `https://drive.google.com/file/d/old_drive_file_${id[0]}/view`, attachments: [], displayOrder: 1024, ...extra }) as unknown as ContentItem

test('archived summary lines become complete upload fields', () => {
  const fields = legacyFields(item('a'.repeat(32)))
  assert.deepEqual([fields.targetYear, fields.targetPrice, fields.upside, fields.notRated, fields.reportType], ['2026년', '53,900원', '84.3%', false, '부증련'])
  assert.deepEqual(reviewErrors(fields), [])
  const unrated = legacyFields(item('a'.repeat(32), { summary: 'Not Rated', category: '예전 분류', date: '2025-11-18T00:00:00Z' }))
  assert.deepEqual([unrated.notRated, unrated.targetPrice, unrated.reportType, unrated.date], [true, '', '기업분석', '2025-11-18'])
  assert.deepEqual(reviewErrors(unrated), [])
  // Never guess a rating the archive does not state.
  assert.equal(reviewErrors(legacyFields(item('a'.repeat(32), { summary: '' }))).length, 1)
  assert.equal(legacyFilename('A/B\\C\n'), 'A_B_C_.pdf')
  assert.ok(legacyFilename('가'.repeat(400)).length <= 180)
})

test('old Drive reports are uploaded, attached and queued without changing the public edition', async () => {
  const f = await publicationFixture(), cms = localDatabase(':memory:'), originalFetch = globalThis.fetch
  try {
    for (const file of ['cms/schema.sql', 'cms/budget.sql', 'cloudflare/migrations/0002_free_runtime.sql']) cms.sqlite.exec(readFileSync(file, 'utf8'))
    f.env.CMS_DB = cms.db
    await f.connectDrive()
    const ids = ['a', 'b', 'c', 'd', 'e'].map(c => c.repeat(32)), add = (id: string, revision: number, approved: number, value = item(id)) => {
      const payload = JSON.stringify({ item: value, blocks: [], cover: null })
      cms.sqlite.prepare("INSERT INTO cms_entries(id,kind,draft,approved,revision,approved_revision,updated_at,rank) VALUES(?,'research',?,?,?,?,'today',?)").run(id, payload, payload, revision, approved, ids.indexOf(id))
      cms.sqlite.prepare("INSERT INTO free_content(id,kind,revision,item,search_entry) VALUES(?,'research','1',?,'{}')").run(id, JSON.stringify(value))
    }
    add(ids[0], 3, 3); add(ids[1], 4, 3); add(ids[2], 3, 3); add(ids[3], 3, 3); add(ids[4], 3, 3, item(ids[4], { externalUrl: 'https://example.com/report' }))
    const pdf = new Uint8Array(await samplePdf(0).arrayBuffer()), requested: string[] = []
    globalThis.fetch = (async (input: string) => {
      requested.push(input)
      const id = new URL(input).searchParams.get('id')
      if (id === 'old_drive_file_a') return new Response(pdf, { headers: { 'Content-Type': 'application/octet-stream', 'Content-Length': String(pdf.length) } })
      if (id === 'old_drive_file_c') return new Response('x', { headers: { 'Content-Type': 'application/pdf', 'Content-Length': String(36 * 1024 * 1024) } })
      if (id === 'old_drive_file_d') return new Response(null, { status: 302, headers: { Location: 'https://example.com/elsewhere.pdf' } })
      throw Error('Unexpected destination')
    }) as typeof fetch
    const list = async () => await (await f.call('/api/cms/legacy-reports')).json() as LegacyReports
    const first = await list()
    assert.deepEqual(first.reports.map(r => [r.id[0], r.stage]), [['a', 'move'], ['b', 'edited'], ['c', 'move'], ['d', 'move']])
    assert.deepEqual(first.moved, [])

    const steps: MoveSteps = {
      download: async id => (await f.call(`/api/cms/entry/${id}/legacy-pdf`)).blob(),
      prepare: async file => ({ hash: await fileIdentity(new Uint8Array(await file.arrayBuffer())), pages: 3,
        cover: new Blob([new Uint8Array(await sharp({ create: { width: 50, height: 70, channels: 3, background: 'white' } }).webp().toBuffer())]) }),
      async upload(draft, assets) {
        const bytes = new Uint8Array(await assets.pdf.arrayBuffer()), cover = new Uint8Array(await assets.cover.arrayBuffer())
        const begin = await (await f.call('/api/uploads', 'POST', { ...draft, rawSha256: await sha256(bytes), fileBytes: bytes.length, coverBytes: cover.length })).json()
        if (begin.draft) return begin.draft
        for (const [kind, data] of [['pdf', bytes], ['cover', cover]] as const) for (let offset = 0; offset < data.length; offset += chunkBytes)
          await f.call(`/api/uploads/${begin.id}/${kind}/${offset / chunkBytes}`, 'PUT', data.slice(offset, offset + chunkBytes))
        return (await f.call(`/api/uploads/${begin.id}/finish`, 'POST')).json()
      },
      approveUpload: async (d: Draft) => { await f.call(`/api/drafts/${d.id}`, 'PATCH', { revision: d.revision, command: { type: 'approve', reviewed: true } }) },
      entry: async id => (await f.call(`/api/cms/entry/${id}`)).json(),
      attach: async (id, target) => (await f.call('/api/cms/import-upload', 'POST', { id, target })).json(),
      publish: async () => { throw Error('게시 요청 실패') },
    }
    const interrupted = await moveLegacyReports(first.reports.filter(r => r.stage === 'move'), steps, () => {}, () => false)
    assert.deepEqual(interrupted.completed, [])
    assert.match(interrupted.failures[0].message, /게시 요청 실패/)
    assert.match(interrupted.failures[1].message, /413.*36\.0 MB.*PDF 교체/)
    assert.match(interrupted.failures[2].message, /502/)
    assert.ok(requested.every(url => url.startsWith('https://drive.usercontent.google.com/download?')), 'redirects never leave the allowlist')

    // The PDF is already attached, so a retry only publishes it.
    const second = await list()
    assert.deepEqual(second.reports.map(r => [r.id[0], r.stage]), [['a', 'publish'], ['b', 'edited'], ['c', 'move'], ['d', 'move']])
    const before = requested.length
    const retried = await moveLegacyReports([second.reports[0]], { ...steps, publish: async (id, revision) => (await f.call(`/api/cms/entry/${id}/approve`, 'POST', { revision })).json() }, () => {}, () => false)
    assert.deepEqual(retried, { completed: [ids[0]], failures: [], remaining: [] })
    assert.equal(requested.length, before)
    const entry = await (await f.call(`/api/cms/entry/${ids[0]}`)).json() as Entry, next = entry.draft.item as ContentItem, old = item(ids[0])
    assert.equal(entry.pending, true)
    assert.equal(next.externalUrl, null); assert.equal(next.managedPdf?.identity, await fileIdentity(pdf))
    for (const key of ['title', 'date', 'summary', 'author', 'displayOrder'] as const) assert.deepEqual(next[key], old[key])
    assert.equal(JSON.parse(String(cms.sqlite.prepare('SELECT item FROM free_content WHERE id=?').get(ids[0])?.item)).externalUrl, old.externalUrl, 'visitors keep the old edition until preparation finishes')
    assert.equal((await list()).reports[0].stage, 'pending')

    // After publication the report leaves the list and its former file is named.
    cms.sqlite.prepare('INSERT INTO cms_history VALUES(?,3,?,?)').run(ids[0], JSON.stringify({ item: old }), 'today')
    cms.sqlite.prepare('DELETE FROM cms_jobs').run()
    cms.sqlite.prepare('UPDATE free_content SET item=? WHERE id=?').run(JSON.stringify(next), ids[0])
    const last = await list()
    assert.deepEqual(last.reports.map(r => r.id[0]), ['b', 'c', 'd'])
    assert.deepEqual(last.moved, [{ id: ids[0], title: old.title, url: old.externalUrl }])
    await assert.rejects(f.call(`/api/cms/entry/${ids[0]}/legacy-pdf`), /409/)
    await assert.rejects(f.call(`/api/cms/entry/${ids[4]}/legacy-pdf`), /409/)
  } finally { globalThis.fetch = originalFetch; cms.sqlite.close(); f.sqlite.close() }
})

test('a run stops at limits and transfer failures, and continues past a single unusable PDF', async () => {
  const reports = ['a', 'b', 'c'].map(c => ({ id: c.repeat(32), revision: 1, stage: 'move', item: item(c.repeat(32)) })) as LegacyReport[]
  const steps = (over: Partial<MoveSteps>): MoveSteps => ({ download: async () => new Blob(['%PDF-1.7']), prepare: async () => ({ hash: 'f'.repeat(64), pages: 1, cover: new Blob(['x']) }), upload: async d => ({ ...d, approvedRevision: 1 }),
    approveUpload: async () => {}, entry: async id => ({ id, revision: 1 }) as Entry, attach: async (_, id) => ({ id, revision: 2 }) as Entry, publish: async (id, revision) => ({ id, revision, pending: true }) as Entry, ...over })
  const run = (over: Partial<MoveSteps>, stopped = () => false) => moveLegacyReports(reports, steps(over), () => {}, stopped)
  assert.equal((await run({})).completed.length, 3)
  const damaged = await run({ prepare: async file => { if (file.name.includes(' a')) throw Error('손상'); return { hash: 'f'.repeat(64), pages: 1, cover: new Blob(['x']) } } })
  assert.deepEqual([damaged.completed.length, damaged.failures.length, damaged.remaining.length], [2, 1, 0])
  const limited = await run({ upload: async () => { throw Error('하루 한도') } })
  assert.deepEqual([limited.failures.length, limited.remaining], [1, [reports[1].id, reports[2].id]])
  const signedOut = await run({ download: async () => { throw Object.assign(Error('로그인'), { status: 401 }) } })
  assert.equal(signedOut.remaining.length, 2)
  const edited = await run({ entry: async id => ({ id, revision: 2 }) as Entry })
  assert.equal(edited.failures.length, 3); assert.match(edited.failures[0].message, /수정/)
  let calls = 0
  const stopped = await run({}, () => calls++ > 0)
  assert.deepEqual([stopped.completed.length, stopped.remaining.length], [1, 2])
})

test('a closed tab does not block the next PDF, while an active upload keeps its slot', async () => {
  const f = await publicationFixture()
  try {
    await f.connectDrive()
    const meta = (c: string) => ({ filename: `${c}.pdf`, hash: c.repeat(64), rawSha256: c.repeat(64), fileBytes: chunkBytes * 2, coverBytes: 100, pages: 1, fields: legacyFields(item('a'.repeat(32))), evidence: [], warnings: [] })
    const begin = async (c: string) => (await (await f.call('/api/uploads', 'POST', meta(c))).json()).id as string
    const first = await begin('a')
    await assert.rejects(begin('b'), /409.*3분 뒤/)
    f.tick(2 * 60_000)
    const part = new Uint8Array(chunkBytes).fill(32); part.set(new TextEncoder().encode('%PDF-1.7\n1 0 obj'))
    await f.call(`/api/uploads/${first}/pdf/0`, 'PUT', part)
    f.tick(2 * 60_000)
    await assert.rejects(begin('b'), /409/, 'a part arrived two minutes ago')
    assert.equal(await begin('a'), first, 'the same PDF resumes')
    // The computer slept past the limit: the part is refused, and the same PDF continues.
    f.tick(31 * 60_000)
    await f.login()
    await assert.rejects(f.call(`/api/uploads/${first}/pdf/1`, 'PUT', part), /410/)
    assert.equal(await begin('a'), first)
    assert.equal(f.sqlite.prepare("SELECT count(*) n FROM chunks WHERE kind='pdf'").get()?.n, 1, 'the part already sent is kept')
    f.tick(3 * 60_000 + 1)
    assert.notEqual(await begin('b'), first)
    assert.equal(f.sqlite.prepare('SELECT count(*) n FROM objects').get()?.n, 1)
    assert.equal(f.sqlite.prepare('SELECT count(*) n FROM abandoned_drive_files').get()?.n, 1, 'the partial Drive file is queued for cleanup')
  } finally { f.sqlite.close() }
})
