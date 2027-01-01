import { useEffect, useRef, useState } from 'react'
import type { Entry } from '../../cms/model'
import type { LegacyReport, LegacyReports, LegacyStage } from '../../cms/legacy-reports'
import { insertDraft, mutateDraft } from '../cloud-storage'
import { useConfirmation } from '../confirm'
import { legacyBatch, moveLegacyReports, type MoveResult, type MoveSteps } from '../legacy-move'
import { analyzePdf, fingerprint } from '../pdf'
import { api, retrying } from '../server-storage'
import { InlineLoading } from '../ui/loading'
import { request } from './api'

const labels: Record<LegacyStage, string> = { move: '', publish: 'PDF 옮김 · 게시 필요', edited: '게시하지 않은 수정이 있음', pending: '게시 준비 중', failed: '게시 준비 실패 · 리포트에서 확인' }
const selectable = (r: LegacyReport) => r.stage === 'move' || r.stage === 'publish'
const steps: MoveSteps = {
  download: id => retrying(async () => {
    const response = await api(`/cms/entry/${id}/legacy-pdf`)
    let timer: ReturnType<typeof setTimeout> | undefined
    try {
      return await Promise.race([response.blob(), new Promise<never>((_, reject) => { timer = setTimeout(() => reject(Error('예전 PDF를 3분 안에 내려받지 못했습니다. 다시 시도해 주세요.')), 180_000) })])
    } finally { clearTimeout(timer) }
  }),
  async prepare(file) {
    const signal = new AbortController().signal, { bytes, hash } = await fingerprint(file, signal)
    const { pages, cover } = await analyzePdf(file.name, bytes, signal, () => {})
    return { hash, pages, cover }
  },
  upload: (draft, assets, progress) => insertDraft(draft, assets, undefined, progress),
  approveUpload: draft => retrying(() => mutateDraft(draft.id, draft.revision, { type: 'approve', reviewed: true })),
  entry: id => retrying(() => request<Entry>(`/entry/${id}`)),
  attach: (id, target) => retrying(() => request<Entry>('/import-upload', 'POST', { id, target })),
  publish: (id, revision) => retrying(() => request<Entry>(`/entry/${id}/approve`, 'POST', { revision })),
}

// Keeps the screen on while this tab is in front. The browser drops the lock when
// the tab is hidden, so take it again on return. Moving works without it too.
function keepAwake() {
  let lock: WakeLockSentinel | undefined, done = false
  const take = () => {
    if (!done && document.visibilityState === 'visible') void navigator.wakeLock?.request('screen')
      .then(next => { if (done) void next.release(); else lock = next }).catch(() => {})
  }
  take()
  document.addEventListener('visibilitychange', take)
  return () => { done = true; document.removeEventListener('visibilitychange', take); void lock?.release().catch(() => {}) }
}

export function LegacyMovePanel({ disabled, onBusy, onDone }: { disabled: boolean; onBusy: (busy: boolean) => void; onDone: () => void }) {
  const confirm = useConfirmation(), stop = useRef(false), running = useRef(false)
  const [data, setData] = useState<LegacyReports | null>(null), [checked, setChecked] = useState<string[]>([]), [error, setError] = useState('')
  const [progress, setProgress] = useState(''), [stopping, setStopping] = useState(false), [result, setResult] = useState<MoveResult | null>(null)
  const load = async (keep?: string[]) => {
    try {
      const next: LegacyReports = await request('/legacy-reports')
      setData(next); setError('')
      setChecked(next.reports.filter(r => selectable(r) && (keep ? keep.includes(r.id) : r.stage === 'move')).slice(0, legacyBatch).map(r => r.id))
    } catch (e) { setError((e as Error).message) }
  }
  useEffect(() => { void load() }, [])
  if (!data) return error ? <p className="field-help" role="alert">예전 리포트 목록을 불러오지 못했습니다. {error} <button className="text-button" onClick={() => void load()}>다시 확인</button></p> : null
  if (!data.reports.length && !data.moved.length) return null
  const busy = !!progress, targets = data.reports.filter(r => checked.includes(r.id) && selectable(r))
  const move = async () => {
    if (running.current || !targets.length) return
    running.current = true
    let release = () => {}
    try {
      if (!await confirm('예전 Drive PDF를 비공개 저장소로 옮기고 다시 게시합니다. 제목·날짜·순서와 페이지 주소는 그대로이고, 게시용 PDF에서는 휴대전화 번호를 지웁니다. 준비가 끝날 때까지는 지금 공개본이 유지됩니다. 끝날 때까지 이 창을 닫거나 노트북을 덮지 마세요.',
        { title: `${targets.length}개를 옮기고 게시할까요?`, acceptLabel: `${targets.length}개 옮기기`, preview: targets.map(r => r.item.title).join('\n'), previewLabel: '옮길 리포트 목록' })) return
      stop.current = false; setStopping(false); setResult(null); onBusy(true); release = keepAwake()
      const done = await moveLegacyReports(targets, steps, (index, step) => setProgress(`${index + 1}/${targets.length} · ${targets[index].item.title} · ${step}`), () => stop.current)
      setResult(done)
      await load([...done.failures.map(f => f.id), ...done.remaining])
      onDone()
    } finally { release(); running.current = false; setProgress(''); onBusy(false) }
  }
  return <section className="upload-pending legacy-move"><details>
    <summary>예전 Drive 리포트 한 번에 옮기기 · {data.reports.length}개</summary>
    <p className="field-help">공개 Drive 링크로 연결된 리포트를 등록 방식으로 바꿉니다. 옮긴 리포트는 휴대전화 번호를 지운 PDF로 다시 게시됩니다. 한 번에 {legacyBatch}개까지, 새 원본과 게시 준비는 하루 {legacyBatch}개까지 처리합니다.</p>
    {error && <p role="alert" className="error-panel">{error}</p>}
    {progress && <div className="upload-progress"><InlineLoading>{progress}</InlineLoading><button disabled={stopping} onClick={() => { stop.current = true; setStopping(true) }}>{stopping ? '이 리포트까지 옮기고 멈춥니다' : '멈추기'}</button></div>}
    {result && <div role="status" className={result.failures.length ? 'error-panel' : 'success-panel'}>
      <p>{result.completed.length}개를 옮기고 게시를 요청했습니다. 준비가 끝나는 순서대로 공개됩니다.{result.remaining.length > 0 && ` ${result.remaining.length}개는 아직 옮기지 않았습니다.`}</p>
      {result.failures.map(f => <p key={f.id}><strong>{f.title}</strong> — {f.message}</p>)}
    </div>}
    {data.reports.length > 0 && <>
      <div className="cms-actions"><button className="primary" disabled={busy || disabled || !targets.length} onClick={() => void move()}>선택한 {targets.length}개 옮기고 게시</button><button disabled={busy} onClick={() => setChecked([])}>선택 해제</button><button disabled={busy} onClick={() => { setResult(null); void load() }}>목록 새로고침</button></div>
      <ul>{data.reports.map(r => <li key={r.id}><label className="check-row"><input type="checkbox" checked={checked.includes(r.id)} disabled={busy || !selectable(r) || (!checked.includes(r.id) && checked.length >= legacyBatch)}
        onChange={e => setChecked(e.target.checked ? [...checked, r.id] : checked.filter(id => id !== r.id))}/><span><strong>{r.item.title}</strong><small>{[r.item.date.slice(0, 10), labels[r.stage]].filter(Boolean).join(' · ')}</small></span></label></li>)}</ul>
    </>}
    {data.moved.length > 0 && <details><summary>공유를 꺼야 할 예전 원본 · {data.moved.length}개</summary><p className="field-help">옮긴 뒤에도 예전 Drive 파일은 링크를 아는 사람이 열 수 있습니다. 파일을 열어 공유를 ‘제한됨’으로 바꿔 주세요. 이미 바꾼 파일도 이 목록에는 남습니다.</p>
      <ul>{data.moved.map(m => <li key={m.url}><a href={m.url} target="_blank" rel="noopener noreferrer">{m.title}</a></li>)}</ul></details>}
  </details></section>
}
