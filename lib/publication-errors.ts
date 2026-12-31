// Reasons a PDF cannot be prepared, passed from the isolated container to the
// admin screen as fixed codes only. `permanent` means the same file always fails.
export const publicationErrors = {
  pdf_attachment: { permanent: true, text: "PDF 안에 다른 파일이 첨부되어 있어 게시할 수 없습니다. 첨부 파일을 뺀 PDF로 교체한 뒤 다시 게시해 주세요." },
  pdf_active: { permanent: true, text: "PDF에 자동 실행 스크립트가 들어 있어 게시할 수 없습니다. ‘PDF로 인쇄’로 다시 저장한 파일로 교체해 주세요." },
  pdf_too_large: { permanent: true, text: "페이지 이미지 용량이 한도를 넘어 게시할 수 없습니다. 사진 해상도를 낮춰 다시 저장한 PDF로 교체해 주세요." },
  pdf_pages: { permanent: true, text: "PDF 쪽수가 한도를 넘거나 등록 정보와 다릅니다. PDF를 다시 등록해 주세요." },
  pdf_phone: { permanent: true, text: "PDF 첫 부분의 휴대전화 번호를 자동으로 지우지 못해 게시하지 않았습니다. 번호를 뺀 PDF로 교체한 뒤 다시 게시해 주세요." },
  pdf_timeout: { permanent: false, text: "PDF 변환이 제한 시간 안에 끝나지 않았습니다. 자동으로 다시 시도하며, 계속 실패하면 용량을 줄인 PDF로 교체해 주세요." },
  approval_expired: { permanent: false, text: "게시 승인 시간이 지났습니다. ‘다시 게시’를 눌러 주세요." },
  source_unavailable: { permanent: false, text: "보관된 PDF를 불러오지 못했습니다. ‘저장 공간’에서 Google Drive 연결을 확인하고 다시 게시해 주세요." },
  source_incomplete: { permanent: false, text: "보관된 PDF를 끝까지 불러오지 못했습니다. 잠시 후 다시 게시해 주세요." },
  source_integrity: { permanent: false, text: "보관된 PDF가 검토한 파일과 다릅니다. PDF를 다시 교체한 뒤 게시해 주세요." },
} as const
export type PublicationErrorCode = keyof typeof publicationErrors
export const isPublicationErrorCode = (value: unknown): value is PublicationErrorCode => typeof value === "string" && Object.hasOwn(publicationErrors, value)
export const publicationErrorText = (code: string) => isPublicationErrorCode(code) ? publicationErrors[code].text
  : "게시 준비에 실패했습니다. 파일 연결을 확인하고 ‘다시 게시’를 눌러 주세요."

export function pdfFailureCode(error: unknown): PublicationErrorCode | undefined {
  const message = error instanceof Error ? error.message : ""
  if (/^Active PDF content is not supported: attachment/.test(message)) return "pdf_attachment"
  if (/^Active PDF content/.test(message)) return "pdf_active"
  if (/^Phone number redaction failed/.test(message)) return "pdf_phone"
  if (/exceeds budget/.test(message)) return "pdf_too_large"
  if (/page limit|page budget|page count differs/i.test(message)) return "pdf_pages"
  if (error instanceof Error && error.name === "TimeoutError") return "pdf_timeout"
}
