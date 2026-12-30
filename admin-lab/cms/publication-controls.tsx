import type { Entry } from "../../cms/model";
import { InlineLoading } from "../ui/loading";
import { publicationErrorText } from "../../lib/publication-errors";

export function publicationState(entry: Entry, dirty: boolean, busy = false, invalid = false) {
  const current = entry.approvedRevision === entry.revision && !entry.error;
  return {
    saveDisabled: busy || !dirty || !!entry.trashedAt || invalid,
    publishDisabled: busy || dirty || !!entry.trashedAt || invalid ||
      (entry.pending && !entry.error) || current,
    // State belongs in the badge; the button always describes an action.
    label: !dirty && entry.error ? "다시 게시" : !dirty && entry.pending ? "게시 준비 중" : entry.approvedRevision ? "변경사항 게시" : "게시",
  };
}

export function PublicationButtons({ entry, dirty, busy, invalid = false, onSave, onPublish }: {
  entry: Entry; dirty: boolean; busy: boolean; invalid?: boolean;
  onSave: () => void; onPublish: () => void;
}) {
  const state = publicationState(entry, dirty, busy, invalid);
  return <>
    <button disabled={state.saveDisabled} onClick={onSave}>초안 저장</button>
    <button className="primary" disabled={state.publishDisabled} onClick={onPublish}>
      {entry.pending && !entry.error && !dirty ? <InlineLoading>{state.label}</InlineLoading> : state.label}
    </button>
  </>;
}

export function PublicationFeedback({ entry }: { entry: Entry }) {
  if (entry.error) return <p className="error-panel" role="alert">
    {publicationErrorText(entry.error)}{entry.approvedRevision ? " 기존 공개본은 유지됩니다." : ""}
  </p>;
  if (!entry.pending) return null;
  return <p className="publication-note" role="status">
    <strong>공식 사이트 게시를 준비하고 있습니다.</strong>
    작업은 보통 1~2분 안에 시작합니다. 이미 준비된 PDF는 바로 공개되고, 새 PDF는 전체 페이지를 만드느라 한 건에 3분 정도 걸립니다. 여러 건이면 준비된 것부터 차례로 공개됩니다. 이 화면을 닫아도 계속 진행되며, 끝나면 자동으로 공개됩니다.
    {entry.approvedRevision ? " 그동안 기존 공개본은 유지됩니다." : " 아직 공식 사이트에는 표시되지 않습니다."}
  </p>;
}
