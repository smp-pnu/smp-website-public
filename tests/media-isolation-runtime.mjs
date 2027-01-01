import assert from 'node:assert/strict'
import {mkdtemp,rm} from 'node:fs/promises'
import {tmpdir} from 'node:os'
import path from 'node:path'
import {mediaTask} from '../free/jobs/security/media-sandbox.ts'
import {prepareApprovedPdf,LocalPublicationAssets} from '../admin-publisher/assets.ts'
import {publicationFixture} from './publication-fixture.ts'
import {fileIdentity} from '../admin-cloud/protocol.ts'
import {readerPdfParts} from '../lib/report-reader.ts'
import {getDocument} from 'pdfjs-dist/legacy/build/pdf.mjs'
function pdfFile(objects) {
 let text='%PDF-1.7\n';const offsets=[]
 objects.forEach((object,i)=>{offsets.push(text.length);text+=`${i+1} 0 obj\n${object}\nendobj\n`})
 const xref=text.length
 return new TextEncoder().encode(`${text}xref\n0 ${objects.length+1}\n0000000000 65535 f \n${offsets.map(n=>`${String(n).padStart(10,'0')} 00000 n \n`).join('')}trailer\n<< /Root 1 0 R /Size ${objects.length+1} >>\nstartxref\n${xref}\n%%EOF\n`)
}
function phonePdf(lines) {
 const content=`BT /F1 18 Tf 60 700 Td ${lines.map(line=>`(${line}) Tj 0 -40 Td`).join(' ')} ET`
 const objects=['<< /Type /Catalog /Pages 2 0 R >>','<< /Type /Pages /Kids [3 0 R] /Count 1 >>',
  '<< /Type /Page /Parent 2 0 R /MediaBox [0 0 595 842] /Contents 4 0 R /Resources << /Font << /F1 5 0 R >> >> >>',
  `<< /Length ${content.length} >>\nstream\n${content}\nendstream`,'<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>']
 return pdfFile(objects)
}
// The author list on real covers: role, cohort and name in separate columns.
function authorPdf(cells) {
 const hex=text=>Buffer.from(text,'utf16le').swap16().toString('hex')
 const content=`BT /F1 12 Tf ${cells.map(([x,y,text])=>`1 0 0 1 ${x} ${y} Tm <${hex(text)}> Tj`).join(' ')} ET`
 const objects=['<< /Type /Catalog /Pages 2 0 R >>','<< /Type /Pages /Kids [3 0 R] /Count 1 >>',
  '<< /Type /Page /Parent 2 0 R /MediaBox [0 0 595 842] /Contents 4 0 R /Resources << /Font << /F1 5 0 R >> >> >>',
  `<< /Length ${content.length} >>\nstream\n${content}\nendstream`,
  '<< /Type /Font /Subtype /Type0 /BaseFont /HYGoThic-Medium /Encoding /UniKS-UCS2-H /DescendantFonts [6 0 R] >>',
  '<< /Type /Font /Subtype /CIDFontType0 /BaseFont /HYGoThic-Medium /CIDSystemInfo << /Registry (Adobe) /Ordering (Korea1) /Supplement 1 >> /DW 1000 /FontDescriptor 7 0 R >>',
  '<< /Type /FontDescriptor /FontName /HYGoThic-Medium /Flags 4 /FontBBox [0 -200 1000 900] /ItalicAngle 0 /Ascent 880 /Descent -120 /CapHeight 700 /StemV 80 >>']
 return pdfFile(objects)
}
process.env.SMP_MEDIA_SANDBOX='1';process.env.SMP_MEDIA_TEST_DIAGNOSTICS='1';process.env.SMP_SANDBOX_CANARY='fixture-only-not-a-secret'
const isolation=await mediaTask('probe',{},new Uint8Array(),async result=>result)
assert.deepEqual(isolation,{network:true,noPrivileges:true,noCapabilities:true,readOnly:true,noSecrets:true})
const f=await publicationFixture(),root=await mkdtemp(path.join(tmpdir(),'smp-isolated-test-'))
try{
 const source=await f.upload();await f.change(source.draft,{type:'approve',reviewed:true});const report=(await f.source().snapshot()).reports[0]
 const assets=new LocalPublicationAssets(root);await assets.init()
 const edition=await prepareApprovedPdf(report,source.pdf,assets);await assets.verify(report,edition)
 assert.equal(edition.cover.reader.pageCount,3);assert.ok(edition.cover.reader.pagePack)
 const bad=new TextEncoder().encode('%PDF-1.7\n1 0 obj\nfalse\nendobj\n%%EOF\n')
 await assert.rejects(prepareApprovedPdf({...report,bytes:bad.length,identity:await fileIdentity(bad)},bad,assets),/Isolated media validation failed/)
 assert.equal(edition.cover.phones,0,'A report without numbers keeps its approved bytes');assert.equal(edition.cover.roles,0)
 // Fictional numbers: one as page text, one written with other separators.
 const contact=phonePdf(['Author 010-0000-0000','Target price 135,600','Editor 010.0000.0001'])
 const contactReport={...report,pages:1,bytes:contact.length,identity:await fileIdentity(contact)}
 const masked=await prepareApprovedPdf(contactReport,contact,assets);await assets.verify(contactReport,masked)
 assert.equal(masked.cover.phones,2)
 const published=Buffer.concat(await Promise.all(readerPdfParts(masked.original).map(part=>assets.get(part.url))))
 const task=getDocument({data:new Uint8Array(published)}),page=await (await task.promise).getPage(1)
 const text=(await page.getTextContent()).items.map(item=>item.str).join(' ')
 await task.destroy()
 assert.doesNotMatch(text,/010/);assert.match(text,/Author/);assert.match(text,/135,600/);assert.match(text,/Editor/)
 // Fictional names. The same words in a sentence and another column stay.
 const authors=authorPdf([[40,200,'팀장'],[90,200,'39기'],[140,200,'가나다'],[40,180,'팀원'],[90,180,'39기'],[140,180,'라마바'],[90,160,'40기'],[140,160,'사아자'],
  [300,500,'팀장 회의에서 38기 계획을 정했다'],[300,200,'12기'],[300,180,'매출액']])
 const authorReport={...report,pages:1,bytes:authors.length,identity:await fileIdentity(authors)}
 const named=await prepareApprovedPdf(authorReport,authors,assets);await assets.verify(authorReport,named)
 assert.equal(named.cover.phones,0);assert.equal(named.cover.roles,5)
 const namedPdf=Buffer.concat(await Promise.all(readerPdfParts(named.original).map(part=>assets.get(part.url))))
 const namedTask=getDocument({data:new Uint8Array(namedPdf),cMapUrl:`${path.resolve('node_modules/pdfjs-dist/cmaps')}/`,cMapPacked:true})
 const namedText=(await (await (await namedTask.promise).getPage(1)).getTextContent()).items.map(item=>item.str).join(' ').replace(/\s+/g,' ')
 await namedTask.destroy()
 for(const kept of ['가나다','라마바','사아자','팀장 회의에서 38기 계획을 정했다','12기','매출액'])assert.ok(namedText.includes(kept),kept)
 assert.doesNotMatch(namedText,/팀원|39기|40기/);assert.equal(namedText.match(/팀장/g).length,1)
 console.log('Offline media isolation, complete 3-page preparation, and malformed PDF rejection passed')
}finally{f.sqlite.close();await rm(root,{recursive:true,force:true})}
