import { useEffect, useRef, useState, type ReactNode } from "react";
import {
  FileText,
  KeyRound,
  ExternalLink,
  LogOut,
  Megaphone,
  HardDrive,
  Users,
  Calendar,
  LayoutTemplate,
  Trophy,
  Upload,
  LayoutDashboard,
  Menu,
  X,
} from "lucide-react";
import { cloudMode, serverMode } from "./mode";
import { limits, sizeLabel } from "./model";
import { AdminBrand } from "./admin-brand";

type Props = {
  children: ReactNode;
  viewKey?: string;
  embedded?: boolean;
  active:
    | "reports"
    | "security"
    | "notices"
    | "storage"
    | "members"
    | "recruitment"
    | "awards"
    | "home-reports"
    | "dashboard"
    | "upload";
  onDashboard?: () => void;
  cmsEnabled?: boolean;
  cmsActive?: boolean;
  onMembers?: () => void;
  onRecruitment?: () => void;
  onAwards?: () => void;
  onHomeReports?: () => void;
  onUpload?: () => void;
  onReports?: () => void;
  onNotices?: () => void;
  onSecurity?: () => void;
  onStorage?: () => void;
  onLogout?: () => Promise<void>;
  busy?: boolean;
  stored?: number;
  count?: number;
  countLimit?: number;
};
export function AdminFrame({
  children,
  viewKey,
  embedded,
  active,
  cmsEnabled,
  cmsActive,
  onMembers,
  onRecruitment,
  onAwards,
  onHomeReports,
  onUpload,
  onDashboard,
  onReports,
  onNotices,
  onSecurity,
  onStorage,
  onLogout,
  busy,
  stored,
  count,
  countLimit = limits.drafts,
}: Props) {
  const [menuOpen, setMenuOpen] = useState(false);
  const main = useRef<HTMLElement>(null);
  const previousView = useRef(viewKey ?? active);
  useEffect(() => {
    const current = viewKey ?? active;
    if (previousView.current === current) return;
    previousView.current = current;
    setMenuOpen(false);
    main.current?.focus({ preventScroll: true });
    main.current?.scrollIntoView({ block: "start", behavior: "instant" });
  }, [viewKey, active]);
  if (embedded) return <>{children}</>;
  return (
    <div className="admin-shell">
      <a
        className="skip-link"
        href="#admin-main"
        onClick={(event) => {
          event.preventDefault();
          document.getElementById("admin-main")?.focus();
        }}
      >
        본문으로 이동
      </a>
      <aside className={`admin-sidebar ${menuOpen ? "is-menu-open" : ""}`}>
        <AdminBrand />
        <button className="mobile-menu-toggle" aria-label={menuOpen ? "관리 메뉴 닫기" : "관리 메뉴 열기"} aria-expanded={menuOpen} aria-controls="admin-navigation" onClick={() => setMenuOpen((open) => !open)}>
          {menuOpen ? <X size={20} /> : <Menu size={20} />}
        </button>
        <nav id="admin-navigation" aria-label="관리 메뉴" onClick={(event) => { if ((event.target as HTMLElement).closest("button")) setMenuOpen(false) }}>
          {onDashboard && (
            <button
              className={active === "dashboard" ? "active" : ""}
              aria-current={active === "dashboard" ? "page" : undefined}
              disabled={busy}
              onClick={onDashboard}
            >
              <LayoutDashboard size={17} />
              운영 현황
            </button>
          )}
          <button
            className={active === "reports" ? "active" : ""}
            aria-current={active === "reports" ? "page" : undefined}
            disabled={busy}
            onClick={onReports}
          >
            <FileText size={17} />
            리포트
          </button>
          {onNotices && (
            <button
              className={active === "notices" ? "active" : ""}
              aria-current={active === "notices" ? "page" : undefined}
              disabled={busy}
              onClick={onNotices}
            >
              <Megaphone size={17} />
              공지사항
            </button>
          )}
          {onMembers && (
            <button
              className={active === "members" ? "active" : ""}
              aria-current={active === "members" ? "page" : undefined}
              onClick={onMembers}
              disabled={busy}
            >
              <Users size={17} />
              회원 명단
            </button>
          )}
          {onRecruitment && (
            <button
              className={active === "recruitment" ? "active" : ""}
              aria-current={active === "recruitment" ? "page" : undefined}
              onClick={onRecruitment}
              disabled={busy}
            >
              <Calendar size={17} />
              모집 안내
            </button>
          )}
          {onHomeReports && (
            <button
              className={active === "home-reports" ? "active" : ""}
              aria-current={active === "home-reports" ? "page" : undefined}
              onClick={onHomeReports}
              disabled={busy}
            >
              <LayoutTemplate size={17} />
              메인 리포트
            </button>
          )}
          {onAwards && (
            <button
              className={active === "awards" ? "active" : ""}
              aria-current={active === "awards" ? "page" : undefined}
              onClick={onAwards}
              disabled={busy}
            >
              <Trophy size={17} />
              수상 실적
            </button>
          )}
          {onUpload && (
            <button
              className={active === "upload" ? "active" : ""}
              aria-current={active === "upload" ? "page" : undefined}
              onClick={onUpload}
              disabled={busy}
            >
              <Upload size={17} />
              리포트 등록
            </button>
          )}
          {onSecurity && (
            <button
              className={active === "security" ? "active" : ""}
              aria-current={active === "security" ? "page" : undefined}
              disabled={busy}
              onClick={onSecurity}
            >
              <KeyRound size={17} />
              로그인·인수인계
            </button>
          )}
          {onStorage && (
            <button
              className={active === "storage" ? "active" : ""}
              aria-current={active === "storage" ? "page" : undefined}
              disabled={busy}
              onClick={onStorage}
            >
              <HardDrive size={17} />
              파일 저장소
            </button>
          )}
        </nav>
        <div className="sidebar-bottom">
          {stored !== undefined && (
            <div className="storage-meter">
              <div>
                <span>공유 저장 공간</span>
                <span>
                  리포트 {count} / {countLimit}개
                </span>
              </div>
              <progress
                value={stored}
                max={limits.totalBytes}
                aria-label="자료 저장 용량"
              />
              <small>
                {sizeLabel(stored)} / {sizeLabel(limits.totalBytes)}
              </small>
            </div>
          )}
          <a
            href="https://pnusmp.com"
            target="_blank"
            rel="noopener noreferrer"
          >
            공식 홈페이지
            <ExternalLink size={14} />
          </a>
          {onLogout && (
            <button
              className="logout-button"
              disabled={busy}
              onClick={() => void onLogout()}
            >
              <LogOut size={15} />
              로그아웃
            </button>
          )}
        </div>
      </aside>
      <div className="admin-workspace">
        <header className="admin-topbar">
          <span>부산대학교 금융투자학회</span>
          <div>
            <span className="environment-badge">
              {cmsEnabled
                ? cmsActive
                  ? "공식 사이트 관리"
                  : "전환 준비"
                : cloudMode
                  ? "관리자"
                  : serverMode
                    ? "로컬 서버 시험"
                    : "로컬 시험"}
            </span>
            <span className="environment-note">
              {cmsEnabled
                ? cmsActive
                  ? "승인한 내용만 게시됩니다"
                  : "공식 사이트 전환 전"
                : "입력 승인 후 게시 관리에서 공개합니다"}
            </span>
          </div>
        </header>
        <main ref={main} id="admin-main" className="admin-main" tabIndex={-1}>
          {children}
        </main>
      </div>
    </div>
  );
}
