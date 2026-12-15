import {test} from 'node:test'
import assert from 'node:assert/strict'
import {createHash} from 'node:crypto'
import {mkdtemp,mkdir,writeFile,readFile,rm,stat} from 'node:fs/promises'
import {readFileSync} from 'node:fs'
import {DatabaseSync} from 'node:sqlite'
import {tmpdir} from 'node:os'
import path from 'node:path'
import {heldEditions,prepareReaderAssets,readerAssetBudget,readerEditionPresent} from '../free/jobs/reader-assets'
import {stageReaderAssets} from '../scripts/stage-reader-assets.mjs'
import {CmsStore} from '../cms/store'
import type {Database,Statement} from '../cloudflare/bindings'

const repository=process.cwd()
const published='a0000000000000000000000000000001',withdrawn='b0000000000000000000000000000002',removed='c0000000000000000000000000000003'
const sha=(data:Buffer)=>createHash('sha256').update(data).digest('hex')
// Writes a complete prepared edition (page pack and web PDF) into the cache.
async function edition(report:string) {
  const pack=Buffer.from(`page pack of report ${report}`),pdf=Buffer.from(`%PDF reading copy of ${report}`)
  await mkdir(`.smp-cache/reader-pdfs/${report}`,{recursive:true})
  await writeFile(`.smp-cache/reader-pdfs/${report}/${sha(pack)}.pack`,pack)
  await writeFile(`.smp-cache/reader-pdfs/${report}/${sha(pdf)}.pdf`,pdf)
  return {
    files:{pack:`${report}/${sha(pack)}.pack`,pdf:`${report}/${sha(pdf)}.pdf`},
    cover:{reader:{version:1,pagePackVersion:1,pageCount:3,
      pages:[1,2,3].map(page=>({page,url:`/report-covers/${report}/${String(page).repeat(64)}.webp`,width:2048,height:2899})),
      pagePack:{url:`/_reader-pdfs/${report}/${sha(pack)}.pack`,bytes:pack.length},
      pdf:{url:`/_reader-pdfs/${report}/${sha(pdf)}.pdf`,bytes:pdf.length,sourceBytes:pdf.length,sourceModified:'Tue, 06 Oct 2026 04:50:46 GMT',checkedAt:Date.now()}}},
  }
}
async function inTemporaryDirectory(run:()=>Promise<void>) {
  const root=await mkdtemp(path.join(tmpdir(),'smp-held-'))
  process.chdir(root)
  try {await run()} finally {process.chdir(repository);await rm(root,{recursive:true,force:true})}
}
const exists=(file:string)=>stat(file).then(()=>true,()=>false)

test('withdrawn reports keep their reading files privately and can be published again without preparation',async()=>{
  await inTemporaryDirectory(async()=>{
    const live=await edition(published),hidden=await edition(withdrawn),gone=await edition(removed)
    await prepareReaderAssets([{id:published,date:'2026-10-02',cover:live.cover}],new URL('https://example.invalid'),Date.now()+5000,
      [{id:withdrawn,date:'2026-10-01',cover:hidden.cover}])
    for(const file of Object.values(hidden.files))assert.ok(await exists(`.smp-cache/reader-pdfs/${file}`),'a withdrawn edition stays in the private cache')
    for(const file of Object.values(gone.files))assert.equal(await exists(`.smp-cache/reader-pdfs/${file}`),false,'files no report refers to are still removed')
    assert.deepEqual(JSON.parse(await readFile('.smp-cache/reader-deploy.json','utf8')),Object.values(live.files).sort(),'only public files are listed for deployment')
    await stageReaderAssets('.smp-cache/reader-pdfs','deploy',false,'.smp-cache/reader-deploy.json')
    for(const file of Object.values(live.files))assert.ok(await exists(`deploy/${file}`))
    assert.equal(await exists(`deploy/${withdrawn}`),false,'a withdrawn report is never deployed')
    assert.equal(await readerEditionPresent(withdrawn,hidden.cover,true),true,'publishing again reuses the cached edition')
  })
})

test('a missing or damaged cached edition is prepared again instead of breaking the run',async()=>{
  await inTemporaryDirectory(async()=>{
    const hidden=await edition(withdrawn)
    assert.equal(await readerEditionPresent(withdrawn,{}),true,'a cover without a reader needs no files')
    await writeFile(`.smp-cache/reader-pdfs/${hidden.files.pdf}`,'damaged original')
    assert.equal(await readerEditionPresent(withdrawn,hidden.cover,false),true,'an optional web PDF is not required')
    assert.equal(await readerEditionPresent(withdrawn,hidden.cover,true),false,'a required original must be intact')
    await rm(`.smp-cache/reader-pdfs/${hidden.files.pack}`)
    assert.equal(await readerEditionPresent(withdrawn,hidden.cover,false),false,'the page pack is always required')
    assert.equal(await readerEditionPresent('../outside',hidden.cover,false),false)
  })
})

test('without unpublished reports the cache cleanup and deployment stay unchanged',async()=>{
  await inTemporaryDirectory(async()=>{
    const live=await edition(published),hidden=await edition(withdrawn)
    await prepareReaderAssets([{id:published,date:'2026-10-02',cover:live.cover}],new URL('https://example.invalid'),Date.now()+5000)
    for(const file of Object.values(hidden.files))assert.equal(await exists(`.smp-cache/reader-pdfs/${file}`),false)
    await stageReaderAssets('.smp-cache/reader-pdfs','deploy',false)
    for(const file of Object.values(live.files))assert.ok(await exists(`deploy/${file}`),'staging without a list deploys every cached file')
    await writeFile('list.json','{"not":"a list"}')
    await assert.rejects(stageReaderAssets('.smp-cache/reader-pdfs','other',false,'list.json'),/Invalid reader deployment list/)
  })
})

test('trashed reports are held too, but only with room left after withdrawn ones',async()=>{
  await inTemporaryDirectory(async()=>{
    const live=await edition(published),hidden=await edition(withdrawn),trashed=await edition(removed)
    const run=()=>prepareReaderAssets([{id:published,date:'2026-10-02',cover:live.cover}],new URL('https://example.invalid'),Date.now()+5000,
      [{id:removed,date:'2026-10-03',cover:trashed.cover,trashed:true},{id:withdrawn,date:'2026-10-01',cover:hidden.cover}])
    await run()
    for(const file of [...Object.values(hidden.files),...Object.values(trashed.files)])assert.ok(await exists(`.smp-cache/reader-pdfs/${file}`),'both are held while there is room')
    assert.deepEqual(JSON.parse(await readFile('.smp-cache/reader-deploy.json','utf8')),Object.values(live.files).sort(),'held files are never deployed')
    assert.equal(await readerEditionPresent(removed,trashed.cover,false),true,'a restored report can be published again without preparation')
    const limit=readerAssetBudget.heldFiles
    readerAssetBudget.heldFiles=2
    try {await run()} finally {readerAssetBudget.heldFiles=limit}
    for(const file of Object.values(hidden.files))assert.ok(await exists(`.smp-cache/reader-pdfs/${file}`),'a withdrawn report keeps its place')
    for(const file of Object.values(trashed.files))assert.equal(await exists(`.smp-cache/reader-pdfs/${file}`),false,'a newer trashed report gives way')
  })
})

function database() {
  const sql=new DatabaseSync(':memory:')
  for(const f of ['admin-cloud/schema.sql','cms/schema.sql','cms/budget.sql','cloudflare/migrations/0002_free_runtime.sql'])sql.exec(readFileSync(f,'utf8'))
  const prepare=(q:string,v:unknown[]=[]):Statement=>({bind:(...args)=>prepare(q,args),async first<T>(){return(sql.prepare(q).get(...v as never[])??null) as T|null},async all<T>(){return{results:sql.prepare(q).all(...v as never[])as T[]}},async run(){return sql.prepare(q).run(...v as never[])}})
  return {sql,db:{prepare,async batch(){throw Error('unused')}} as unknown as Database}
}

test('the publisher holds every unpublished or trashed report that has prepared files',async()=>{
  const {sql,db}=database(),pending='d0000000000000000000000000000004'
  const entry=(id:string,cover:unknown,trashed:string|null)=>sql.prepare("INSERT INTO cms_entries(id,kind,draft,updated_at,trashed_at)VALUES(?,'research',?,'today',?)")
    .run(id,JSON.stringify({item:{id,date:'2026-10-01'},blocks:null,cover}),trashed)
  entry(published,{reader:{}},null);entry(withdrawn,{reader:{}},null);entry(removed,{reader:{}},'2026-12-01T00:00:00Z');entry(pending,null,null)
  sql.prepare("INSERT INTO cms_entries(id,kind,draft,updated_at)VALUES('notice-1','notice',?,'today')").run(JSON.stringify({item:{date:'2026-10-01'},cover:{reader:{}}}))
  sql.prepare("INSERT INTO free_content(id,kind,revision,item,search_entry)VALUES(?,'research','1','{}','{}')").run(published)
  const held=await heldEditions(db,new Set())
  assert.deepEqual(held.map(row=>[row.id,row.trashed,row.date]).sort(),[[withdrawn,false,'2026-10-01'],[removed,true,'2026-10-01']].sort(),
    'public reports, reports without prepared files and other kinds are left out')
  assert.deepEqual(await heldEditions(db,new Set([withdrawn])).then(rows=>rows.map(row=>row.id)),[removed],'reports published in this run are left out')
})

test('a preparation job that used every attempt without an error is shown as failed',async()=>{
  const {sql,db}=database(),store=new CmsStore(db)
  const draft={item:{id:withdrawn,kind:'research',title:'Withdrawn',summary:'',date:'2026-10-01',category:'',author:'',pinned:false,attachments:[],externalUrl:null,editedAt:'2026-10-01T00:00:00Z'},blocks:null,cover:null}
  sql.prepare("INSERT INTO cms_entries(id,kind,draft,updated_at)VALUES(?,'research',?,'today')").run(withdrawn,JSON.stringify(draft))
  const job=(attempts:number,lease:number,error:string|null)=>{
    sql.prepare('DELETE FROM cms_jobs').run()
    sql.prepare('INSERT INTO cms_jobs(id,revision,payload,next_at,attempts,lease_until,error)VALUES(?,1,?,0,?,?,?)').run(withdrawn,JSON.stringify(draft),attempts,lease,error)
  }
  job(1,0,null);assert.deepEqual([(await store.get(withdrawn)).pending,(await store.get(withdrawn)).error],[true,null],'waiting for its next attempt')
  job(3,Date.now()+600_000,null);assert.equal((await store.get(withdrawn)).error,null,'the last attempt is still running')
  job(3,0,null);assert.equal((await store.get(withdrawn)).error,'preparation_failed','no attempt is left')
  job(3,0,'source_unavailable');assert.equal((await store.get(withdrawn)).error,'source_unavailable','a reported error is kept')
})
