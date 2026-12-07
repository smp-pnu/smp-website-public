// Authenticated CMS CRUD against real workerd/D1. Only disposable local data.
import assert from 'node:assert/strict'
import {trashPurpose} from '../admin-cloud/trash-authorization.ts'
import sharp from 'sharp'
import {sortContent} from '../lib/content-model.ts'
import {runCmsBatch} from '../admin-lab/cms-bulk.ts'
export async function checkCmsManagement({call,cms,mf,origin,jar,csrf,device}) {
  const published=async(kind)=>JSON.parse((await cms.prepare('SELECT body FROM free_documents WHERE name=?').bind(kind).first()).body).items
  const notice=title=>({item:{id:'',kind:'notice',title,date:'2020-01-01',summary:'',author:'SMP',category:'공지',pinned:false,externalUrl:null,attachments:[]},blocks:[],cover:null})
  const a=await(await call('/api/cms/notice','POST',notice('CMS full flow A'))).json()
  const b=await(await call('/api/cms/notice','POST',notice('CMS full flow B'))).json()
  const image=new Uint8Array(await sharp({create:{width:40,height:60,channels:3,background:'#185077'}}).webp().toBuffer())
  const asset=await(await call(`/api/cms/entry/${a.id}/image`,'POST',image)).json()
  const edit={...a.draft,blocks:[{id:'f'.repeat(32),type:'image',image:{external:{url:asset.url}}},{id:'e'.repeat(32),type:'paragraph',paragraph:{rich_text:[{plain_text:'<script>untrusted text</script>'}]}}]}
  const denied=await mf.dispatchFetch(origin+`/api/cms/entry/${a.id}`,{method:'PUT',headers:{Origin:origin,Cookie:jar.read(),'Content-Type':'application/json','X-CSRF-Token':'incorrect'},body:JSON.stringify({revision:1,payload:edit})})
  assert.equal(denied.status,403)
  assert.equal((await cms.prepare('SELECT revision FROM cms_entries WHERE id=?').bind(a.id).first()).revision,1)
  await call(`/api/cms/entry/${a.id}`,'PUT',{revision:1,payload:edit})
  await call(`/api/cms/entry/${a.id}/approve`,'POST',{revision:2})
  await call(`/api/cms/entry/${b.id}/approve`,'POST',{revision:1})
  assert.deepEqual(sortContent(await published('notice')).filter(x=>[a.id,b.id].includes(x.id)).map(x=>x.id),[b.id,a.id])
  await call(`/api/cms/entry/${a.id}/move`,'POST',{revision:2,target:b.id,placement:'before'})
  assert.deepEqual(sortContent(await published('notice')).filter(x=>[a.id,b.id].includes(x.id)).map(x=>x.id),[a.id,b.id])
  const stale=await mf.dispatchFetch(origin+`/api/cms/entry/${a.id}`,{method:'PUT',headers:{Origin:origin,Cookie:jar.read(),'Content-Type':'application/json','X-CSRF-Token':csrf},body:JSON.stringify({revision:2,payload:edit})})
  assert.equal(stale.status,409)
  let latest=await(await call(`/api/cms/entry/${a.id}`)).json()
  const revised={...latest.draft,item:{...latest.draft.item,title:'CMS edited A'}}
  await call(`/api/cms/entry/${a.id}`,'PUT',{revision:3,payload:revised})
  assert.equal((await published('notice')).find(x=>x.id===a.id).title,'CMS full flow A')
  await call(`/api/cms/entry/${a.id}/approve`,'POST',{revision:4})
  assert.equal((await published('notice')).find(x=>x.id===a.id).title,'CMS edited A')
  await call(`/api/cms/entry/${a.id}/trash`,'POST',{revision:4})
  assert.ok(!(await published('notice')).some(x=>x.id===a.id))
  await call(`/api/cms/entry/${a.id}/restore`,'POST',{revision:5})
  assert.ok(!(await published('notice')).some(x=>x.id===a.id))
  await call(`/api/cms/entry/${a.id}/approve`,'POST',{revision:6})
  assert.ok((await published('notice')).some(x=>x.id===a.id))
  const members=[]
  const roster={reviewed:true,batchId:crypto.randomUUID(),generation:41,group:'members',members:[{row:2,name:'가시험',department:'시험학과',year:'26',roles:['기장']},{row:3,name:'나시험',department:'시험학과',year:'25',roles:[]}]}
  const forbidden=await mf.dispatchFetch(origin+'/api/cms/member-import',{method:'POST',headers:{Origin:origin,Cookie:jar.read(),'Content-Type':'application/json','X-CSRF-Token':'incorrect'},body:JSON.stringify(roster)})
  assert.equal(forbidden.status,403)
  const imported=await(await call('/api/cms/member-import','POST',roster)).json()
  assert.equal(imported.created.length,2);assert.equal(imported.skipped.length,0)
  assert.equal((await cms.prepare("SELECT count(*) n FROM free_content WHERE kind='members'").first()).n,0)
  assert.equal((await(await call('/api/cms/member-import','POST',roster)).json()).created.length,0)
  assert.equal((await(await call('/api/cms/member-import?generation=41')).json()).items.length,2)
  for(const id of imported.created)await call(`/api/cms/entry/${id}/approve`,'POST',{revision:1})
  assert.equal((await published('members')).filter(m=>imported.created.includes(m.id)).length,2)
  for(const [name,roles] of [['가나다',[]],['하회장',['회장']],['나부회장',['부회장']],['다기장',['기장']]]){
    const m=await(await call('/api/cms/members','POST',{item:{id:'',name,generation:40,group:'members',department:'점검',year:'26',roles},blocks:[],cover:null})).json()
    await call(`/api/cms/entry/${m.id}/approve`,'POST',{revision:1});members.push(m)
  }
  assert.deepEqual((await(await call('/api/cms/members?group=40')).json()).items.map(e=>e.draft.item.name),['하회장','나부회장','다기장','가나다'])
  const cohorts=await(await call('/api/cms/member-cohorts')).json()
  assert.deepEqual(cohorts.items.map(c=>[c.generation,c.total,c.published]),[[41,2,2],[40,4,4]])
  const privateCohorts=await mf.dispatchFetch(origin+'/api/cms/member-cohorts')
  assert.equal(privateCohorts.status,401)
  const m=members[0],changed={...m.draft,item:{...m.draft.item,department:'수정 학과'}}
  await call(`/api/cms/entry/${m.id}`,'PUT',{revision:1,payload:changed});assert.equal((await published('members')).find(x=>x.id===m.id).department,'점검')
  const changedCohort=(await(await call('/api/cms/member-cohorts?state=draft&q=40')).json()).items
  assert.equal(changedCohort[0].drafts,1);assert.equal(changedCohort[0].total,4)
  await call(`/api/cms/entry/${m.id}/approve`,'POST',{revision:2});assert.equal((await published('members')).find(x=>x.id===m.id).department,'수정 학과')
  await call(`/api/cms/entry/${m.id}/trash`,'POST',{revision:2});assert.ok(!(await published('members')).some(x=>x.id===m.id))
  await call(`/api/cms/entry/${m.id}/restore`,'POST',{revision:3});assert.ok(!(await published('members')).some(x=>x.id===m.id))
  await call(`/api/cms/entry/${m.id}/approve`,'POST',{revision:4});assert.ok((await published('members')).some(x=>x.id===m.id))
  const search=(await cms.prepare("SELECT body FROM free_documents WHERE name='search'").first()).body
  assert.ok(search.includes('수정 학과'));assert.ok(search.includes('CMS edited A'))
  // The browser batch runner goes through the same real session/CSRF endpoints.
  // Exercise whole batches for both notices and members, including restoration
  // staying private and no mutation of an unrelated published row.
  for(const [kind,ids] of [['notice',[a.id,b.id]],['members',members.map(e=>e.id)]]) {
    for(const action of ['withdraw','approve','trash','restore','approve']) {
      const entries=await Promise.all(ids.map(async id=>(await call(`/api/cms/entry/${id}`)).json()))
      const result=await runCmsBatch(entries,action,async(e,name)=>(await call(`/api/cms/entry/${e.id}/${name}`,'POST',{revision:e.revision})).json(),()=>{})
      assert.equal(result.completed.length,ids.length);assert.deepEqual(result.failures,[])
      const visible=(await published(kind)).filter(e=>ids.includes(e.id))
      assert.equal(visible.length,action==='approve'?ids.length:0)
    }
  }
  const disposable=await(await call('/api/cms/notice','POST',notice('Disposable trash test'))).json()
  await call(`/api/cms/entry/${disposable.id}/trash`,'POST',{revision:1})
  const trashInput={id:disposable.id,revision:2,confirm:'permanent-delete'}
  assert.ok((await(await call('/api/dashboard/trash')).json()).items.some(e=>e.id===disposable.id))
  assert.equal((await mf.dispatchFetch(origin+'/api/dashboard/trash')).status,401)
  assert.equal((await mf.dispatchFetch(origin+'/api/dashboard/trash',{method:'POST',headers:{Origin:origin,Cookie:jar.read(),'Content-Type':'application/json','X-CSRF-Token':'incorrect'},body:JSON.stringify(trashInput)})).status,403)
  assert.equal((await mf.dispatchFetch(origin+'/api/dashboard/trash',{method:'POST',headers:{Origin:origin,Cookie:jar.read(),'Content-Type':'application/json','X-CSRF-Token':csrf},body:JSON.stringify(trashInput)})).status,403)
  const items=[{id:disposable.id,revision:2}],purpose=await trashPurpose(items)
  const options=await(await call('/api/auth/reauth/options','POST',{purpose})).json()
  const {stepUpToken}=await(await call('/api/auth/reauth/verify','POST',{response:device.authenticate(options,origin)})).json()
  const {token}=await(await call('/api/dashboard/trash/authorize','POST',{items,stepUpToken})).json()
  assert.equal((await(await call('/api/dashboard/trash','POST',{...trashInput,token})).json()).removed,true)
  assert.equal(await cms.prepare('SELECT id FROM cms_entries WHERE id=?').bind(disposable.id).first(),null)
  assert.ok((await published('notice')).some(e=>e.id===a.id))
  // "공지 작성"·"회원 추가" drafts closed before the first save are removed with
  // their photos. Anything saved, published or already in use stays.
  const refused=async(path,method,body)=>{const r=await mf.dispatchFetch(origin+path,{method,headers:{Origin:origin,Cookie:jar.read(),'X-CSRF-Token':csrf,...(body?{'Content-Type':'application/json'}:{})},body:body?JSON.stringify(body):undefined});return{status:r.status,error:(await r.json()).error}}
  const stored=async id=>cms.prepare('SELECT id FROM cms_entries WHERE id=?').bind(id).first()
  const blank=await(await call('/api/cms/notice','POST',notice('새 공지사항'))).json()
  const orphan=(await(await call(`/api/cms/entry/${blank.id}/image`,'POST',image)).json()).url.split('/').pop()
  assert.ok(await cms.prepare('SELECT id FROM cms_assets WHERE id=?').bind(orphan).first())
  assert.equal((await mf.dispatchFetch(origin+`/api/cms/entry/${blank.id}`,{method:'DELETE',headers:{Origin:origin,Cookie:jar.read(),'X-CSRF-Token':'incorrect'}})).status,403)
  assert.deepEqual(await(await call(`/api/cms/entry/${blank.id}`,'DELETE')).json(),{removed:true})
  assert.equal(await stored(blank.id),null);assert.equal(await cms.prepare('SELECT id FROM cms_assets WHERE id=?').bind(orphan).first(),null)
  const savedOnce=await(await call('/api/cms/notice','POST',notice('Saved once'))).json()
  await call(`/api/cms/entry/${savedOnce.id}`,'PUT',{revision:1,payload:savedOnce.draft})
  const publishedAtOnce=await(await call('/api/cms/members','POST',{item:{id:'',name:'바로공개',generation:40,group:'members',department:'점검',year:'26',roles:[]},blocks:[],cover:null})).json()
  await call(`/api/cms/entry/${publishedAtOnce.id}/approve`,'POST',{revision:1})
  for(const id of [savedOnce.id,publishedAtOnce.id,a.id,disposable.id]){assert.equal((await refused(`/api/cms/entry/${id}`,'DELETE')).status,409)}
  assert.ok(await stored(savedOnce.id));assert.ok(await stored(publishedAtOnce.id));assert.ok((await published('notice')).some(e=>e.id===a.id))
  // A refused save names the field to fix instead of listing every possibility.
  const draftOf=async id=>(await(await call(`/api/cms/entry/${id}`)).json())
  for(const [id,patch,pattern] of [
    [savedOnce.id,{title:'   '},/제목/],[savedOnce.id,{date:''},/게시일/],[savedOnce.id,{author:'가'.repeat(151)},/작성자/],
    [publishedAtOnce.id,{name:''},/이름/],[publishedAtOnce.id,{generation:0},/기수/],[publishedAtOnce.id,{roles:['총무']},/직책/],[publishedAtOnce.id,{roles:['회장','부회장']},/회장과 부회장/],
  ]){
    const entry=await draftOf(id),r=await refused(`/api/cms/entry/${id}`,'PUT',{revision:entry.revision,payload:{...entry.draft,item:{...entry.draft.item,...patch}}})
    assert.equal(r.status,400);assert.match(r.error,pattern);assert.equal((await draftOf(id)).revision,entry.revision)
  }
  const settings=await(await call('/api/cms/recruitment')).json()
  for(const [patch,pattern] of [
    [{applicationUrl:'http://forms.example/apply'},/https:\/\//],[{applicationUrl:'forms.gle/abc'},/https:\/\//],[{applicationUrl:'javascript:alert(1)'},/https:\/\//],
    [{scheduleConfirmed:true,start:null,end:null},/접수 시작과 접수 종료/],[{start:'2027-01-10T09:00+09:00',end:'2027-01-05T18:00+09:00'},/늦어야/],
    [{start:'2027-13-40T09:00+09:00'},/날짜/],[{audience:'  '},/모집 대상/],[{fees:'가'.repeat(1501)},/회비 안내/],[{generation:0},/1~200/],[{status:'paused'},/상태/],
    [{status:'open',scheduleConfirmed:false},/일정 확정/],[{status:'open',scheduleConfirmed:true,start:'2027-01-05T09:00+09:00',end:'2027-01-10T18:00+09:00',applicationUrl:null},/지원 링크/],
  ]){const r=await refused('/api/cms/recruitment','PUT',{...settings,...patch});assert.equal(r.status,400,JSON.stringify(patch));assert.match(r.error,pattern)}
  // The editor's check before its confirmation dialog validates without storing.
  const open={...settings,status:'open',scheduleConfirmed:true,start:'2027-01-05T09:00+09:00',end:'2027-01-10T18:00+09:00',applicationUrl:'https://forms.example/apply'}
  assert.equal((await(await call('/api/cms/recruitment?check','PUT',open)).json()).status,'open')
  assert.deepEqual(await(await call('/api/cms/recruitment')).json(),settings)
  assert.equal(await cms.prepare("SELECT value FROM free_admin_config WHERE name='recruitment_validated'").first(),null)
  assert.equal((await(await call('/api/cms/recruitment','PUT',open)).json()).applicationUrl,'https://forms.example/apply')
  console.log(JSON.stringify({cmsRuntime:'pass',checks:['unsaved draft discard','field-specific refusals','recruitment check','session/CSRF','notice create/edit/approve','upload image','manual order','stale revision rejection','trash/restore stays private','member bulk import/private approval/replay','member CRUD and role ordering','public catalogue/search projection']}))
}
