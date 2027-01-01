import type { Assets, Draft, DraftCommand } from "./model"
let csrf = ""
export type Session = { username: string; csrf: string }
export function setApiSession(session: Session | null) { csrf = session?.csrf ?? "" }
export class ApiConnectionError extends Error {
  constructor(message = "서버 연결이 끊겼습니다. 인터넷 연결을 확인하고 다시 시도해 주세요.") { super(message); this.name = "ApiConnectionError" }
}
export class ApiResponseError extends Error {
  constructor(message:string, readonly status:number) { super(message); this.name="ApiResponseError" }
}
// A dropped connection, or a Worker stopped before it could answer, says nothing
// about the request itself. Answers such as 4xx and 502 are final.
export const interrupted = (error: unknown) => error instanceof ApiConnectionError || error instanceof TypeError
  || (error instanceof ApiResponseError && error.status >= 500 && error.status !== 502)
const retryDelays = [1, 3, 8, 20, 40, 60].map(seconds => seconds * 1000)
function pause(ms: number, signal?: AbortSignal) {
  return new Promise<void>((resolve, reject) => {
    signal?.throwIfAborted()
    const abort = () => { clearTimeout(timer); reject(signal?.reason) }
    const timer = setTimeout(() => { signal?.removeEventListener("abort", abort); resolve() }, ms)
    signal?.addEventListener("abort", abort, { once: true })
  })
}
// Only for requests the server treats as the same one when they arrive twice.
// The waits outlast a transfer lease left by a request that was cut off.
export async function retrying<T>(run: () => Promise<T>, options: { signal?: AbortSignal; waiting?: (attempt: number, total: number) => void; attempts?: number } = {}): Promise<T> {
  const { signal, waiting, attempts = retryDelays.length } = options
  for (let attempt = 0; ; attempt++) {
    signal?.throwIfAborted()
    try { return await run() } catch (error) {
      signal?.throwIfAborted()
      if (attempt >= attempts || !interrupted(error)) throw error
      waiting?.(attempt + 1, attempts)
      await pause(retryDelays[attempt], signal)
    }
  }
}
export async function api(path: string, options: RequestInit = {}) {
  const headers = new Headers(options.headers)
  if (options.method && options.method !== "GET") headers.set("X-CSRF-Token", csrf)
  const controller = new AbortController()
  const abort = () => controller.abort(options.signal?.reason)
  const timer = setTimeout(() => controller.abort(new DOMException("Request timed out", "TimeoutError")), 45_000)
  options.signal?.addEventListener("abort", abort, { once: true })
  let response: Response
  try {
    options.signal?.throwIfAborted()
    response = await fetch(`/api${path}`, { ...options, headers, credentials: "same-origin", cache: "no-store", signal: controller.signal })
  } catch (error) {
    options.signal?.throwIfAborted()
    if (controller.signal.aborted) throw new ApiConnectionError("서버 응답 시간이 초과됐습니다. 잠시 후 다시 시도해 주세요.")
    if (error instanceof TypeError) throw new ApiConnectionError()
    throw error
  } finally {
    clearTimeout(timer)
    options.signal?.removeEventListener("abort", abort)
  }
  if (!response.ok) {
    const data = await response.json().catch(() => ({}))
    if (response.status === 401 && !["/login", "/setup"].includes(path)) { setApiSession(null); window.dispatchEvent(new Event("admin-session-expired")) }
    throw new ApiResponseError(data.error ?? "서버에 연결하지 못했습니다.",response.status)
  }
  return response
}
export const listDrafts = async (): Promise<Draft[]> => (await api("/drafts")).json()
export const readCover = async (id: string) => (await api(`/drafts/${encodeURIComponent(id)}/cover`)).blob()
export const readAssets = async (id: string): Promise<Assets> => {
  const [pdf, cover] = await Promise.all([api(`/drafts/${encodeURIComponent(id)}/pdf`).then(r => r.blob()), readCover(id)])
  return { id, pdf, cover }
}
export const insertDraft = async (draft: Draft, assets: Assets, signal?: AbortSignal): Promise<Draft> => {
  const body = new FormData()
  body.set("metadata", JSON.stringify({ filename: draft.filename, fields: draft.fields, evidence: draft.evidence, warnings: draft.warnings }))
  body.set("pdf", assets.pdf, draft.filename); body.set("cover", assets.cover, "cover.webp")
  return (await api("/drafts", { method: "POST", body, signal })).json()
}
export const mutateDraft = async (id: string, revision: number, command: DraftCommand) => {
  await api(`/drafts/${encodeURIComponent(id)}`, { method: "PATCH", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ revision, command }) })
}
