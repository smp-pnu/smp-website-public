// Pure server rendering verifies escaping and structural controls, without a
// browser or a connection to any local/live website.
import assert from 'node:assert/strict'
import { build } from 'esbuild'
import { mkdir,rm } from 'node:fs/promises'
import { pathToFileURL } from 'node:url'
import path from 'node:path'
const target=path.resolve('.smp-tools/cms-render-check.mjs')
await mkdir(path.dirname(target),{recursive:true})
const source=`
import React from 'react';import {renderToStaticMarkup} from 'react-dom/server';
import {NoticeContent} from './admin-lab/notice-preview';import {ReportList} from './admin-lab/report-list';
import {EntryList} from './admin-lab/cms/entry-list';import {EntryEditor} from './admin-lab/cms/entry-editor';
import {ReportSharePreview} from './admin-lab/cms/report-share-preview';
import {ListPagination} from './admin-lab/list-pagination';import {CmsBulkControls} from './admin-lab/cms-bulk-controls';
import {AdminSelect} from './admin-lab/ui/select';import {LoadingState} from './admin-lab/ui/loading';
import {defaultQuery} from './admin-lab/library-model';import {emptyFields} from './admin-lab/model';
import {ReportRankingContent} from './admin-lab/analytics/report-ranking';
import {SiteAnalyticsDetails} from './admin-lab/site-analytics';import {emptySitePeriod} from './admin-lab/site-model';
const analyticsPeriod={...emptySitePeriod(),reports:['public','private','trashed','missing'].map((visibility,i)=>({id:String(i).repeat(32),title:'<리포트 '+i+'>',visibility,views:10-i,downloads:2,failed:0}))};
const rankingData={startedAt:Date.now(),checkedAt:Date.now(),trafficCheckedAt:null,trafficError:false,limitedDays:[],catalogSize:4,complete:{1:false,7:false,30:false},periods:{1:analyticsPeriod,7:analyticsPeriod,30:analyticsPeriod}};
export const ranking=renderToStaticMarkup(<ReportRankingContent data={rankingData} query={{range:7,metric:'views',q:'',group:'',page:1}} onChange={()=>{}}/>);
export const analytics=renderToStaticMarkup(<SiteAnalyticsDetails data={{startedAt:Date.now(),checkedAt:Date.now(),trafficCheckedAt:null,trafficError:false,limitedDays:[],periods:{1:analyticsPeriod,7:analyticsPeriod,30:analyticsPeriod}}}/>);
export const select=renderToStaticMarkup(<AdminSelect aria-label="모집 상태" value="open" disabled onValueChange={()=>{}}><option value="upcoming">모집 예정</option><option value="open">모집 중</option></AdminSelect>);
export const skeleton=renderToStaticMarkup(<LoadingState label="목록 확인 중" rows={4}/>);
export const content=renderToStaticMarkup(<NoticeContent blocks={[
 {id:'1',type:'paragraph',text:'<script>alert(1)</script>',href:'javascript:alert(1)'},
 {id:'2',type:'heading',text:'행사 안내'},
 {id:'3',type:'image',assetId:'test',text:'사진 설명'},
 {id:'4',type:'paragraph',text:'공식 홈페이지',href:'https://pnusmp.com'}
]}/>);
const rows=Array.from({length:25},(_,i)=>({id:String(i),filename:'sample.pdf',fields:{...emptyFields(),title:'회사 '+i,company:'기업',semester:'2026-2',author:'리서치 1팀'},pages:3,revision:1,approvedRevision:null,trashedAt:null}));
export const listing=renderToStaticMarkup(<ReportList drafts={rows} allDrafts={rows} criteria={defaultQuery} managed loading={false} onCriteria={()=>{}} onSelect={()=>{}} onRefresh={()=>{}} onMove={async()=>{}} onBatch={async()=>{}}/>);
export const pages=renderToStaticMarkup(<ListPagination page={3} pages={5} disabled={false} onPage={()=>{}}/>);
export const longPages=[1,9,17].map(page=>renderToStaticMarkup(<ListPagination page={page} pages={17} disabled={false} onPage={()=>{}}/>));
const entry={id:'a'.repeat(32),kind:'notice',revision:2,approvedRevision:2,pending:false,trashedAt:null,source:'admin',draft:{item:{id:'a'.repeat(32),title:'Published notice',kind:'notice',date:'2026-01-01',summary:'',author:'SMP',category:'공지'},blocks:[],cover:null}};
const shareEntry={...entry,kind:'research',sharePreview:{url:'/report-shares/'+'a'.repeat(32)+'/v2-'+'b'.repeat(64)+'-'+'c'.repeat(16)+'.jpg',title:'<공개 제목>',description:'<공개 요약> & 목표주가'}};
export const shareStates={
  current:renderToStaticMarkup(<ReportSharePreview entry={shareEntry} dirty={false}/>),
  draft:renderToStaticMarkup(<ReportSharePreview entry={shareEntry} dirty={true}/>),
  pending:renderToStaticMarkup(<ReportSharePreview entry={{...shareEntry,pending:true}} dirty={false}/>),
  new:renderToStaticMarkup(<ReportSharePreview entry={{...shareEntry,approvedRevision:null}} dirty={false}/>),
  trash:renderToStaticMarkup(<ReportSharePreview entry={{...shareEntry,trashedAt:'2026-11-11'}} dirty={false}/>),
  notice:renderToStaticMarkup(<ReportSharePreview entry={entry} dirty={false}/>),
  unsafe:renderToStaticMarkup(<ReportSharePreview entry={{...shareEntry,sharePreview:{url:'https://external.test/track',title:'wrong'}}} dirty={false}/>),
};
const listProps={section:'notice',data:{items:[],total:0,groups:[]},group:'',q:'',filter:'all',page:1,busy:false,checked:[],batchResult:null,batchProgress:null,stopping:false,onCohorts:()=>{},onImport:()=>{},onCreate:()=>{},onQuery:()=>{},onGroup:()=>{},onFilter:()=>{},onRefresh:()=>{},onOpen:()=>{},onPage:()=>{},onAction:()=>{},onCheck:()=>{},onClear:()=>{},onStop:()=>{},move:async()=>{}};
export const loadingList=renderToStaticMarkup(<EntryList {...listProps} loading={true} loadError=""/>);
export const failedList=renderToStaticMarkup(<EntryList {...listProps} loading={false} loadError="연결 오류"/>);
export const publishedEditor=renderToStaticMarkup(<EntryEditor selected={entry} form={entry.draft} group="" busy={false} dirty={false} onBack={()=>{}} onSave={()=>{}} onReplacePdf={()=>{}} onAction={()=>{}} change={()=>{}} onPhoto={async()=>{}} onBlocks={()=>{}}/>);
export const bulk=renderToStaticMarkup(<CmsBulkControls entries={[{id:'a',revision:1,approvedRevision:1,pending:false,trashedAt:null}]} visibleCount={0} trash={false} disabled={false} progress={null} stopping={false} onAction={()=>{}} onClear={()=>{}} onStop={()=>{}}/>);
`
try {
 await build({stdin:{contents:source,resolveDir:process.cwd(),loader:'tsx'},bundle:true,outfile:target,platform:'node',format:'esm',jsx:'automatic',external:['react','react-dom','react-dom/server','lucide-react','@base-ui/react/select','@tiptap/*'],define:{'import.meta.env.MODE':'"admin-cloud"'}})
 const {select,skeleton,content,listing,pages,longPages,bulk,loadingList,failedList,publishedEditor,analytics,ranking,shareStates}=await import(pathToFileURL(target).href)
 assert.match(shareStates.current,/src="https:\/\/pnusmp.com\/report-shares\//);assert.match(shareStates.current,/loading="lazy"/);assert.match(shareStates.current,/width="2400" height="1260"/);
 assert.match(shareStates.current,/&lt;공개 제목&gt;/);assert.match(shareStates.current,/현재 공개본/);assert.match(shareStates.current,/크게 보기/);
 assert.match(shareStates.current,/<figcaption>/);assert.match(shareStates.current,/&lt;공개 요약&gt; &amp; 목표주가/);assert.match(shareStates.current,/report-share-card-domain">pnusmp.com/);
 assert.match(shareStates.draft,/수정한 초안을 게시하면/);assert.match(shareStates.pending,/기존 공개 배너/);
 for(const state of ['new','trash','unsafe'])assert.doesNotMatch(shareStates[state],/<img|href=/);
 assert.match(shareStates.new,/게시하면 자동으로 생성/);assert.match(shareStates.trash,/복원한 뒤 게시하면/);assert.equal(shareStates.notice,'');
 assert.equal((ranking.match(/href="https:\/\/pnusmp.com\/research\//g)||[]).length,1);
 assert.ok(ranking.includes('&lt;리포트 1&gt;'));assert.ok(ranking.includes('비공개'));assert.ok(ranking.includes('aria-label="리포트 통계 검색"'));assert.ok(ranking.includes('전체 조회 집계가 아직 준비되지'));
 assert.equal((analytics.match(/href="https:\/\/pnusmp.com\/research\//g)||[]).length,1,'only public reports offer a public link');
 for(const text of ['&lt;리포트 0&gt;','&lt;리포트 1&gt;','비공개','휴지통','연결할 자료 없음'])assert.ok(analytics.includes(text));
 assert.ok(select.includes('role="combobox"'));assert.ok(select.includes('aria-label="모집 상태"'));assert.ok(select.includes('disabled'));assert.ok(select.includes('모집 중'));assert.ok(!select.includes('<option'));
 assert.ok(skeleton.includes('role="status"'));assert.ok(skeleton.includes('aria-hidden="true"'));assert.equal((skeleton.match(/class="ui-skeleton-row"/g)||[]).length,4);
 assert.ok(content.includes('&lt;script&gt;'));assert.ok(!content.includes('<script>'));assert.ok(!content.includes('javascript:'))
 assert.ok(content.includes('src="/api/notice-assets/test"'));assert.ok(content.includes('href="https://pnusmp.com/"'))
 assert.equal((listing.match(/class="report-link"/g)||[]).length,20)
 assert.ok(listing.includes('모든 학기'));assert.ok(listing.includes('현재 페이지 앞 5개 선택'));assert.ok(listing.includes('aria-label="2페이지"'))
 assert.ok(!pages.includes('<select'));assert.equal((pages.match(/class="cms-page-number"/g)||[]).length,5);assert.ok(pages.includes('aria-label="3페이지" aria-current="page"'))
 for(const html of longPages){assert.ok(html.includes('aria-label="1페이지"'));assert.ok(html.includes('aria-label="17페이지"'));assert.equal((html.match(/aria-current="page"/g)||[]).length,1);assert.ok((html.match(/class="cms-page-number"/g)||[]).length<=7)}
 assert.ok(bulk.includes('1개 공개'));assert.ok(bulk.includes('1개 비공개'));assert.ok(bulk.includes('1개 휴지통으로 이동'));assert.ok(bulk.includes('페이지를 옮겨도 선택 유지'))
 assert.ok(loadingList.includes('자료를 불러오는 중'));assert.ok(!loadingList.includes('조건에 맞는 자료가 없습니다'));assert.ok(!loadingList.includes('0건'));
 assert.ok(failedList.includes('다시 불러오기'));assert.ok(!failedList.includes('조건에 맞는 자료가 없습니다'));
 assert.match(publishedEditor,/<span class="status-badge ready">게시됨<\/span>/);
 assert.match(publishedEditor,/<button class="primary" disabled="">변경사항 게시<\/button>/);
 assert.ok(publishedEditor.includes('aria-label="공지 제목"'));assert.ok(publishedEditor.includes('aria-label="공지 게시 설정"'));assert.ok(publishedEditor.includes('초안 저장됨'));assert.ok(!publishedEditor.includes('추가할 본문 요소'));
 console.log(JSON.stringify({result:'pass',checks:['escaped notice text','safe links','authenticated image path','20-row pagination','order and selection controls']}))
} finally {await rm(target,{force:true})}
