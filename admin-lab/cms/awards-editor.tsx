import { ArrowDown, ArrowUp, ChevronDown, Plus, Trash2 } from "lucide-react";
import { useEffect, useRef, useState } from "react";
import { awardLimits, parseAwards, type Awards } from "../../lib/awards-model";
import { useConfirmation } from "../confirm";
import { InlineLoading, LoadingState } from "../ui/loading";
import { request } from "./api";
import { Field } from "./field";

type Row = { key: number; title: string; result: string; source: string; featured: boolean };
type Year = { key: number; year: string; awards: Row[] };
type State = { awards: Awards; pending: boolean };

const thisYear = () => new Date(Date.now() + 9 * 3600000).getUTCFullYear();
const plain = (years: Year[]): Awards => ({
  groups: years.map((g) => ({
    year: g.year,
    awards: g.awards.map((a) => ({
      title: a.title,
      result: a.result,
      ...(a.source.trim() ? { source: a.source } : {}),
      ...(a.featured ? { featured: true as const } : {}),
    })),
  })),
});

export function AwardsEditor({
  active,
  onBusy,
  onDirty,
}: {
  active: boolean;
  onBusy: (busy: boolean) => void;
  onDirty: (dirty: boolean) => void;
}) {
  const [years, setYears] = useState<Year[] | null>(null),
    [saved, setSaved] = useState(""),
    [pending, setPending] = useState(false),
    [busy, setBusy] = useState(false),
    [error, setError] = useState(""),
    [done, setDone] = useState(false),
    [attempt, setAttempt] = useState(0),
    [newYear, setNewYear] = useState(String(thisYear())),
    // Years shown in full. Only the newest opens at first, so decades of awards stay scannable.
    [open, setOpen] = useState<Set<string>>(new Set()),
    next = useRef(0),
    focusKey = useRef<number | null>(null),
    confirm = useConfirmation();
  const editable = (awards: Awards): Year[] =>
    awards.groups.map((g) => ({
      key: next.current++,
      year: g.year,
      awards: g.awards.map((a) => ({
        key: next.current++,
        title: a.title,
        result: a.result,
        source: a.source ?? "",
        featured: a.featured === true,
      })),
    }));
  const reveal = (year: string) => setOpen((old) => (old.has(year) ? old : new Set(old).add(year)));
  // A message that names a year ("2024년 2번째 수상의 …") opens it, so the field is on screen.
  const fail = (message: string) => {
    const year = /^(\d{4})년/.exec(message)?.[1];
    if (year) reveal(year);
    setError(message);
  };
  const accept = (state: State) => {
    if (!years) setOpen(new Set(state.awards.groups.slice(0, 1).map((g) => g.year)));
    setYears(editable(state.awards));
    setSaved(JSON.stringify(state.awards));
    setPending(state.pending);
  };
  const dirty = !!years && JSON.stringify(plain(years)) !== saved;
  const featured = years?.reduce((n, g) => n + g.awards.filter((a) => a.featured).length, 0) ?? 0;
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
    void request<State>("/awards")
      .then((state) => live && accept(state))
      .catch((e) => live && setError((e as Error).message));
    return () => {
      live = false;
    };
  }, [attempt]);
  useEffect(() => {
    if (focusKey.current === null) return;
    document.getElementById(`award-${focusKey.current}-title`)?.querySelector("input")?.focus();
    focusKey.current = null;
  });
  const edit = (update: (old: Year[]) => Year[]) => {
    setDone(false);
    setYears((old) => (old ? update(old) : old));
  };
  const editRow = (yearKey: number, rowKey: number, patch: Partial<Row>) =>
    edit((old) =>
      old.map((g) =>
        g.key !== yearKey ? g : { ...g, awards: g.awards.map((a) => (a.key === rowKey ? { ...a, ...patch } : a)) },
      ),
    );
  const addRow = (yearKey: number) => {
    const key = next.current++;
    focusKey.current = key;
    const year = years?.find((g) => g.key === yearKey)?.year;
    if (year) reveal(year);
    edit((old) =>
      old.map((g) =>
        g.key !== yearKey ? g : { ...g, awards: [{ key, title: "", result: "", source: "", featured: false }, ...g.awards] },
      ),
    );
  };
  const move = (yearKey: number, index: number, by: -1 | 1) =>
    edit((old) =>
      old.map((g) => {
        if (g.key !== yearKey) return g;
        const awards = [...g.awards];
        [awards[index], awards[index + by]] = [awards[index + by], awards[index]];
        return { ...g, awards };
      }),
    );
  const addYear = () => {
    const year = newYear.trim();
    if (!/^\d{4}$/.test(year)) return setError("연도는 2026처럼 네 자리 숫자로 입력해 주세요.");
    if (years?.some((g) => g.year === year)) return setError(`${year}년은 이미 목록에 있습니다. 해당 연도에서 수상을 추가해 주세요.`);
    setError("");
    const key = next.current++;
    focusKey.current = key;
    reveal(year);
    edit((old) =>
      [...old, { key: next.current++, year, awards: [{ key, title: "", result: "", source: "", featured: false }] }].sort(
        (a, b) => Number(b.year) - Number(a.year),
      ),
    );
  };
  const removeYear = async (group: Year) => {
    if (group.awards.length && !(await confirm(`수상 ${group.awards.length}건이 함께 빠집니다. 저장해야 사이트에 반영됩니다.`, { title: `${group.year}년을 목록에서 뺄까요?`, acceptLabel: "목록에서 빼기" })))
      return;
    edit((old) => old.filter((g) => g.key !== group.key));
  };
  const save = async () => {
    if (!years) return;
    let value: Awards;
    try {
      value = parseAwards(plain(years));
    } catch (e) {
      fail((e as Error).message);
      return;
    }
    if (!(await confirm(
      active ? "저장하면 다음 게시 작업에서 공식 사이트에 반영됩니다." : "아직 공식 사이트는 바뀌지 않습니다.",
      active ? { title: "홈페이지 수상 실적을 변경할까요?", acceptLabel: "변경" } : { title: "전환할 수상 실적을 저장할까요?", acceptLabel: "저장" },
    ))) return;
    setBusy(true);
    setError("");
    try {
      accept(await request<State>("/awards", "PUT", value));
      setDone(true);
    } catch (e) {
      fail((e as Error).message);
    } finally {
      setBusy(false);
    }
  };
  const total = years?.reduce((n, g) => n + g.awards.length, 0) ?? 0;
  return (
    <>
      <header className="page-heading">
        <div>
          <h1>수상 실적</h1>
          <p>ACCOLADES 페이지·홈 화면·사이트 검색에 표시됩니다. 저장 후 다음 사이트 게시 작업에서 반영됩니다.</p>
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
        pending && !dirty && <p className="field-help awards-pending" role="status">저장한 수상 실적이 사이트 반영을 기다리고 있습니다. 보통 15분 이내에 반영됩니다.</p>
      )}
      {years ? (
        <div className="awards-editor">
        {/* Outside the form: Enter in the year box must not save the list. */}
        <fieldset disabled={busy} className="awards-toolbar">
          <div className="awards-add-year">
            <Field label="연도" type="number" value={newYear} onChange={setNewYear} />
            <button type="button" className="secondary" onClick={addYear}>
              <Plus size={14} />
              연도 추가
            </button>
          </div>
          <p className="field-help">
            총 {total}건 · 홈 화면 표시 {featured}/{awardLimits.featured}
            {featured < awardLimits.featured && " · 남는 자리는 최근 수상으로 채워집니다"}
          </p>
          {years.length > 1 && (
            <button
              type="button"
              className="text-button"
              onClick={() => setOpen(years.every((g) => open.has(g.year)) ? new Set() : new Set(years.map((g) => g.year)))}
            >
              {years.every((g) => open.has(g.year)) ? "모두 접기" : "모두 펼치기"}
            </button>
          )}
        </fieldset>
        <form
          className="awards-list"
          onSubmit={(e) => {
            e.preventDefault();
            void save();
          }}
        >
          {years.length === 0 && <p className="field-help">등록된 수상 실적이 없습니다. 연도를 추가해 주세요.</p>}
          {years.map((group) => (
            <fieldset key={group.key} disabled={busy} className="cms-form awards-year">
              <div className="awards-year-heading cms-section-title">
                <h2>
                  <button
                    type="button"
                    className="awards-year-toggle"
                    aria-expanded={open.has(group.year)}
                    onClick={() =>
                      setOpen((old) => {
                        const next = new Set(old);
                        if (!next.delete(group.year)) next.add(group.year);
                        return next;
                      })
                    }
                  >
                    <ChevronDown size={16} aria-hidden="true" />
                    {group.year}년 <small>{group.awards.length}건</small>
                  </button>
                </h2>
                <span>
                  <button type="button" className="secondary" onClick={() => addRow(group.key)}>
                    <Plus size={14} />
                    수상 추가
                  </button>
                  <button type="button" className="secondary" aria-label={`${group.year}년 삭제`} onClick={() => void removeYear(group)}>
                    <Trash2 size={14} />
                    연도 삭제
                  </button>
                </span>
              </div>
              {open.has(group.year) && group.awards.map((award, index) => {
                const name = `${group.year}년 ${index + 1}번째 수상`;
                return (
                  <div key={award.key} className="cms-edit-block award-row">
                    <header>
                      <strong>{index + 1}</strong>
                      <span>
                        <button type="button" aria-label={`${name} 위로`} disabled={index === 0} onClick={() => move(group.key, index, -1)}>
                          <ArrowUp size={14} />
                        </button>
                        <button
                          type="button"
                          aria-label={`${name} 아래로`}
                          disabled={index === group.awards.length - 1}
                          onClick={() => move(group.key, index, 1)}
                        >
                          <ArrowDown size={14} />
                        </button>
                        <button
                          type="button"
                          aria-label={`${name} 삭제`}
                          onClick={() =>
                            edit((old) => old.map((g) => (g.key !== group.key ? g : { ...g, awards: g.awards.filter((a) => a.key !== award.key) })))
                          }
                        >
                          <Trash2 size={14} />
                        </button>
                      </span>
                    </header>
                    <div className="award-fields">
                      <div id={`award-${award.key}-title`} className="award-title">
                        <Field label="대회명" value={award.title} onChange={(v) => editRow(group.key, award.key, { title: v })} />
                      </div>
                      <Field label="수상 내역" value={award.result} onChange={(v) => editRow(group.key, award.key, { result: v })} hint="예: 대상 · 최우수상" />
                      <Field
                        label="출처 링크 (선택)"
                        type="url"
                        value={award.source}
                        onChange={(v) => editRow(group.key, award.key, { source: v })}
                        hint="https://로 시작하는 공식 소식 주소"
                      />
                      <label className="award-feature">
                        <input
                          type="checkbox"
                          checked={award.featured}
                          disabled={!award.featured && featured >= awardLimits.featured}
                          onChange={(e) => editRow(group.key, award.key, { featured: e.target.checked })}
                        />
                        홈 화면에 표시
                      </label>
                    </div>
                  </div>
                );
              })}
            </fieldset>
          ))}
          <div className="cms-savebar">
            <button className="primary" disabled={busy || !dirty}>
              {busy ? <InlineLoading>저장 중…</InlineLoading> : "수상 실적 저장"}
            </button>
          </div>
        </form>
        </div>
      ) : error ? (
        <button className="secondary" onClick={() => setAttempt((n) => n + 1)}>
          다시 불러오기
        </button>
      ) : (
        <LoadingState label="수상 실적을 불러오는 중…" rows={4} />
      )}
    </>
  );
}
