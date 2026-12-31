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
function phonePdf(lines) {
 const content=`BT /F1 18 Tf 60 700 Td ${lines.map(line=>`(${line}) Tj 0 -40 Td`).join(' ')} ET`
 const objects=['<< /Type /Catalog /Pages 2 0 R >>','<< /Type /Pages /Kids [3 0 R] /Count 1 >>',
  '<< /Type /Page /Parent 2 0 R /MediaBox [0 0 595 842] /Contents 4 0 R /Resources << /Font << /F1 5 0 R >> >> >>',
  `<< /Length ${content.length} >>\nstream\n${content}\nendstream`,'<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>']
 let text='%PDF-1.7\n';const offsets=[]
 objects.forEach((object,i)=>{offsets.push(text.length);text+=`${i+1} 0 obj\n${object}\nendobj\n`})
 const xref=text.length
 return new TextEncoder().encode(`${text}xref\n0 6\n0000000000 65535 f \n${offsets.map(n=>`${String(n).padStart(10,'0')} 00000 n \n`).join('')}trailer\n<< /Root 1 0 R /Size 6 >>\nstartxref\n${xref}\n%%EOF\n`)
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
 assert.equal(edition.cover.phones,0,'A report without numbers keeps its approved bytes')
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
 console.log('Offline media isolation, complete 3-page preparation, and malformed PDF rejection passed')
}finally{f.sqlite.close();await rm(root,{recursive:true,force:true})}
