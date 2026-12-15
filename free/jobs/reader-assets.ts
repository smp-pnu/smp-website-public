import { mkdir, readFile, readdir, rm, stat, writeFile } from "node:fs/promises"
import { createHash } from "node:crypto"
import { preparedReader, readerPdfParts, readerPackSource } from "../../lib/report-reader"
import readerLimits from "../reader-storage-limits.json"
import type { PagePackAsset } from '../../lib/pdf-page-pack'
import type { Database } from '../../cloudflare/bindings'

// Application safeguards, below free static-file and runner/cache capacity.
// All complete editions are retained; only optional duplicate PDFs rotate.
export const readerAssetBudget = readerLimits
type Candidate={id:string;date:string;cover:unknown;requiredOriginal?:boolean}
// A withdrawn, not-yet-public or trashed report keeps its prepared edition in
// the private cache, never in the deployment, so publishing it again reuses it.
// Trashed reports come last: they are held only with room to spare and drop
// out on their own once the trash is emptied.
export type HeldEdition={id:string;date:string;cover:unknown;trashed?:boolean}
export async function heldEditions(db:Database,deployed:ReadonlySet<string>):Promise<HeldEdition[]> {
  const {results}=await db.prepare("SELECT e.id,json_extract(e.draft,'$.item.date') AS date,json_extract(e.draft,'$.cover') AS cover,e.trashed_at IS NOT NULL AS trashed FROM cms_entries e WHERE e.kind='research' AND json_extract(e.draft,'$.cover') IS NOT NULL AND NOT EXISTS(SELECT 1 FROM free_content c WHERE c.id=e.id)")
    .all<{id:string;date:string|null;cover:string;trashed:number}>()
  return results.flatMap(row=>deployed.has(row.id)?[]:[{id:row.id,date:row.date??'',cover:JSON.parse(row.cover) as unknown,trashed:!!row.trashed}])
}
export const readerDeployManifest=".smp-cache/reader-deploy.json"
const readerCache=".smp-cache/reader-pdfs"
function editionFiles(id:string,cover:unknown) {
  if(!/^[a-f0-9]{32}$/.test(id))return []
  const reader=preparedReader(id,(cover as {reader?:unknown}|null)?.reader),files:{path:string;bytes:number}[]=[]
  if(reader?.pagePack)files.push({path:reader.pagePack.url.slice('/_reader-pdfs/'.length),bytes:reader.pagePack.bytes})
  if(reader?.pdf)for(const part of readerPdfParts(reader.pdf))files.push({path:part.url.slice('/_reader-pdfs/'.length),bytes:part.bytes})
  const safe=new RegExp(`^${id}/[a-f0-9]{64}(\\.pdf|\\.pack|\\.\\d{4}\\.bin)$`)
  return files.filter(file=>safe.test(file.path))
}
// True when the files a published reader requires are cached intact. When the
// page pack (or a required original) is missing, the edition is prepared again.
export async function readerEditionPresent(id:string,cover:unknown,requiredOriginal=false) {
  if(!/^[a-f0-9]{32}$/.test(id))return false
  const reader=preparedReader(id,(cover as {reader?:unknown}|null)?.reader)
  if(!reader)return true
  const local=(url:string)=>`${readerCache}/${url.slice('/_reader-pdfs/'.length)}`
  if(reader.pagePack) {
    const pack=reader.pagePack
    if(!new RegExp(`^/_reader-pdfs/${id}/[a-f0-9]{64}\\.pack$`).test(pack.url))return false
    try {
      const bytes=await readFile(local(pack.url))
      if(bytes.length!==pack.bytes || createHash('sha256').update(bytes).digest('hex')!==pack.url.split('/').at(-1)!.slice(0,-5))return false
    } catch {return false}
  }
  if(requiredOriginal && reader.pdf) {
    const digest=createHash('sha256')
    try {
      for(const part of readerPdfParts(reader.pdf)) {
        if(!new RegExp(`^/_reader-pdfs/${id}/[a-f0-9]{64}(\\.pdf|\\.\\d{4}\\.bin)$`).test(part.url))return false
        const bytes=await readFile(local(part.url))
        if(bytes.length!==part.bytes)return false
        digest.update(bytes)
      }
    } catch {return false}
    if(digest.digest('hex')!==reader.pdf.url.split('/').at(-1)!.slice(0,-4))return false
  }
  return true
}
export function selectReaderAssets(records:Candidate[]) {
  const selected: {id:string;url:string;bytes:number;chunkSize?:number;pagePack?:PagePackAsset;packSource?:string;requiredOriginal?:boolean}[]=[],seen=new Set<string>()
  let bytes=0,managedBytes=0,files=0,packBytes=0,packFiles=0,pdfFiles=0
  const candidates=[...records].sort((a,b)=>b.date.localeCompare(a.date)||a.id.localeCompare(b.id)).filter(row=>{
    if(seen.has(row.id))return false
    seen.add(row.id)
    return true
  }).map(row=>({...row,reader:preparedReader(row.id,(row.cover as {reader?:unknown})?.reader)}))
  // Reading images take priority over optional duplicate PDF bytes. A large
  // original must not exclude an otherwise small, complete reading edition.
  for(const row of candidates) {
    const pack=row.reader?.pagePack,source=row.reader && readerPackSource(row.reader)
    if(!pack || !source)continue
    if(packFiles+1>readerAssetBudget.packFiles || packBytes+pack.bytes>readerAssetBudget.packBytes)throw new Error('Complete reader library exceeds storage safety budget')
    selected.push({id:row.id,url:row.reader?.pdf?.url??`/_reader-pdfs/${row.id}/${source.key}.pdf`,bytes:0,pagePack:pack,packSource:source.key})
    packBytes+=pack.bytes;packFiles++;files++
  }
  for(const row of [...candidates].sort((a,b)=>Number(!!b.requiredOriginal)-Number(!!a.requiredOriginal))) {
    const asset=row.reader?.pdf,existing=selected.find(value=>value.id===row.id)
    if(!asset || (row.requiredOriginal ? managedBytes+asset.bytes>readerAssetBudget.managedBytes : pdfFiles>=readerAssetBudget.files || bytes+asset.bytes>readerAssetBudget.bytes)){if(row.requiredOriginal)throw Error("Managed PDF storage budget exceeded; current site retained");continue}
    const count=readerPdfParts(asset).length
    if(files+count>readerAssetBudget.assetFiles){if(row.requiredOriginal)throw Error("Managed PDF file budget exceeded");continue}
    const value={id:row.id,url:asset.url,bytes:asset.bytes,requiredOriginal:row.requiredOriginal,...(asset.chunkSize?{chunkSize:asset.chunkSize}:{})}
    if(existing)Object.assign(existing,value);else selected.push(value)
    if(row.requiredOriginal)managedBytes+=asset.bytes;else {bytes+=asset.bytes;pdfFiles++} files+=count
  }
  return selected
}
// Never evict a published complete edition to deploy unrelated content.
// A failed recovery preserves the previous deployment and retries later.
export async function prepareReaderAssets(records:Candidate[],origin:URL,deadline=Date.now()+90_000,unpublished:HeldEdition[]=[]) {
  const root=readerCache,keep=new Set<string>()
  await mkdir(root,{recursive:true})
  for(const asset of selectReaderAssets(records)) {
    const hash=asset.url.split('/').at(-1)!.slice(0,-4),parts=readerPdfParts(asset)
    if(asset.pagePack) {
      const packed=asset.pagePack,path=packed.url.slice('/_reader-pdfs/'.length),key=packed.url.split('/').at(-1)!.slice(0,-5)
      const valid=(bytes:Uint8Array)=>bytes.length===packed.bytes && createHash('sha256').update(bytes).digest('hex')===key
      let present=false
      try {present=valid(await readFile(`${root}/${path}`))}catch{}
      // During an upgrade the deployed server may still use the legacy PDF
      // hash. Recover the identical, integrity-checked pack under either key.
      for(const source of new Set([asset.packSource??hash,hash])) {
        if(present || Date.now()>=deadline)break
        try {
        const response=await fetch(new URL(`/api/content/research/${asset.id}/pdf?prepared=${source}&pages=${key}`,origin),{redirect:'error',signal:AbortSignal.timeout(Math.max(1,Math.min(15000,deadline-Date.now())))})
        if(response.ok && response.headers.get('content-type')==='application/octet-stream' && Number(response.headers.get('content-length'))===packed.bytes) {
          const data=Buffer.from(await response.arrayBuffer())
          if(valid(data)){await mkdir(`${root}/${asset.id}`,{recursive:true});await writeFile(`${root}/${path}`,data);present=true}
        }else await response.body?.cancel()
        }catch{/* Missing optional pages fall back to local PDF rendering. */}
      }
      if(!present)throw new Error("Cannot recover a complete reader edition; keeping the current deployment")
      keep.add(path)
    }
    if(!asset.bytes)continue
    const paths=parts.map(part=>part.url.slice('/_reader-pdfs/'.length))
    try {
      const digest=createHash('sha256');let valid=true
      for(let i=0;i<parts.length;i++) {
        const bytes=await readFile(`${root}/${paths[i]}`)
        if(bytes.length!==parts[i].bytes){valid=false;break}
        digest.update(bytes)
      }
      if(valid && digest.digest('hex')===hash){paths.forEach(path=>keep.add(path));continue}
    } catch {}
    if(Date.now()>=deadline)continue
    try {
      const response=await fetch(new URL(`/api/content/research/${asset.id}/pdf?prepared=${hash}`,origin),{redirect:"error",signal:AbortSignal.timeout(Math.max(1,Math.min(15000,deadline-Date.now())))})
      if(!response.ok || response.headers.get("content-type")!=="application/pdf" || Number(response.headers.get("content-length"))!==asset.bytes){await response.body?.cancel();continue}
      const data=Buffer.from(await response.arrayBuffer())
      if(data.length!==asset.bytes || createHash("sha256").update(data).digest("hex")!==hash)continue
      await mkdir(`${root}/${asset.id}`,{recursive:true})
      for(let i=0;i<parts.length;i++) {
        await writeFile(`${root}/${paths[i]}`,data.subarray(parts[i].start,parts[i].start+parts[i].bytes))
        keep.add(paths[i])
      }
    } catch { /* Optional acceleration, never a reason to block publishing. */ }
  }
  for(const asset of selectReaderAssets(records))if(asset.requiredOriginal && readerPdfParts(asset).some(part=>!keep.has(part.url.slice('/_reader-pdfs/'.length))))throw Error('Cannot recover an approved PDF; current deployment retained')
  // Holding is best effort: only intact files already in the cache, newest
  // first, within the private cache budget. Nothing is fetched for them.
  const held=new Set<string>(),deployed=new Set(records.map(row=>row.id))
  let keptBytes=0,heldBytes=0
  for(const file of keep)try{keptBytes+=(await stat(`${root}/${file}`)).size}catch{}
  for(const row of [...unpublished].filter(row=>!deployed.has(row.id)).sort((a,b)=>Number(!!a.trashed)-Number(!!b.trashed)||b.date.localeCompare(a.date)||a.id.localeCompare(b.id))) {
    const files:{path:string;bytes:number}[]=[]
    for(const file of editionFiles(row.id,row.cover))try{if((await stat(`${root}/${file.path}`)).size===file.bytes)files.push(file)}catch{}
    const bytes=files.reduce((sum,file)=>sum+file.bytes,0)
    if(!files.length || held.size+files.length>readerAssetBudget.heldFiles || heldBytes+bytes>readerAssetBudget.heldBytes || keptBytes+heldBytes+bytes>readerAssetBudget.cacheBytes)continue
    for(const file of files)held.add(file.path)
    heldBytes+=bytes
  }
  for(const dir of await readdir(root,{withFileTypes:true})) {
    if(!dir.isDirectory() || !/^[a-f0-9]{32}$/.test(dir.name))continue
    for(const name of await readdir(`${root}/${dir.name}`))if(/^[a-f0-9]{64}(\.pdf|\.pack|\.\d{4}\.bin)$/.test(name) && !keep.has(`${dir.name}/${name}`) && !held.has(`${dir.name}/${name}`))await rm(`${root}/${dir.name}/${name}`)
  }
  // Only the public set is staged for deployment; held files stay private.
  await writeFile(readerDeployManifest,JSON.stringify([...keep].sort()))
  return keep
}
