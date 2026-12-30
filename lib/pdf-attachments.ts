// PowerPoint and Word store every equation twice: drawn on the page, and as an
// inert MathML file attached for screen readers. Those say nothing the page
// does not, so they may stay. Any other attachment keeps a PDF unpublished.
type AttachmentSource = {
  getAttachments(): Promise<unknown>
  getAttachmentContent(id: string): Promise<unknown>
}
const equationName = /^equation-\d{1,4}\.xml$/
const maxEquations = 500, maxEquationBytes = 64 * 1024

export function isEquationMarkup(bytes: Uint8Array) {
  if (!bytes.length || bytes.length > maxEquationBytes) return false
  let text: string
  try { text = new TextDecoder("utf-8", { fatal: true }).decode(bytes).trim() } catch { return false }
  // No doctype, entity, comment or processing instruction; MathML elements only; no links or handlers.
  if (!/^<math\s[^<>]*xmlns="http:\/\/www\.w3\.org\/1998\/Math\/MathML"[^<>]*>/.test(text) || !text.endsWith("</math>") || /<[!?]/.test(text)) return false
  const tags = text.match(/<[^>]*>?/g) ?? []
  return tags.every(tag => /^<\/?m[a-z]+(?:\s+[a-z-]+="[^"<>]*")*\s*\/?>$/.test(tag) && !/\s(?:on[a-z]*|href|src|style)=/.test(tag))
}

/** True when the PDF carries an attachment other than Office equation markup. */
export async function hasForeignAttachments(doc: AttachmentSource) {
  const found = await doc.getAttachments()
  if (!found) return false
  const entries = found instanceof Map ? [...found.entries()] as [string, { filename?: unknown }][] : null
  if (!entries || entries.length > maxEquations) return true
  for (const [id, file] of entries) {
    if (typeof file?.filename !== "string" || !equationName.test(file.filename)) return true
    const content = await doc.getAttachmentContent(id)
    if (!(content instanceof Uint8Array) || !isEquationMarkup(content)) return true
  }
  return false
}
