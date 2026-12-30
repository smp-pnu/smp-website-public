import test from 'node:test'
import assert from 'node:assert/strict'
import {renderReaderPages} from '../lib/pdf-preview-render'
import {isEquationMarkup} from '../lib/pdf-attachments'
import {pdfFailureCode} from '../lib/publication-errors'

// Valid synthetic PDFs: only the catalogue action/attachment differs.
function document(extra='',name='sample.txt',content='test') {
  const objects=[`<< /Type /Catalog /Pages 2 0 R ${extra} >>`,
    '<< /Type /Pages /Kids [3 0 R] /Count 1 >>',
    '<< /Type /Page /Parent 2 0 R /MediaBox [0 0 100 100] /Contents 4 0 R >>',
    '<< /Length 0 >>\nstream\n\nendstream',
    `<< /Type /Filespec /F (${name}) /EF << /F 6 0 R >> >>`,
    `<< /Type /EmbeddedFile /Length ${content.length} >>\nstream\n${content}\nendstream`]
  let text='%PDF-1.7\n';const offsets:number[]=[]
  objects.forEach((object,i)=>{offsets.push(text.length);text+=`${i+1} 0 obj\n${object}\nendobj\n`})
  const xref=text.length
  text+=`xref\n0 ${objects.length+1}\n0000000000 65535 f \n${offsets.map(n=>`${String(n).padStart(10,'0')} 00000 n \n`).join('')}trailer\n<< /Root 1 0 R /Size ${objects.length+1} >>\nstartxref\n${xref}\n%%EOF\n`
  return new TextEncoder().encode(text)
}
test('valid PDF renders, while executable actions and embedded files cannot publish',async()=>{
  assert.equal((await renderReaderPages(document())).pageCount,1)
  await assert.rejects(renderReaderPages(document('/OpenAction << /S /JavaScript /JS (app.alert\\(1\\)) >>')),/Active PDF content/)
  await assert.rejects(renderReaderPages(document('/Names << /EmbeddedFiles << /Names [(sample.txt) 5 0 R] >> >>')),/Active PDF content/)
})

const attached='/Names << /EmbeddedFiles << /Names [(file) 5 0 R] >> >>'
const math='<math xmlns="http://www.w3.org/1998/Math/MathML" display="block"><mrow intent=":fenced"><mo>(</mo><mi>x</mi></mrow></math>'
test('Office equation markup may stay attached, while anything disguised as it cannot publish',async()=>{
  assert.equal((await renderReaderPages(document(attached,'equation-1.xml',math))).pageCount,1)
  await assert.rejects(renderReaderPages(document(attached,'equation-1.xml','test')),error=>pdfFailureCode(error)==='pdf_attachment')
  await assert.rejects(renderReaderPages(document(attached,'macro.xml',math)),error=>pdfFailureCode(error)==='pdf_attachment')
  await assert.rejects(renderReaderPages(document('/OpenAction << /S /JavaScript /JS (app.alert\\(1\\)) >>')),error=>pdfFailureCode(error)==='pdf_active')
})
test('equation markup accepts inert MathML elements only',()=>{
  const ok=(text:string)=>isEquationMarkup(new TextEncoder().encode(text))
  assert.ok(ok(math)&&ok(math.replace('<mi>x','<mi>공정 수율')))
  for(const bad of ['',math+'<x/>',math.replace('<mi>x</mi>','<script>x</script>'),math.replace('<mi>','<mi href="https://example.com">'),math.replace('<mi>','<mi onclick="x">'),
    '<!DOCTYPE math [<!ENTITY a "b">]>'+math,math.replace('<mi>x</mi>','<!-- x -->'),math.replace('<mi>x</mi>','<maction'),math.replace('</math>',' '.repeat(70000)+'</math>'),math.replace('1998/Math/MathML','2000/svg')])assert.equal(ok(bad),false,bad.slice(0,80))
})
