import { ArrowDown, ArrowUp, Plus, X } from "lucide-react";
import { useEffect, useState } from "react";
import { homeReportLimit } from "../../lib/home-reports";
import { useConfirmation } from "../confirm";
import { InlineLoading, LoadingState } from "../ui/loading";
import { request } from "./api";
import { Field } from "./field";

export type HomeReportOption = { id: string; title: string; date: string; category: string; public: boolean };
type State = { ids: string[]; pending: boolean; reports: HomeReportOption[] };
const pageSize = 20;

export function HomeReportsEditor({
  active,
  onBusy,
  onDirty,
}: {
  active: boolean;
  onBusy: (busy: boolean) => void;
  onDirty: (dirty: boolean) => void;
}) {
  const [state, setState] = useState<State | null>(null),
    [ids, setIds] = useState<string[]>([]),
    [query, setQuery] = useState(""),
    [shown, setShown] = useState(pageSize),
    [busy, setBusy] = useState(false),
    [error, setError] = useState(""),
    [done, setDone] = useState(false),
    [attempt, setAttempt] = useState(0),
    confirm = useConfirmation();
  const accept = (next: State) => {
    setState(next);
    setIds(next.ids);
  };
  const dirty = !!state && ids.join() !== state.ids.join();
  useEffect(() => {
    onBusy(busy);
    return () => onBusy(false);
  }, [busy, onBusy]);
  useEffect(() => {
    onDirty(dirty);
    return () => onDirty(false);
  }, [dirty, onDirty]);
  useEffect(() => {
    let live = true;
    setError("");
    void request<State>("/home-reports")
      .then((next) => live && accept(next))
      .catch((e) => live && setError((e as Error).message));
    return () => {
      live = false;
    };
  }, [attempt]);
  const change = (next: string[]) => {
    setDone(false);
    setIds(next);
  };
  const move = (index: number, by: -1 | 1) => {
    const next = [...ids];
    [next[index], next[index + by]] = [next[index + by], next[index]];
    change(next);
  };
  const save = async () => {
    if (!(await confirm(
      active ? "저장하면 다음 게시 작업에서 공식 사이트에 반영됩니다." : "아직 공식 사이트는 바뀌지 않습니다.",
      { title: ids.length ? `메인에 리포트 ${ids.length}건을 표시할까요?` : "최근 리포트를 자동으로 표시할까요?", acceptLabel: "저장" },
    ))) return;
    setBusy(true);
    setError("");
    try {
      accept(await request<State>("/home-reports", "PUT", { ids }));
      setDone(true);
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setBusy(false);
    }
  };
  const reports = state?.reports ?? [],
    picked = ids.flatMap((id) => reports.find((r) => r.id === id) ?? []),
    needle = query.trim().toLocaleLowerCase(),
    rest = reports.filter((r) => !ids.includes(r.id) && (!needle || `${r.title} ${r.category}`.toLocaleLowerCase().includes(needle))),
    full = ids.length >= homeReportLimit,
    hidden = picked.filter((r) => !r.public).length;
  const detail = (r: HomeReportOption) => (
    <div>
      <strong>{r.title}</strong>
      <small>
        {r.category} · {r.date}
        {!r.public && <em> · 비공개</em>}
      </small>
    </div>
  );
  return (
    <>
      <header className="page-heading">
        <div>
          <h1>메인 리포트</h1>
          <p>홈페이지 첫 화면에 보여줄 리포트를 최대 {homeReportLimit}건까지 고릅니다. 위에 있는 순서대로 표시됩니다.</p>
        </div>
      </header>
      {error && (
        <p className="error-panel" role="alert">
          {error}
        </p>
      )}
      {done ? (
        <p className="success-panel" role="status">저장했습니다. 다음 게시 작업(보통 15분 이내)에서 반영됩니다.</p>
      ) : (
        state?.pending && !dirty && <p className="field-help" role="status">저장한 메인 리포트가 사이트 반영을 기다리고 있습니다. 보통 15분 이내에 반영됩니다.</p>
      )}
      {state ? (
        <div className="home-reports">
          <section aria-labelledby="home-reports-picked">
            <h2 id="home-reports-picked">
              메인에 표시 <small>{ids.length}/{homeReportLimit}</small>
            </h2>
            {picked.length ? (
              <ol>
                {picked.map((r, index) => (
                  <li key={r.id}>
                    <b>{index + 1}</b>
                    {detail(r)}
                    <span>
                      <button type="button" aria-label={`${r.title} 위로`} disabled={busy || index === 0} onClick={() => move(index, -1)}>
                        <ArrowUp size={14} />
                      </button>
                      <button type="button" aria-label={`${r.title} 아래로`} disabled={busy || index === picked.length - 1} onClick={() => move(index, 1)}>
                        <ArrowDown size={14} />
                      </button>
                      <button type="button" aria-label={`${r.title} 메인에서 빼기`} disabled={busy} onClick={() => change(ids.filter((id) => id !== r.id))}>
                        <X size={14} />
                      </button>
                    </span>
                  </li>
                ))}
              </ol>
            ) : (
              <p className="empty-state">고른 리포트가 없습니다. 발표일이 가장 최근인 리포트가 자동으로 표시됩니다.</p>
            )}
            {hidden > 0 && <p className="field-help">비공개 리포트 {hidden}건은 게시한 뒤에 메인에 나타납니다.</p>}
            <div className="cms-savebar">
              <button type="button" className="primary" disabled={busy || !dirty} onClick={() => void save()}>
                {busy ? <InlineLoading>저장 중…</InlineLoading> : "메인 리포트 저장"}
              </button>
            </div>
          </section>
          <section aria-labelledby="home-reports-rest">
            <h2 id="home-reports-rest">
              리포트 목록 <small>{rest.length}건</small>
            </h2>
            <Field
              label="리포트 검색"
              type="search"
              value={query}
              onChange={(v) => {
                setQuery(v);
                setShown(pageSize);
              }}
              hint={full ? `${homeReportLimit}건을 모두 골랐습니다. 바꾸려면 먼저 하나를 빼 주세요.` : "제목이나 분류로 찾습니다. 검토를 마치지 않은 PDF는 목록에 나오지 않습니다."}
            />
            {rest.length ? (
              <ul>
                {rest.slice(0, shown).map((r) => (
                  <li key={r.id}>
                    {detail(r)}
                    <button type="button" aria-label={`${r.title} 메인에 추가`} disabled={busy || full} onClick={() => change([...ids, r.id])}>
                      <Plus size={14} />
                      추가
                    </button>
                  </li>
                ))}
              </ul>
            ) : (
              <p className="empty-state">찾는 리포트가 없습니다.</p>
            )}
            {rest.length > shown && (
              <button type="button" className="text-button" onClick={() => setShown(shown + pageSize)}>
                더 보기
              </button>
            )}
          </section>
        </div>
      ) : error ? (
        <button className="secondary" onClick={() => setAttempt((n) => n + 1)}>
          다시 불러오기
        </button>
      ) : (
        <LoadingState label="리포트를 불러오는 중…" rows={4} />
      )}
    </>
  );
}
