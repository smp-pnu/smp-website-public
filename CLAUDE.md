# SMP 웹사이트 작업 안내

부산대 투자학회 SMP의 공개 사이트(pnusmp.com)와 관리자 화면(admin.pnusmp.com) 저장소입니다.

## 꼭 지킬 것

- **`main` 병합은 곧 운영 배포입니다.** 공개 사이트는 `free-publish.yml`, 관리자는 `admin-deploy.yml`이 배포합니다. 항상 새 브랜치에서 PR을 만들고, 병합은 운영자가 결정합니다.
- **이 저장소는 공개입니다.** 토큰·키, 계정 이메일, DB 번호, 회원 정보, 원본 PDF, 비공개 인수 문서를 커밋·PR·이슈에 적지 않습니다.
- 운영 D1은 조회만 합니다. 데이터는 관리자 화면이나 워크플로로 바꾸고, 운영에 테스트 데이터를 넣지 않습니다.
- `smp-pdf-admin-trial`은 이름과 달리 **운영 관리자**입니다. Notion·Vercel·Next.js 잔재도 복구 절차 검토 없이 지우지 않습니다.
- Cloudflare 무료 한도 안에서 동작해야 합니다. 방문자 요청이 PDF 변환이나 AI 호출을 일으키면 안 됩니다. 무거운 작업은 GitHub Actions에서 합니다.
- 초안(`draft`)과 공개 승인본(`approved`)은 다릅니다. 저장 성공을 게시 완료로 안내하지 않습니다.

## 명령

`pnpm`이 없으면 `npx --yes pnpm@12.3.4`를 씁니다.

```bash
pnpm install --frozen-lockfile
pnpm typecheck && pnpm test     # PR 전 필수. 배포 워크플로도 같은 검사를 합니다
pnpm dev                        # 공개 사이트, http://127.0.0.1:3005, 가상 데이터
pnpm dev:admin                  # 관리자 화면
pnpm build:free:fixture         # 공개 사이트 빌드 확인
pnpm build:admin:cloud          # 관리자 빌드와 용량 한도 확인
pnpm test:e2e                   # Playwright
```

- 화면을 바꾸면 데스크톱과 모바일 폭에서 직접 렌더링해 확인합니다.
- PR의 "Website checks"가 실패하면 어느 단계인지 봅니다. `pnpm audit`이 typecheck보다 먼저 실행되어 의존성 권고만으로도 실패하고, 그때 뒤 검사는 건너뜁니다. 따라서 typecheck는 직접 돌립니다.

## 코드 위치

| 폴더 | 역할 |
| --- | --- |
| `free/client/`, `components/` | 공개 사이트 화면 |
| `free/server/` | 공개 Worker, 읽기 API, 게시 요청 |
| `free/jobs/` | GitHub Actions 게시 작업(표지·열람 파일·배포) |
| `cms/` | 글 저장·승인·게시 대기열 |
| `admin-lab/` | 관리자 화면. 스타일은 `admin-lab/styles/` |
| `admin-cloud/` | 관리자 Worker, 로그인, Drive 업로드, AI 입력 후보 |
| `lib/` | 공용 로직(검색·PDF·분류·오류 문구) |
| `app/`, `next.config.mjs`, `vercel.json` | 과거 Next.js 경로. 호환 확인용 |
| `cloudflare/migrations/` | 공개 사이트 D1 마이그레이션 |

## 먼저 읽을 문서

- 구조: `docs/architecture.md`
- 관리자·게시 흐름: `docs/admin-cms.md`
- 한도·장애 대응: `docs/operations.md`
- 개발·검증·배포: `docs/development.md`

동작이나 한도를 바꾸면 같은 PR에서 해당 문서도 고칩니다.

## 정해진 동작

- 홈에는 최신 학기의 가장 최근 날짜 리포트가 모두 자동으로 나옵니다. 수동 선택 기능은 넣지 않기로 했습니다.
- 게시 대기 건은 간격을 두지 않고 이어서 처리합니다.
- AI 입력 후보는 운영자가 미리보기에서 확인한 뒤에만 적용합니다.
- 화면 문구는 한국어로, 운영자가 바로 이해할 수 있게 씁니다.
