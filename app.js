'use strict';
{
/* ===== 設定 ===== */
const CLIENT_ID = '727355417378-cp9odln61hmmu2pf71evgfv7mv855cb6.apps.googleusercontent.com';
const SCOPE = 'https://www.googleapis.com/auth/drive.file';
const FOLDER = 'Comitact';
const DATAFILE = 'comitact-data.json';

/* ===== 小道具 ===== */
const $ = s => document.querySelector(s);
const esc = v => String(v ?? '').replace(/[&<>"']/g, c => ({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
const safe = u => /^https:\/\/[^\s]+$/i.test(u || '') ? u : '';
const uid = p => p + Date.now().toString(36) + Math.random().toString(36).slice(2, 8);
const COLORS = ['#ffe600','#ff6fae','#4fd1ff','#6ee87a','#ffa53d','#b48cff'];
const CNAMES = ['イエロー','ピンク','ブルー','グリーン','オレンジ','パープル'];
const ST = {none:'未チェック', got:'確保', sold:'完売'};
const DEF = {w:.03, h:.02};
const S = {days:[], circles:[], settings:{}, day:null, view:'map', filter:'all', hide:false, paper:false, q:'', sel:null, edit:null, draft:null, tf:{x:0,y:0,s:1}, W:0, H:0, tfs:{}, loaded:false};
const vp = $('#vp'), stage = $('#stage'), img = $('#mapImg'), marks = $('#marks'), tips = $('#tips');
const wide = matchMedia('(min-width:900px)');
let tt; function toast(m){const t=$('#toast');t.textContent=m;t.classList.add('on');clearTimeout(tt);tt=setTimeout(()=>t.classList.remove('on'),2800)}
function arm(btn,fn){if(btn.classList.contains('armed')){fn();return}const t=btn.textContent;btn.classList.add('armed');btn.textContent='もう一度押して削除';setTimeout(()=>{btn.classList.remove('armed');btn.textContent=t},3000)}
const cmp = (a,b) => (a.place||'\uffff').localeCompare(b.place||'\uffff','ja',{numeric:true}) || (a.name||'').localeCompare(b.name||'','ja');
const curDay = () => S.days.find(d => d.id === S.day);
const circle = id => S.circles.find(c => c.id === id);
function normX(v){v=v.trim();if(!v)return'';if(/^@?[A-Za-z0-9_]{1,15}$/.test(v))return'https://x.com/'+v.replace(/^@/,'');if(/^(www\.)?(x|twitter)\.com\//i.test(v))return'https://'+v;return v}
function normU(v){v=v.trim();if(/^www\./i.test(v))return'https://'+v;return v}
const yen = n => n.toLocaleString('ja-JP')+'円';
// 「３，０００円」のような入力も数値にする。空は null、数値にできないものは undefined
function parseYen(v){v=v.normalize('NFKC').replace(/[\s,、¥\\円]/g,'');return v===''?null:/^\d{1,7}$/.test(v)?+v:undefined}
// 完売は買えないので合計に入れない
function daySum(id){let all=0,got=0;for(const c of S.circles)if(c.day===id&&c.price&&c.status!=='sold'){all+=c.price;if(c.status==='got')got+=c.price}return{all,got}}
function remember(){try{localStorage.setItem('comitact.view',JSON.stringify({day:S.day,view:S.view,hide:S.hide,paper:S.paper}))}catch{}}

/* ===== IndexedDB（端末内の保存） ===== */
let idb;
function openDb(){return new Promise((res,rej)=>{const r=indexedDB.open('comitact',1);r.onupgradeneeded=()=>{const d=r.result;d.createObjectStore('recs',{keyPath:'id'});d.createObjectStore('imgs',{keyPath:'id'});d.createObjectStore('meta',{keyPath:'k'})};r.onsuccess=()=>res(r.result);r.onerror=()=>rej(r.error)})}
function tx(store,mode,fn){return new Promise((res,rej)=>{const t=idb.transaction(store,mode),s=t.objectStore(store);const out=fn(s);t.oncomplete=()=>res(out&&'result'in out?out.result:out);t.onerror=()=>rej(t.error)})}
const iget=(st,k)=>tx(st,'readonly',s=>s.get(k));
const iall=st=>tx(st,'readonly',s=>s.getAll());
const iput=(st,v)=>tx(st,'readwrite',s=>{s.put(v)});
const idel=(st,k)=>tx(st,'readwrite',s=>{s.delete(k)});
const iclear=st=>tx(st,'readwrite',s=>{s.clear()});
const M={}; // meta
async function setMeta(k,v){M[k]=v;await iput('meta',{k,v})}

/* ===== レコード ===== */
const R=new Map(); // id -> rec（削除済みも保持）
function derive(){
 const live=[...R.values()].filter(r=>!r.del);
 S.days=live.filter(r=>r.kind==='day').sort((a,b)=>(a.order||0)-(b.order||0));
 S.circles=live.filter(r=>r.kind==='circle');
 const st=R.get('settings');S.settings=st&&!st.del?st:{};
}
async function saveRec(rec){note(R.get(rec.id),rec);rec.u=Date.now();R.set(rec.id,rec);await iput('recs',rec);derive();render();queueSync()}
async function patchRec(id,p){const r=R.get(id);if(!r||r.del)return;await saveRec({...r,...p})}
async function delRec(id){const r=R.get(id);if(!r)return;await saveRec({id,kind:r.kind,del:true})}
async function saveSettings(p){await saveRec({...(R.get('settings')||{}),id:'settings',kind:'settings',...p,del:undefined})}

/* ===== 変更の履歴と取り消し ===== */
// M.undo：新しい順に最大50件。1件は {at, list:[{id,kind,name,t:'set',b:変更前,a:変更後} | {…,t:'del',old:消す前の全体} | {…,t:'new'}]}
const sameV=(a,b)=>JSON.stringify(a??null)===JSON.stringify(b??null);
let undoGrp=null; // 参加日の削除のように、まとめて1件とする間だけ配列になる
function note(old,rec){
 if(rec.kind!=='circle'&&rec.kind!=='day')return;
 const e={id:rec.id,kind:rec.kind,name:(rec.del?old:rec)?.name||''};
 if(rec.del){if(!old||old.del)return;e.t='del';e.old=old}
 else if(!old||old.del)e.t='new';
 else{
  const ks=[...new Set([...Object.keys(old),...Object.keys(rec)])].filter(k=>!['id','kind','u','created','src'].includes(k)&&!sameV(old[k],rec[k]));
  if(!ks.length)return;
  const take=o=>Object.fromEntries(ks.map(k=>[k,o[k]??null]));e.t='set';e.b=take(old);e.a=take(rec);
 }
 undoGrp?undoGrp.push(e):pushUndo([e]);
}
function pushUndo(list){if(!list.length)return;setMeta('undo',[{at:Date.now(),list},...(M.undo||[])].slice(0,50));undoBtnState()}
function undoBtnState(){$('#undoBtn').disabled=!M.undo?.length}
// その後に同じ所がまた変わっている（別の端末の変更を含む）ときは、新しい内容を消さないように取り消せなくする
function canUndo(u){
 const dayOk=id=>{const d=R.get(id);return(d&&!d.del)||u.list.some(e=>e.id===id&&e.t==='del')};
 return u.list.every(e=>{
  const r=R.get(e.id),live=r&&!r.del;
  if(e.t==='del')return!live&&(e.kind==='day'||dayOk(e.old.day));
  if(!live)return false;
  if(e.t==='new')return e.kind!=='day'||!S.circles.some(c=>c.day===e.id);
  return Object.keys(e.a).every(k=>sameV(r[k],e.a[k]))&&(!e.b.day||dayOk(e.b.day));
 });
}
async function undo(u){
 const out=u.list.map(e=>{const r=R.get(e.id),n=e.t==='del'?{...e.old}:e.t==='new'?{id:e.id,kind:e.kind,del:true}:{...r,...e.b};n.u=Math.max(Date.now(),(r?.u||0)+1);return n});
 for(const n of out)R.set(n.id,n);
 await tx('recs','readwrite',s=>{for(const n of out)s.put(n)});
 await setMeta('undo',M.undo.filter(x=>x!==u));
 undoBtnState();derive();render();queueSync();
}
const FLD={name:'サークル名',place:'場所',title:'タイトル',melon:'メロンブックス委託',melonUrl:'メロンブックスの URL',xUrl:'X',color:'マーカーの色',img:'画像',map:'マップ'};
function undoText(u){
 const e=u.list.find(x=>x.kind==='day')||u.list[0],n=u.list.length-1;
 if(e.t==='del')return n?`削除（サークル ${n}件を含む）`:'削除';
 if(e.t==='new')return'追加';
 const yn=v=>v==null?'なし':yen(v),dn=id=>R.get(id)?.name||'削除した参加日';
 return Object.keys(e.a).map(k=>{const b=e.b[k],a=e.a[k];
  if(k==='status')return`${ST[b||'none']} → ${ST[a||'none']}`;
  if(k==='price')return`価格 ${yn(b)} → ${yn(a)}`;
  if(k==='day')return`参加日 ${dn(b)} → ${dn(a)}`;
  if(k==='mk')return!b?'マーカーを配置':!a?'マーカーを削除':'マーカーを移動';
  if(e.kind==='day'&&k==='name')return`名前 ${b} → ${a}`;
  return(FLD[k]||k)+'を変更';
 }).join('、');
}
function renderUndo(){
 const now=new Date().toDateString();
 $('#undoList').innerHTML=(M.undo||[]).map((u,i)=>{const d=new Date(u.at),t=(d.toDateString()===now?'':`${d.getMonth()+1}/${d.getDate()} `)+d.toLocaleTimeString('ja-JP',{hour:'2-digit',minute:'2-digit'});
  return`<li><div><span class="nm">${esc((u.list.find(x=>x.kind==='day')||u.list[0]).name)}</span><span class="what">${t} · ${esc(undoText(u))}</span></div>${canUndo(u)?`<button class="btn" data-undo="${i}">取り消す</button>`:'<span class="late">後で変更あり</span>'}</li>`}).join('')||'<li class="empty" style="display:block">変更の履歴はありません</li>';
}
$('#undoBtn').onclick=()=>{renderUndo();$('#undoDlg').showModal()};
$('#undoClose').onclick=()=>$('#undoDlg').close();
$('#undoList').addEventListener('click',async e=>{
 const b=e.target.closest('[data-undo]');if(!b||b.disabled)return;const u=M.undo[b.dataset.undo];if(!u||!canUndo(u)){renderUndo();return}
 for(const x of document.querySelectorAll('[data-undo]'))x.disabled=true;
 await undo(u);renderUndo();toast('取り消しました');
});
// ファイルから読み込んだ項目のうち、今の内容と違うもの
const changedKeys=c=>c?.src?Object.keys(c.src).filter(k=>!sameV(c[k],c.src[k])&&(k!=='day'||S.days.some(d=>d.id===c.src.day))):[];
async function resetRec(id){
 const c=circle(id),p={};for(const k of changedKeys(c))if(k!=='img'||!c.src.img||await iget('imgs',c.src.img))p[k]=c.src[k];
 await patchRec(id,p);
}

/* ===== 画像 ===== */
const URLS=new Map(),LOADING=new Set();
async function shrink(file,max,q){
 try{const bm=await createImageBitmap(file);const k=Math.min(1,max/Math.max(bm.width,bm.height));
  if(k===1&&file.size<3e6&&/jpe?g|png|webp/.test(file.type))return file;
  const c=document.createElement('canvas');c.width=Math.round(bm.width*k);c.height=Math.round(bm.height*k);
  c.getContext('2d').drawImage(bm,0,0,c.width,c.height);
  const b=await new Promise(r=>c.toBlob(r,'image/jpeg',q));return b||file}catch{return file}}
async function addImage(file,max,q){const blob=await shrink(file,max,q),id=uid('i');await iput('imgs',{id,blob,driveId:null});return id}
function imgURL(id){
 if(!id)return'';if(URLS.has(id))return URLS.get(id);
 if(!LOADING.has(id)){LOADING.add(id);iget('imgs',id).then(r=>{LOADING.delete(id);if(r?.blob){URLS.set(id,URL.createObjectURL(r.blob));render()}})}
 return'';
}

/* ===== 地図の座標変換 ===== */
// 電子ペーパーは書き換えが遅く残像も出るので、指で動かしている間は描き直しを0.12秒に1回までにする
let tfTimer=0,tfAt=0;
function applyTf(){
 if(S.day)S.tfs[S.day]={...S.tf};
 const wait=S.paper&&g?.moved?tfAt+120-performance.now():0;
 if(wait>0){tfTimer||=setTimeout(putTf,wait);return}
 putTf();
}
function putTf(){
 clearTimeout(tfTimer);tfTimer=0;tfAt=performance.now();
 const{x,y,s}=S.tf;stage.style.transform=`translate(${x}px,${y}px) scale(${s})`;stage.style.setProperty('--k',1/s);
 tips.style.transform=`translate(${x}px,${y}px)`;
 if(S.paper&&g?.t==='pinch')tips.hidden=true;
 else if(tips.hidden||tipS!==s){tips.hidden=false;drawTips()}
}
function fitS(){const r=vp.getBoundingClientRect();return Math.min(r.width/S.W,r.height/S.H)||1}
function fit(){if(!S.W)return;const r=vp.getBoundingClientRect();
 // リストを表示している間は大きさが決まらない。マップを開いたときに合わせる
 if(!r.width||!r.height){delete S.tfs[S.day];return}
 // スマートフォンでは、上のスイッチと下の凡例に地図が隠れない大きさにする
 const m=!wide.matches&&r.height>300?56:0,s=Math.min(r.width/S.W,(r.height-m*2)/S.H)||1;S.tf={s,x:(r.width-S.W*s)/2,y:(r.height-S.H*s)/2};applyTf()}
const clampS=s=>Math.max(fitS()*.5,Math.min(s,Math.max(6,fitS()*40)));
function zoomAt(f,cx,cy){const r=vp.getBoundingClientRect();if(cx==null){cx=r.left+r.width/2;cy=r.top+r.height/2}const s=clampS(S.tf.s*f),px=(cx-r.left-S.tf.x)/S.tf.s,py=(cy-r.top-S.tf.y)/S.tf.s;S.tf={s,x:cx-r.left-px*s,y:cy-r.top-py*s};applyTf()}
// 印を置く高さ。スマートフォンで詳細を開いているときは、パネルに隠れない範囲の中にする
function mkY(r){const p=$('#sheet');return !wide.matches&&S.sel?Math.max(60,(innerHeight-55-p.offsetHeight-r.top)*.65):r.height*.38}
function focusMk(m){if(!S.W||!m)return;const r=vp.getBoundingClientRect();let s=Math.min(r.width/(m.w*S.W*10),r.height/(m.h*S.H*10));s=clampS(Math.max(s,fitS()));const cx=(m.x+m.w/2)*S.W,cy=(m.y+m.h/2)*S.H;S.tf={s,x:r.width/2-cx*s,y:mkY(r)-cy*s};applyTf()}
function toImg(cx,cy){const r=vp.getBoundingClientRect();return{x:(cx-r.left-S.tf.x)/S.tf.s/S.W,y:(cy-r.top-S.tf.y)/S.tf.s/S.H}}

/* ===== 指・マウス操作 ===== */
const P=new Map();let g=null;
vp.addEventListener('pointerdown',e=>{
 if(!S.W)return;vp.setPointerCapture(e.pointerId);P.set(e.pointerId,{x:e.clientX,y:e.clientY});
 if(P.size===1){
  const h=e.target.closest('[data-h]'),m=e.target.closest('.mk,.pin,.tip');
  if(S.edit&&S.draft&&m&&m.dataset.id===S.edit.id)g={t:h?h.dataset.h:'mv',sx:e.clientX,sy:e.clientY,m0:{...S.draft},moved:false};
  else g={t:'pan',sx:e.clientX,sy:e.clientY,tf0:{...S.tf},moved:false,target:m?.dataset.id,cl:m?.dataset.cl};
 }else if(P.size===2){const[a,b]=[...P.values()];g={t:'pinch',d0:Math.hypot(a.x-b.x,a.y-b.y)||1,c0:{x:(a.x+b.x)/2,y:(a.y+b.y)/2},tf0:{...S.tf},moved:true}}
});
vp.addEventListener('pointermove',e=>{
 if(!P.has(e.pointerId)||!g)return;P.set(e.pointerId,{x:e.clientX,y:e.clientY});
 if(g.t==='pinch'&&P.size>=2){const[a,b]=[...P.values()],d=Math.hypot(a.x-b.x,a.y-b.y),c={x:(a.x+b.x)/2,y:(a.y+b.y)/2},r=vp.getBoundingClientRect(),s=clampS(g.tf0.s*d/g.d0),px=(g.c0.x-r.left-g.tf0.x)/g.tf0.s,py=(g.c0.y-r.top-g.tf0.y)/g.tf0.s;S.tf={s,x:c.x-r.left-px*s,y:c.y-r.top-py*s};applyTf();return}
 const dx=e.clientX-g.sx,dy=e.clientY-g.sy;if(Math.hypot(dx,dy)>6)g.moved=true;if(!g.moved)return;
 if(g.t==='pan'){S.tf={...g.tf0,x:g.tf0.x+dx,y:g.tf0.y+dy};applyTf();return}
 const fx=dx/S.tf.s/S.W,fy=dy/S.tf.s/S.H,m=g.m0,min=4/S.W,minh=4/S.H;
 if(g.t==='mv')S.draft={...m,x:m.x+fx,y:m.y+fy};
 else if(g.t==='se')S.draft={...m,w:Math.max(min,m.w+fx),h:Math.max(minh,m.h+fy)};
 else if(g.t==='nw'){const w=Math.max(min,m.w-fx),h=Math.max(minh,m.h-fy);S.draft={x:m.x+m.w-w,y:m.y+m.h-h,w,h}}
 drawDraft();
});
function endPtr(e){
 if(!P.has(e.pointerId))return;P.delete(e.pointerId);
 if(g&&g.t==='pinch'){if(P.size===1){const[p]=[...P.values()];g={t:'pan',sx:p.x,sy:p.y,tf0:{...S.tf},moved:true}}else g=null;return}
 if(P.size)return;const G=g;g=null;if(!G||e.type==='pointercancel')return;
 if(G.t==='pan'&&!G.moved){
  if(S.edit){const p=toImg(e.clientX,e.clientY),sz=S.draft||S.settings.size||DEF;S.draft={w:sz.w,h:sz.h,x:p.x-sz.w/2,y:p.y-sz.h/2};renderMarks();placeMsg()}
  else if(G.cl)zoomCluster(CL[G.cl]);
  else if(G.target||(G.target=nearMk(e.clientX,e.clientY)))openDetail(G.target);
  else closeDetail();
 }
}
for(const t of['pointerup','pointercancel'])vp.addEventListener(t,e=>{endPtr(e);if(!g&&S.W)applyTf()});
vp.addEventListener('wheel',e=>{if(!S.W)return;e.preventDefault();zoomAt(Math.exp(-e.deltaY*.0015),e.clientX,e.clientY)},{passive:false});
$('#zIn').onclick=()=>zoomAt(1.5);$('#zOut').onclick=()=>zoomAt(1/1.5);$('#zFit').onclick=fit;
const vpObs=new ResizeObserver(()=>{if(S.W&&!S.tfs[S.day])fit()});vpObs.observe(vp);
wide.addEventListener('change',()=>drawTips());

/* ===== 描画 ===== */
function render(){
 if(S.loaded&&!S.days.find(d=>d.id===S.day))S.day=S.days[0]?.id||null;
 document.body.dataset.view=S.view;
 $('#tMap').setAttribute('aria-pressed',S.view==='map');$('#tList').setAttribute('aria-pressed',S.view==='list');
 renderDays();renderTgl();renderMap();renderList();if(S.sel)renderSheet();
}
function renderDays(){
 const o=S.days.map(d=>`<option value="${esc(d.id)}">${esc(d.name||'無題')}</option>`).join('')||'<option value="">参加日がありません</option>',ds=$('#daySel');
 if(ds.dataset.h!==o){ds.dataset.h=o;ds.innerHTML=o}
 ds.value=S.day||'';
 $('#days').innerHTML=S.days.map(d=>{const n=S.circles.filter(c=>c.day===d.id).length;return`<button class="chip" data-day="${esc(d.id)}" aria-pressed="${d.id===S.day}">${esc(d.name||'無題')}<small>${n}</small></button>`}).join('');
}
// 「確保済みを非表示」のスイッチ。この端末だけの表示の設定で、確保の記録や合計は変えない
function renderTgl(){
 document.documentElement.toggleAttribute('data-paper',S.paper);
 $('[data-tg=paper]').setAttribute('aria-checked',S.paper);
 const n=S.circles.filter(c=>c.day===S.day&&c.status==='got').length;
 for(const b of document.querySelectorAll('[data-tg=hide]')){b.setAttribute('aria-checked',S.hide);b.querySelector('small').textContent=n+'件'}
}
function emptyMap(h,p,btn,act){const me=$('#mapEmpty');me.hidden=false;$('#meH').textContent=h;$('#meP').textContent=p;$('#meP').hidden=!p;const b=$('#meBtn');b.hidden=!btn;b.textContent=btn||'';b.dataset.act=act||'';$('#meLogin').hidden=!(act==='days'&&!M.email);img.removeAttribute('src');img.dataset.a='';S.W=0;marks.innerHTML=''}
function renderMap(){
 const d=curDay();
 if(!S.loaded)return emptyMap('読み込み中…','');
 if(!d)return emptyMap('参加日がありません','','参加日を追加','days');
 if(!d.map)return emptyMap('マップ画像がありません','','マップ画像を選ぶ','map');
 const u=imgURL(d.map);
 if(!u)return emptyMap(M.email?'マップを同期しています…':'マップ画像が見つかりません','','','');
 $('#mapEmpty').hidden=true;
 if(img.dataset.a!==d.map){img.dataset.a=d.map;S.W=0;marks.innerHTML='';img.src=u}
 else renderMarks();
}
img.onload=()=>{S.W=img.naturalWidth;S.H=img.naturalHeight;stage.style.width=S.W+'px';stage.style.height=S.H+'px';const t=S.tfs[S.day];if(t){S.tf={...t};applyTf()}else fit();renderMarks();if(S.pendingFocus){const c=circle(S.pendingFocus);S.pendingFocus=null;if(c?.mk)focusMk(c.mk)}if(S.edit&&S.draft)focusMk(S.draft)};
function mkHtml(c,m,ed){const w=m.w*S.W,h=m.h*S.H;return`<div class="mk ${ed?'none ed':esc(c.status||'none')}${S.sel===c.id&&!ed?' sel':''}" data-id="${esc(c.id)}" style="left:${m.x*S.W}px;top:${m.y*S.H}px;width:${w}px;height:${h}px;--c:${esc(c.color||COLORS[0])};font-size:${Math.max(4,Math.min(w,h)*.75)}px" title="${esc(c.name)}">${ed?'<i data-h="nw"></i><i data-h="se"></i>':''}</div>`}
// マップに出すサークル。詳細を開いているサークルは、場所が分かるように閉じるまで残す
const shown=()=>S.circles.filter(c=>c.day===S.day&&c.mk&&!(S.hide&&c.status==='got'&&S.sel!==c.id));
function renderMarks(){
 if(!S.W){marks.innerHTML='';drawTips();return}
 // 未チェックは1つの層にまとめる。白黒表示では層ごと地図を反転するので、印が重なっても打ち消し合わない
 let h='',inv='';for(const c of shown())if(S.edit?.id!==c.id){const x=mkHtml(c,c.mk,false);if((c.status||'none')==='none')inv+=x;else h+=x}
 h=`<div class="inv">${inv}</div>`+h;
 if(S.edit&&S.draft&&S.edit.day===S.day)h+=mkHtml(S.edit,S.draft,true);
 marks.innerHTML=h;drawTips();
}
/* スマートフォンの印と吹き出し。位置は拡大率だけで決め、動かしたときは全体をずらすだけにする */
let tipS=0,CL=[];
const tipCx=document.createElement('canvas').getContext('2d');
const tipW=(t,f)=>{tipCx.font=f+' system-ui,"Noto Sans JP",sans-serif';return tipCx.measureText(t).width};
// 印の画面上の位置と、中心から端までの長さ
function onScreen(c,s){const m=c.mk;return{c,x:(m.x+m.w/2)*S.W*s,y:(m.y+m.h/2)*S.H*s,rx:m.w*S.W*s/2,ry:m.h*S.H*s/2}}
function drawTips(){
 const s=tipS=S.tf.s;CL=[];
 if(!S.W||S.edit||wide.matches){tips.innerHTML='';return}
 let back='',front='',gs=[];const tgt=[];
 for(const c of shown()){
  const p=onScreen(c,s),st=c.status||'none',sel=S.sel===c.id,big=Math.min(p.rx,p.ry)>=8;
  if(st==='none'||sel)(big||sel?tgt:gs).push(big?p:{...p,rx:9,ry:9,pin:1,r:9,n:1,all:[c]});
  else if(!big)back+=pinHtml(c,p,st);
 }
 // 重なる未チェックの印は、件数を書いた1つの印にまとめる
 for(let hit=true;hit;){hit=false;
  for(let i=0;i<gs.length;i++)for(let j=gs.length-1;j>i;j--){
   const a=gs[i],b=gs[j];if(Math.hypot(a.x-b.x,a.y-b.y)>=a.r+b.r+2)continue;
   const n=a.n+b.n;gs[i]={x:(a.x*a.n+b.x*b.n)/n,y:(a.y*a.n+b.y*b.n)/n,rx:17,ry:17,r:17,n,all:[...a.all,...b.all]};gs.splice(j,1);hit=true}}
 for(const p of gs){
  if(p.n===1){tgt.push(p);continue}
  front+=`<div class="pin cl" data-cl="${CL.push(p.all)-1}" style="left:${p.x}px;top:${p.y}px">${p.n}</div>`}
 const box=[...gs.filter(p=>p.n>1),...tgt].map(p=>({p,l:p.x-p.rx,t:p.y-p.ry,r:p.x+p.rx,b:p.y+p.ry}));
 tgt.sort((a,b)=>(S.sel===b.c.id)-(S.sel===a.c.id)||a.y-b.y||a.x-b.x);
 for(const p of tgt){
  const c=p.c,st=c.status||'none',sel=S.sel===c.id;if(p.pin)front+=pinHtml(c,p,st);
  // 「東1 ア04ab」のホール名はマップで分かるので省く
  const ps=peerSt(c.id),pl=((c.place||'').trim().split(/\s+/).slice(-1)[0]+(ps?' 友'+(ps==='got'?'✓':'✕'):'')).trim(),H=pl?38:24;
  const w=Math.ceil(Math.min(140,Math.max(tipW(pl,'bold 14px'),tipW(c.name,'600 12px'))))+20,g=8;
  const up=p.y-p.ry-g-H,dn=p.y+p.ry+g;
  const at=[['a',p.x-w/2,up],['b',p.x-w/2,dn],['a',p.x-16,up],['a',p.x-w+16,up],['b',p.x-16,dn],['b',p.x-w+16,dn],['r',p.x+p.rx+g,p.y-H/2],['l',p.x-p.rx-g-w,p.y-H/2]]
   .find(([,l,t])=>!box.some(o=>o.p!==p&&l<o.r+2&&l+w>o.l-2&&t<o.b+2&&t+H>o.t-2));
  if(!at&&!sel)continue;const[k,l,t]=at||['a',p.x-w/2,up];
  box.push({l,t,r:l+w,b:t+H});
  front+=`<div class="tip ${k}${sel?' sel':''}" data-id="${esc(c.id)}" style="left:${l}px;top:${t}px;width:${w}px;height:${H}px;--t:${p.x-l-2}px">${pl?`<b>${esc(pl)}</b>`:''}<span>${esc(c.name)}</span></div>`;
 }
 tips.innerHTML=back+front;
}
function pinHtml(c,p,st){return`<div class="pin ${esc(st)}${S.sel===c.id?' sel':''}" data-id="${esc(c.id)}" style="left:${p.x}px;top:${p.y}px;--c:${esc(c.color||COLORS[0])}">${st==='got'?'✓':st==='sold'?'✕':''}</div>`}
// まとめた印を押したら、中のサークルが全て入る大きさまで一度に拡大する
function zoomCluster(cs){
 const r=vp.getBoundingClientRect(),ps=cs.map(c=>onScreen(c,1)),xs=ps.map(p=>p.x),ys=ps.map(p=>p.y),x0=Math.min(...xs),x1=Math.max(...xs),y0=Math.min(...ys),y1=Math.max(...ys);
 const s=clampS(Math.max(S.tf.s*1.8,Math.min((r.width-110)/(x1-x0||1),(r.height-190)/(y1-y0||1),1.6)));
 S.tf={s,x:r.width/2-(x0+x1)/2*s,y:r.height/2-(y0+y1)/2*s};applyTf();
}
// 小さい印は指で正確に押せないので、押した所から24px以内で一番近いサークルを開く
function nearMk(cx,cy){
 if(wide.matches)return;const r=vp.getBoundingClientRect(),x=cx-r.left-S.tf.x,y=cy-r.top-S.tf.y;let id,best=24;
 for(const c of shown()){const p=onScreen(c,S.tf.s),d=Math.hypot(Math.max(0,Math.abs(p.x-x)-p.rx),Math.max(0,Math.abs(p.y-y)-p.ry));if(d<best){best=d;id=c.id}}
 return id;
}
function drawDraft(){const el=marks.querySelector('.mk.ed');if(!el){renderMarks();return}const m=S.draft,w=m.w*S.W,h=m.h*S.H;Object.assign(el.style,{left:m.x*S.W+'px',top:m.y*S.H+'px',width:w+'px',height:h+'px',fontSize:Math.max(4,Math.min(w,h)*.75)+'px'})}

const FILTERS=[['all','すべて'],['none','未チェック'],['got','確保'],['sold','完売'],['nomk','未配置']];
function renderList(){
 const all=S.circles.filter(c=>c.day===S.day),cnt={all:all.length,none:0,got:0,sold:0,nomk:0};
 for(const c of all){cnt[c.status||'none']++;if(!c.mk)cnt.nomk++}
 $('#filters').innerHTML=FILTERS.map(([k,l])=>`<button data-f="${k}" aria-pressed="${S.filter===k}">${l} ${cnt[k]}</button>`).join('');
 const sum=daySum(S.day);
 $('#sum').innerHTML=`<span>合計<b>${yen(sum.all)}</b></span><span>確保<b>${yen(sum.got)}</b></span><span>残り<b>${yen(sum.all-sum.got)}</b></span>`;
 const q=S.q.trim().toLowerCase();
 const hit=all.filter(c=>(S.filter==='all'||(S.filter==='nomk'?!c.mk:(c.status||'none')===S.filter))&&(!q||[c.name,c.place,c.title].join(' ').toLowerCase().includes(q)));
 // 「確保」で絞り込んだときは、確保済みを見たい場合なので隠さない
 const rows=hit.filter(c=>!S.hide||S.filter==='got'||c.status!=='got').sort(cmp),hid=hit.length-rows.length;
 $('#list').innerHTML=rows.length?rows.map(c=>{const st=c.status||'none';return`<li data-id="${esc(c.id)}" class="${st}"><span class="sw ${st==='none'?'':st}" style="--c:${esc(c.color||COLORS[0])}"></span><div><span class="nr"><span class="nm">${esc(c.name)}</span>${c.melon?'<span class="tag">メロン</span>':''}${c.mk?'':'<span class="tag np">未配置</span>'}${peerTag(c)}</span><span class="sub">${esc(c.place||'場所未登録')}${c.price!=null?` · <b class="yen">${yen(c.price)}</b>`:''}${c.title?' · '+esc(c.title):''}</span></div><div class="stb"><button class="got" data-st="got" aria-pressed="${st==='got'}">確保</button><button class="sold" data-st="sold" aria-pressed="${st==='sold'}">完売</button></div></li>`}).join(''):`<li class="empty" style="display:block;cursor:default">${!S.loaded?'読み込み中…':!S.day?'参加日がありません':hid?`確保済みの${hid}件を非表示にしています`:all.length?'該当するサークルはありません':'サークルがありません'}</li>`;
}
// 「品名 1000円 / 品名 各 500円」と書かれたタイトルは、品名と価格に分けて並べる
function itemsHtml(t){return'<ul class="items">'+t.split(' / ').map(x=>{const m=x.match(/^(.+?)\s+((?:各\s*)?[\d,]+円)$/);return m?`<li><span>${esc(m[1])}</span><b>${esc(m[2])}</b></li>`:`<li><span>${esc(x)}</span></li>`}).join('')+'</ul>'}
let sheetHtml='';
function renderSheet(){
 const c=circle(S.sel);if(!c){closeDetail();return}
 const st=c.status||'none',mu=safe(c.melonUrl),xu=safe(c.xUrl),day=S.days.find(d=>d.id===c.day),iu=imgURL(c.img);
 const html=`<h2>${esc(c.name)}</h2><p class="meta">${esc(c.place||'場所未登録')} · ${esc(day?.name||'')}${c.melon&&!mu?'<span class="tag">メロン委託あり</span>':''}${peerTag(c)}</p>${c.title?itemsHtml(c.title):''}
 <label class="price"><span>価格</span><input id="s-price" data-id="${esc(c.id)}" inputmode="numeric" autocomplete="off" enterkeyhint="done" placeholder="未入力"><span>円</span></label>
 <div class="seg">${['none','got','sold'].map(k=>`<button class="${k}" data-st="${k}" aria-pressed="${st===k}">${ST[k]}</button>`).join('')}</div>
 ${iu?`<button class="pic" data-act="pic" aria-label="画像を大きく表示"><img src="${esc(iu)}" alt="${esc(c.name)}の画像"></button>`:c.img?'<p class="meta">画像を同期しています…</p>':''}
 ${mu||xu?`<div class="links">${mu?`<a class="btn melon" href="${esc(mu)}" target="_blank" rel="noopener">メロンブックス</a>`:''}${xu?`<a class="btn x" href="${esc(xu)}" target="_blank" rel="noopener">X</a>`:''}</div>`:''}
 <div class="tools"><button class="btn" data-act="edit">編集</button><button class="btn" data-act="place">${c.mk?'マーカーを調整':'マップに配置'}</button>${c.mk?'<button class="btn" data-act="show">マップで表示</button>':''}<button class="btn warn" data-act="del">削除</button></div>`;
 // 価格の入力中に同期などで描き直しても、打ちかけの値とカーソルを残す
 const old=$('#s-price'),typing=old&&old===document.activeElement&&old.dataset.id===c.id?{v:old.value,a:old.selectionStart,b:old.selectionEnd}:null;
 if(html!==sheetHtml){$('#sheetBody').innerHTML=html;sheetHtml=html;if(typing){const n=$('#s-price');n.value=typing.v;n.focus({preventScroll:true});n.setSelectionRange(typing.a,typing.b)}}
 if(!typing)$('#s-price').value=c.price!=null?c.price.toLocaleString('ja-JP'):'';
}
function openDetail(id){if(S.sel!==id)$('#sheet').scrollTop=0;S.sel=id;renderSheet();$('#sheet').classList.add('open');renderMarks();const c=circle(id);if(c?.mk&&S.W&&S.view==='map'&&c.day===S.day&&!wide.matches){const r=vp.getBoundingClientRect(),cy=(c.mk.y+c.mk.h/2)*S.H*S.tf.s+S.tf.y,cx=(c.mk.x+c.mk.w/2)*S.W*S.tf.s+S.tf.x;if(cy>mkY(r)){S.tf={...S.tf,y:S.tf.y-(cy-mkY(r)),x:S.tf.x+(r.width/2-cx)};applyTf()}}}
function closeDetail(){if(!S.sel)return;$('#s-price')?.blur();S.sel=null;$('#sheet').classList.remove('open');renderMarks()}

/* ===== 操作 ===== */
function setStatus(id,st){const c=circle(id);if(!c)return;const v=(c.status||'none')===st&&st!=='none'?'none':st;patchRec(id,{status:v});if(S.hide&&v==='got')toast(`「${c.name}」を確保にして非表示にしました`)}
function startPlace(c){
 closeDetail();S.edit={id:c.id,day:c.day,name:c.name,color:c.color,status:c.status};S.draft=c.mk?{...c.mk}:null;
 if(S.day!==c.day)S.day=c.day;S.view='map';render();placeMsg();$('#placeBar').classList.add('on');
 if(S.draft)focusMk(S.draft);
}
function placeMsg(){$('#placeMsg').textContent=S.draft?`${S.edit.name}：ドラッグで移動、青い丸でサイズ変更`:`${S.edit.name}：ブースをタップ`;$('#pDel').hidden=!S.draft}
function endPlace(){S.edit=null;S.draft=null;$('#placeBar').classList.remove('on');renderMarks()}
$('#pCancel').onclick=endPlace;
$('#pDel').onclick=()=>{const id=S.edit.id;endPlace();patchRec(id,{mk:null})};
$('#pOk').onclick=async()=>{
 if(!S.draft){toast('ブースをタップしてください');return}
 const id=S.edit.id,r6=v=>+v.toFixed(6),mk={x:r6(S.draft.x),y:r6(S.draft.y),w:r6(S.draft.w),h:r6(S.draft.h)},sz=S.settings.size;
 endPlace();await patchRec(id,{mk});
 if(!sz||sz.w!==mk.w||sz.h!==mk.h)await saveSettings({size:{w:mk.w,h:mk.h}});
 toast('マーカーを保存しました');
};
function setDay(id){S.day=id;closeDetail();if(S.edit&&S.edit.day!==S.day)endPlace();remember();render();$('#list').scrollTop=0}
$('#daySel').onchange=e=>{if(e.target.value)setDay(e.target.value)};
document.addEventListener('click',e=>{
 const day=e.target.closest('[data-day]');if(day){setDay(day.dataset.day);return}
 const f=e.target.closest('[data-f]');if(f){S.filter=f.dataset.f;renderList();return}
 const tg=e.target.closest('[data-tg]');if(tg){const k=tg.dataset.tg;S[k]=!S[k];remember();renderTgl();renderMarks();renderList();return}
 const stb=e.target.closest('[data-st]');
 if(stb){const id=stb.closest('li')?.dataset.id||S.sel;if(id)setStatus(id,stb.dataset.st);return}
 const li=e.target.closest('#list li[data-id]');if(li){const c=circle(li.dataset.id);openDetail(c.id);if(c.mk&&S.W&&matchMedia('(min-width:900px)').matches)focusMk(c.mk);return}
 const a=e.target.closest('[data-act]');if(!a||!a.dataset.act)return;const c=circle(S.sel),act=a.dataset.act;
 if(act==='days')openDays();
 else if(act==='map')pickMap(S.day);
 else if(act==='pic')openPic(a.querySelector('img').src,c.name);
 else if(act==='edit')openForm(c);
 else if(act==='place')startPlace(c);
 else if(act==='show'){S.view='map';render();if(S.W)focusMk(c.mk);else S.pendingFocus=c.id}
 else if(act==='del')arm(a,()=>{closeDetail();delRec(c.id);toast('削除しました')});
});
$('#sheetX').onclick=closeDetail;
// 価格欄から直接ほかのボタンを押したとき、押している間に描き直すとその操作が消える。指を離すまで保存を待つ。
let pressing=false,released=[];
addEventListener('pointerdown',()=>{pressing=true},true);
for(const t of['pointerup','pointercancel'])addEventListener(t,()=>{pressing=false;const f=released;released=[];setTimeout(()=>f.forEach(x=>x()))},true);
$('#sheetBody').addEventListener('change',e=>{
 if(e.target.id!=='s-price')return;const id=e.target.dataset.id,price=parseYen(e.target.value);
 if(price===undefined){toast('価格は数字で入力してください');e.target.value=circle(id)?.price?.toLocaleString('ja-JP')??'';return}
 const go=()=>patchRec(id,{price});pressing?released.push(go):go();
});
$('#sheetBody').addEventListener('keydown',e=>{if(e.target.id==='s-price'&&e.key==='Enter'&&!e.isComposing)e.target.blur()});
addEventListener('keydown',e=>{if(e.key==='Escape'&&!document.querySelector('dialog[open]')){if(S.edit)endPlace();else closeDetail()}});
$('#tMap').onclick=()=>{closeDetail();S.view='map';remember();render();if(S.W&&!S.tfs[S.day])fit()};
$('#tList').onclick=()=>{closeDetail();S.view='list';remember();render()};
$('#q').addEventListener('input',e=>{S.q=e.target.value;renderList()});

/* ===== 画像の拡大表示 ===== */
const pd=$('#picDlg'),pv=$('#picVp'),pi=$('#picImg'),PP=new Map();
let V={x:0,y:0,s:1},pg=null,lastTap=null;
const picFit=()=>Math.min(pv.clientWidth/pi.naturalWidth,pv.clientHeight/pi.naturalHeight);
function picSet(x,y,s){
 const lo=picFit();s=Math.max(lo,Math.min(s,Math.max(3,lo*6)));
 // 画面より小さい向きは中央に置き、大きい向きは端が画面の内側に入らないようにする
 const lim=(p,size,view)=>size<=view?(view-size)/2:Math.min(0,Math.max(view-size,p));
 V={s,x:lim(x,pi.naturalWidth*s,pv.clientWidth),y:lim(y,pi.naturalHeight*s,pv.clientHeight)};
 pi.style.transform=`translate(${V.x}px,${V.y}px) scale(${V.s})`;
}
function picZoom(s,cx,cy,from=V){const lo=picFit();s=Math.max(lo,Math.min(s,Math.max(3,lo*6)));picSet(cx-(cx-from.x)/from.s*s,cy-(cy-from.y)/from.s*s,s)}
// 縦長の画像は、全体を収めると細くなるので、横幅に合わせて上端から見せる
function picStart(){if(!pi.naturalWidth||!pd.open)return;const lo=picFit(),w=Math.min(pv.clientWidth,900);picSet(0,0,pi.naturalWidth*lo<w*.5?w/pi.naturalWidth:lo)}
function openPic(src,name){pi.alt=name+'の画像';PP.clear();pg=lastTap=null;pi.style.visibility='hidden';pd.showModal();pi.onload=()=>{picStart();pi.style.visibility=''};pi.src=src}
const mid=()=>{const[a,b]=[...PP.values()];return{d:Math.hypot(a.x-b.x,a.y-b.y)||1,x:(a.x+b.x)/2,y:(a.y+b.y)/2}};
pv.addEventListener('pointerdown',e=>{
 if(e.button)return;pv.setPointerCapture(e.pointerId);PP.set(e.pointerId,{x:e.clientX,y:e.clientY});
 if(PP.size===1)pg={x:e.clientX,y:e.clientY,v:{...V},moved:false,on:e.target===pi};
 else if(PP.size===2)pg={m:mid(),v:{...V},moved:true};
});
pv.addEventListener('pointermove',e=>{
 if(!PP.has(e.pointerId)||!pg)return;PP.set(e.pointerId,{x:e.clientX,y:e.clientY});
 if(pg.m){if(PP.size<2)return;const m=mid();picZoom(pg.v.s*m.d/pg.m.d,m.x,m.y,{...pg.v,x:pg.v.x+m.x-pg.m.x,y:pg.v.y+m.y-pg.m.y});return}
 const dx=e.clientX-pg.x,dy=e.clientY-pg.y;if(Math.hypot(dx,dy)>6)pg.moved=true;if(pg.moved)picSet(pg.v.x+dx,pg.v.y+dy,pg.v.s);
});
function picEnd(e){
 if(!PP.delete(e.pointerId))return;
 if(PP.size===1){const[p]=[...PP.values()];pg={x:p.x,y:p.y,v:{...V},moved:true};return}
 const G=pg;if(PP.size)return;pg=null;if(!G||G.moved||e.type==='pointercancel'){lastTap=null;return}
 if(!G.on){pd.close();return}
 const t={at:Date.now(),x:e.clientX,y:e.clientY};
 if(lastTap&&t.at-lastTap.at<350&&Math.hypot(t.x-lastTap.x,t.y-lastTap.y)<40){lastTap=null;const lo=picFit();picZoom(V.s>lo*1.4?lo:Math.max(lo*2.5,1),t.x,t.y)}
 else lastTap=t;
}
pv.addEventListener('pointerup',picEnd);pv.addEventListener('pointercancel',picEnd);
pv.addEventListener('wheel',e=>{e.preventDefault();picZoom(V.s*Math.exp(-e.deltaY*.0015),e.clientX,e.clientY)},{passive:false});
$('#picX').onclick=()=>pd.close();
addEventListener('resize',picStart);

/* ===== 登録フォーム ===== */
const fd=$('#formDlg');let editing=null,pickedFile=null;
$('#colors').innerHTML=COLORS.map((c,i)=>`<label><input type="radio" name="color" value="${c}" aria-label="${CNAMES[i]}"><span style="--c:${c}"></span></label>`).join('');
function openForm(c){
 if(!S.days.length){toast('先に参加日を追加してください');openDays();return}
 editing=c||null;pickedFile=null;closeDetail();
 const v=c||{day:S.day,color:S.settings.lastColor||COLORS[0]};
 $('#formH').textContent=c?'サークルを編集':'サークルを追加';
 $('#f-day').innerHTML=S.days.map(d=>`<option value="${esc(d.id)}"${d.id===(v.day||S.day)?' selected':''}>${esc(d.name||'無題')}</option>`).join('');
 $('#f-name').value=v.name||'';$('#f-place').value=v.place||'';$('#f-title').value=v.title||'';$('#f-price').value=v.price!=null?v.price.toLocaleString('ja-JP'):'';$('#f-melon').checked=!!v.melon;$('#f-melonUrl').value=v.melonUrl||'';$('#f-x').value=v.xUrl||'';$('#f-img').value='';$('#f-noimg').checked=false;
 const col=v.color||COLORS[0];for(const r of document.getElementsByName('color'))r.checked=r.value===col;
 const p=$('#f-prev'),u=imgURL(c?.img);if(u){p.src=u;p.style.display='block'}else{p.removeAttribute('src');p.style.display='none'}
 $('#f-noimg').parentElement.style.display=c?.img?'':'none';
 $('#fReset').hidden=!changedKeys(c).length;
 fd.showModal();
}
$('#f-img').onchange=e=>{pickedFile=e.target.files[0]||null;const p=$('#f-prev');if(pickedFile){p.src=URL.createObjectURL(pickedFile);p.style.display='block';$('#f-noimg').checked=false}};
$('#f-melonUrl').addEventListener('input',e=>{if(e.target.value.trim())$('#f-melon').checked=true});
$('#fCancel').onclick=()=>fd.close();
$('#fReset').onclick=async()=>{const id=editing.id;fd.close();await resetRec(id);toast('読み込んだ時の内容に戻しました');openDetail(id)};
$('#form').addEventListener('submit',async e=>{
 e.preventDefault();const mode=e.submitter?.value||'save';
 const name=$('#f-name').value.trim();if(!name){toast('サークル名を入力してください');$('#f-name').focus();return}
 const price=parseYen($('#f-price').value);if(price===undefined){toast('価格は数字で入力してください');$('#f-price').focus();return}
 const data={name,price,place:$('#f-place').value.trim(),title:$('#f-title').value.trim(),melon:$('#f-melon').checked,melonUrl:normU($('#f-melonUrl').value),xUrl:normX($('#f-x').value),day:$('#f-day').value,color:(document.querySelector('[name=color]:checked')||{}).value||COLORS[0]};
 for(const k of['melonUrl','xUrl'])if(data[k]&&!safe(data[k])){toast((k==='xUrl'?'X':'メロンブックス')+'の URL は https:// で始めてください');return}
 const btns=[$('#fSave'),$('#fPlace')];btns.forEach(b=>b.disabled=true);
 try{
  const old=editing;
  if(pickedFile)data.img=await addImage(pickedFile,1400,.85);
  else if($('#f-noimg').checked)data.img=null;
  let rec;
  if(old){if(old.day!==data.day)data.mk=null;rec={...old,...data}}
  else rec={id:uid('c'),kind:'circle',status:'none',mk:null,img:data.img||null,created:Date.now(),...data};
  await saveRec(rec);
  if(data.color!==S.settings.lastColor)await saveSettings({lastColor:data.color});
  fd.close();toast('保存しました');
  if(mode==='place')startPlace(rec);
  else if(S.view==='map'||matchMedia('(min-width:900px)').matches)openDetail(rec.id);
 }catch(err){toast('保存できませんでした：'+(err?.message||err))}
 finally{btns.forEach(b=>b.disabled=false)}
});
$('#addTop').onclick=$('#addBot').onclick=()=>openForm(null);

/* ===== 参加日 ===== */
const dd=$('#dayDlg');
function openDays(){renderDayList();renderPair();dd.showModal()}
function renderDayList(){
 $('#dayList').innerHTML=S.days.map(d=>{const n=S.circles.filter(c=>c.day===d.id).length;return`<li data-d="${esc(d.id)}"><div class="r"><input type="text" value="${esc(d.name||'')}" aria-label="参加日の名前" data-rename></div><div class="r"><label class="btn fl">${d.map?'マップを変更':'マップ画像を選ぶ'}<input type="file" accept="image/*" data-map></label><span style="color:var(--mute);font-size:14px">${n}件 · 合計 ${yen(daySum(d.id).all)}</span><button class="btn warn" data-deld style="margin-left:auto">削除</button></div></li>`}).join('')||'<li class="empty" style="border:0">参加日がありません</li>';
}
$('#dayList').addEventListener('change',e=>{
 const li=e.target.closest('[data-d]');if(!li)return;const id=li.dataset.d;
 if(e.target.matches('[data-rename]'))patchRec(id,{name:e.target.value.trim()||'無題'});
 if(e.target.matches('[data-map]')&&e.target.files[0])setMap(id,e.target.files[0]);
});
$('#dayList').addEventListener('click',e=>{
 const b=e.target.closest('[data-deld]');if(!b)return;const id=b.closest('[data-d]').dataset.d;
 arm(b,async()=>{undoGrp=[];try{for(const c of S.circles.filter(c=>c.day===id))await delRec(c.id);await delRec(id)}finally{const l=undoGrp;undoGrp=null;pushUndo(l)}delete S.tfs[id];renderDayList();toast('参加日を削除しました')});
});
$('#dayAdd').addEventListener('submit',async e=>{
 e.preventDefault();const name=$('#d-new').value.trim()||`${S.days.length+1}日目`;
 const id=uid('d'),order=Math.max(0,...S.days.map(d=>d.order||0))+1;$('#d-new').value='';
 S.day=id;remember();await saveRec({id,kind:'day',name,order,map:null});renderDayList();
});
$('#dayClose').onclick=()=>dd.close();
$('#dayBtn').onclick=openDays;
function pickMap(dayId){const i=document.createElement('input');i.type='file';i.accept='image/*';i.onchange=()=>i.files[0]&&setMap(dayId,i.files[0]);i.click()}
async function setMap(dayId,file){
 toast('マップを読み込み中…');
 try{const id=await addImage(file,6000,.9);delete S.tfs[dayId];await patchRec(dayId,{map:id});toast('マップを登録しました');if(dd.open)renderDayList()}
 catch(err){toast('読み込めませんでした：'+(err?.message||err))}
}

/* ===== ファイルからの読み込み ===== */
// 形式：{comitact:1, days:[{id,name,map}], circles:[{id,day,name,place,title,melon,melonUrl,xUrl,color,mk,img}], images:{id:dataURL}}
// 前回読み込んだ値を src に残し、アプリで変えていない項目だけを新しい値にする。確保・完売と削除はそのまま残す。
const IDRE=/^[\w-]{1,80}$/,STR=['name','place','title','melonUrl','xUrl'];
function cleanMk(m){return m&&['x','y','w','h'].every(k=>Number.isFinite(m[k])&&m[k]>=0&&m[k]<=1)?{x:m.x,y:m.y,w:m.w,h:m.h}:null}
function cleanRec(r,kind,dayIds,imgIds){
 if(!r||!IDRE.test(r.id||''))throw new Error('ID が正しくないデータがあります');
 const pic=v=>imgIds.has(v)?v:null;
 if(kind==='day')return{name:String(r.name||'無題'),map:pic(r.map)};
 if(!dayIds.has(r.day))throw new Error('参加日のないサークルがあります');
 const o={day:r.day,melon:!!r.melon,color:COLORS.includes(r.color)?r.color:COLORS[0],mk:cleanMk(r.mk),img:pic(r.img)};
 for(const k of STR)o[k]=String(r[k]??'');
 if(Number.isInteger(r.price)&&r.price>=0&&r.price<=9999999)o.price=r.price;
 return o;
}
function mergeRec(id,kind,v,n){
 const l=R.get(id),same=sameV;
 if(l?.del)return null;
 if(!l)return{id,kind,...(kind==='day'?{order:Math.max(0,...S.days.map(d=>d.order||0))+1+n}:{status:'none',created:Date.now()+n}),...v,src:v};
 const src=l.src||{},p={};
 for(const k of Object.keys(v))if(!same(v[k],src[k])&&same(l[k],src[k]))p[k]=v[k];
 return Object.keys(p).length||!same(v,src)?{...l,...p,src:v}:null;
}
async function importFile(file){
 let d;try{d=JSON.parse(await file.text())}catch{throw new Error('Comitact のファイルではありません')}
 if(d?.comitact!==1||!Array.isArray(d.days)||!Array.isArray(d.circles))throw new Error('Comitact のファイルではありません');
 const pics=Object.entries(d.images||{}).filter(([id,u])=>IDRE.test(id)&&/^data:image\/(png|jpeg|webp);base64,/.test(u)),imgIds=new Set(pics.map(p=>p[0])),dayIds=new Set(d.days.map(x=>x?.id));
 const out=[];let add=0,upd=0;
 for(const[kind,list]of[['day',d.days],['circle',d.circles]])list.forEach((r,n)=>{
  if(kind==='circle'&&R.get(r?.day)?.del)return; // 削除した参加日のサークルは戻さない
  const isNew=!R.has(r?.id),m=mergeRec(r?.id,kind,cleanRec(r,kind,dayIds,imgIds),n);
  if(m){out.push(m);if(kind==='circle')isNew?add++:upd++}
 });
 const used=new Set(out.flatMap(r=>[r.map,r.img]).filter(Boolean));
 // 画像より先に R へ入れる（同時に動いた同期に、使われていない画像として消されないように）
 const now=Date.now();for(const r of out){r.u=now;R.set(r.id,r)}
 for(const[id,u]of pics)if(used.has(id)&&!(await iget('imgs',id)))await iput('imgs',{id,blob:await(await fetch(u)).blob(),driveId:null});
 await tx('recs','readwrite',s=>{for(const r of out)s.put(r)});
 derive();render();queueSync();
 return{add,upd};
}
$('#importFile').onchange=async e=>{
 const f=e.target.files[0];e.target.value='';if(!f)return;
 toast('読み込み中…');
 try{const{add,upd}=await importFile(f);renderDayList();toast(add||upd?`サークルを ${add}件追加、${upd}件更新しました`:'新しい内容はありませんでした')}
 catch(err){toast('読み込めませんでした：'+(err?.message||err))}
};

/* ===== 共有リンク ===== */
// #share=ID.鍵 で開くと、share/ID.bin（AES-GCM で暗号化した「ファイルから読み込む」と同じ形式）を読み込む。
// 鍵は # より後ろにあるので、サーバーには送られない。一度読み込んだ端末では、もう読み込まない。
// #pair=ID.鍵 は自分用で、データは読み込まずに状況の共有だけを始める。
async function openShare(){
 const m=/^#(share|pair)=([\w-]{1,40})\.([\w-]{43})$/.exec(location.hash);if(!m)return;
 await pairStart(m[2],m[3],m[1]==='pair');
 if(m[1]==='pair')return toast('友人との状況の共有を始めました');
 m.splice(1,1);if(M['share_'+m[1]])return;
 toast('共有されたデータを読み込み中…');
 try{
  const r=await fetch('share/'+m[1]+'.bin');if(!r.ok)throw new Error('共有データが見つかりません');
  const b=new Uint8Array(await r.arrayBuffer()),raw=Uint8Array.from(atob(m[2].replace(/-/g,'+').replace(/_/g,'/')),c=>c.charCodeAt(0));
  const key=await crypto.subtle.importKey('raw',raw,'AES-GCM',false,['decrypt']);
  const d=await crypto.subtle.decrypt({name:'AES-GCM',iv:b.subarray(0,12)},key,b.subarray(12)).catch(()=>{throw new Error('リンクが途中で切れています')});
  const{add,upd}=await importFile(new Blob([d]));await setMeta('share_'+m[1],1);
  toast(add||upd?`サークルを ${add}件追加、${upd}件更新しました`:'新しい内容はありませんでした');
 }catch(err){toast('読み込めませんでした：'+(navigator.onLine?err?.message||err:'通信できる場所で開き直してください'))}
}
addEventListener('hashchange',()=>{if(S.loaded)openShare()});

/* ===== 確保・完売の状況を友人と共有 ===== */
// 公開の MQTT サーバーを中継に使う。1台が止まっていても届くよう、2台に同じ内容を送る。
// 送るのは、ファイルや共有リンクから登録したサークルの ID と確保・完売だけ。リンクの鍵から作った鍵で暗号化する。
// 自分のチェックは変えず、相手の状況は M.peers に分けて持つ。M.pair：{id,topic,key,sid}
const RELAYS=['wss://broker.emqx.io:8084/mqtt','wss://broker.hivemq.com:8884/mqtt'];
const enc=new TextEncoder(),dec=new TextDecoder();
let links=[],pairT=null,pairKey=null;
const hex=b=>[...new Uint8Array(b)].map(x=>x.toString(16).padStart(2,'0')).join('');
const sha=t=>crypto.subtle.digest('SHA-256',enc.encode(t));
function peerSt(id){let r='';for(const p of Object.values(M.peers||{})){if(p.s.includes(id))return'sold';if(p.g.includes(id))r='got'}return M.pair?r:''}
function peerTag(c){const p=peerSt(c.id);return p?`<span class="tag peer">友人：${ST[p]}</span>`:''}
function mySnap(){const g=[],s=[];let t=0;for(const r of R.values())if(r.kind==='circle'){t=Math.max(t,r.u||0);if(r.del||!r.src)continue;if(r.status==='got')g.push(r.id);if(r.status==='sold')s.push(r.id)}return{t,g,s}}
async function pairStart(id,key,own){
 if(M.pair?.id!==id||!!own!==(M.pair.sid==='a')){pairClose();await setMeta('peers',{});
  await setMeta('pair',{id,topic:'comitact/'+hex(await sha(key+'|topic')).slice(0,32),key:hex(await sha(key+'|msg')),sid:own?'a':uid('f')})}
 await pairOpen();render();
}
async function pairOpen(){
 if(!M.pair)return;
 pairKey=await crypto.subtle.importKey('raw',Uint8Array.from(M.pair.key.match(/../g),h=>parseInt(h,16)),'AES-GCM',false,['encrypt','decrypt']);
 if(!links.length)links=RELAYS.map(u=>({u,ws:null}));
 pairCheck();
}
function pairClose(){for(const l of links){const w=l.ws;l.ws=null;w?.close()}links=[]}
function pairCheck(){
 if(!M.pair||!navigator.onLine||document.visibilityState!=='visible')return;
 for(const l of links){
  if(l.ws&&Date.now()-l.seen>75000){const w=l.ws;l.ws=null;w.close()}
  if(!l.ws)relay(l);else if(l.up&&Date.now()-l.seen>25000)l.ws.send(new Uint8Array([0xc0,0]));
 }
}
const mstr=s=>{const b=enc.encode(s);return[b.length>>8,b.length&255,...b]};
function mpkt(h,body){const n=[];let x=body.length;do{let d=x%128;x=x>>7;n.push(x?d|128:d)}while(x);return new Uint8Array([h,...n,...body])}
function relay(l){
 let w;try{w=new WebSocket(l.u,'mqtt')}catch{return}
 let buf=new Uint8Array(0),chain=Promise.resolve();const P0=M.pair;
 Object.assign(l,{ws:w,up:false,ok:0,wait:0,mine:0,seen:Date.now()});w.binaryType='arraybuffer';
 w.onopen=()=>w.send(mpkt(0x10,[...mstr('MQTT'),4,2,0,60,...mstr(uid('cmt'))]));
 w.onclose=w.onerror=()=>{if(l.ws===w){l.ws=null;l.up=false;renderPair()}};
 w.onmessage=e=>{
  if(l.ws!==w)return;l.seen=Date.now();const a=new Uint8Array(e.data),n=new Uint8Array(buf.length+a.length);n.set(buf);n.set(a,buf.length);buf=n;
  for(;;){
   let i=1,len=0,k=0,c;do{if(i>=buf.length)return;c=buf[i++];len+=(c&127)<<k;k+=7}while(c&128&&k<28);
   if(buf.length<i+len)return;const h=buf[0],p=buf.slice(i,i+len);buf=buf.slice(i+len);
   if(h>>4===2){if(p[1]){w.close();return}w.send(mpkt(0x82,[0,1,...mstr(P0.topic+'/+'),0]))}
   else if(h>>4===9){l.up=true;renderPair();setTimeout(()=>{if(l.ws===w)pairSend(l)},1500)}
   else if(h>>4===4){l.ok=l.wait;renderPair()}
   else if(h>>4===3){const tl=p[0]<<8|p[1],sid=dec.decode(p.slice(2,2+tl)).split('/').pop(),d=p.slice(2+tl+(h&6?2:0));chain=chain.then(()=>pairGot(l,sid,d)).catch(()=>{})}
  }
 };
}
async function pairSend(l){
 const w=l.ws,s=mySnap();if(!l.up||!w||s.t<=l.wait||s.t<l.mine)return;l.wait=s.t;
 const iv=crypto.getRandomValues(new Uint8Array(12)),b=new Uint8Array(await crypto.subtle.encrypt({name:'AES-GCM',iv},pairKey,enc.encode(JSON.stringify(s))));
 if(l.ws===w&&w.readyState===1)w.send(mpkt(0x33,[...mstr(M.pair.topic+'/'+M.pair.sid),0,7,...iv,...b]));
}
function pairPush(){if(!M.pair)return;clearTimeout(pairT);pairT=setTimeout(()=>{pairCheck();for(const l of links)pairSend(l)},800)}
async function pairGot(l,sid,b){
 if(!M.pair||b.length<29||!/^\w{1,40}$/.test(sid))return;
 const d=JSON.parse(dec.decode(await crypto.subtle.decrypt({name:'AES-GCM',iv:b.slice(0,12)},pairKey,b.slice(12))));
 const ids=v=>(Array.isArray(v)?v:[]).filter(x=>typeof x==='string').slice(0,2000),n={t:+d.t||0,g:ids(d.g),s:ids(d.s)};
 if(sid===M.pair.sid){l.mine=n.t;return}
 const o=M.peers?.[sid];if(o&&o.t>=n.t)return;
 const st=(p,id)=>p.s.includes(id)?'sold':p.g.includes(id)?'got':'none';
 const ch=o?[...new Set([...o.g,...o.s,...n.g,...n.s])].filter(id=>st(o,id)!==st(n,id)&&circle(id)):[];
 await setMeta('peers',{...(M.peers||{}),[sid]:n});render();renderPair();
 if(ch.length)toast(ch.length===1?`友人が「${circle(ch[0]).name}」を${ST[st(n,ch[0])]}にしました`:`友人が ${ch.length}件の状況を変えました`);
}
function renderPair(){
 $('#pairBox').hidden=!M.pair;if(!M.pair)return;const t=mySnap().t;
 $('#pairMsg').textContent=!links.some(l=>l.up)?'接続していません。通信が戻ると自動でつなぎます。':!links.some(l=>l.up&&(l.ok>=t||l.mine>=t))?'送信中です。':Object.keys(M.peers||{}).length?'接続しています。友人の状況を受け取りました。':'接続しています。友人がリンクを開くのを待っています。';
}
$('#pairStop').onclick=async()=>{
 for(const l of links)if(l.up&&l.ws?.readyState===1)l.ws.send(mpkt(0x31,mstr(M.pair.topic+'/'+M.pair.sid)));
 pairClose();await setMeta('pair',null);await setMeta('peers',null);history.replaceState(null,'',location.pathname);renderPair();render();toast('状況の共有を止めました');
};
setInterval(pairCheck,10000);addEventListener('online',pairCheck);document.addEventListener('visibilitychange',pairCheck);

/* ===== Google ドライブ同期 ===== */
let tok=null,tc=null,syncing=false,busyAt=0,busyShow=false,again=false,qt=null;
try{const t=JSON.parse(localStorage.getItem('comitact.tok')||'null');if(t&&t.exp>Date.now())tok=t}catch{}
const tokOk=()=>tok&&tok.exp>Date.now();
function saveTok(){try{tok?localStorage.setItem('comitact.tok',JSON.stringify(tok)):localStorage.removeItem('comitact.tok')}catch{}}
function setStat(text,cls){const b=$('#syncBtn');if(b.textContent!==text)b.textContent=text;b.className='ib sync '+(cls||'')}
function showStat(){
 // 自動の同期はたいてい数秒で終わる。そのたびに表示が変わらないよう、3秒を超えたときだけ「同期中」を出す
 if(syncing&&(busyShow||!M.lastSync||Date.now()-busyAt>3000))return setStat('同期中','busy');
 if(!M.email)return setStat('ログイン','off');
 if(!navigator.onLine)return setStat('オフライン','off');
 if(!tokOk())return setStat('再ログイン','warn');
 if(S.syncErr)return setStat('同期エラー','err');
 // ドライブへ送っていない変更があれば「同期」、なければ「同期済み」
 if(M.dirty||!M.lastSync)return setStat('同期','todo');
 setStat('同期済み','ok');
}
function loadGis(){return window.google?.accounts?.oauth2?Promise.resolve():new Promise((res,rej)=>{if(!navigator.onLine)return rej(new Error('オフラインのためログインできません'));const s=document.createElement('script');s.src='https://accounts.google.com/gsi/client';s.async=true;s.onload=res;s.onerror=()=>rej(new Error('Google ログインを読み込めませんでした'));document.head.append(s)})}
function initTc(){if(tc||!window.google?.accounts?.oauth2)return;tc=google.accounts.oauth2.initTokenClient({client_id:CLIENT_ID,scope:SCOPE,callback:()=>{},error_callback:()=>{}})}
function signIn(){
 // クリックの直後に呼ぶ（ポップアップが止められないように）
 return new Promise((res,rej)=>{
  initTc();if(!tc)return rej(new Error('Google ログインを読み込めませんでした'));
  tc.callback=r=>{if(r.error)return rej(new Error(r.error_description||r.error));tok={t:r.access_token,exp:Date.now()+(+r.expires_in-120)*1000};saveTok();res()};
  tc.error_callback=e=>rej(new Error(e?.type==='popup_closed'?'ログインがキャンセルされました':e?.message||'ログインできませんでした'));
  tc.requestAccessToken({prompt:M.email?'':'consent',login_hint:M.email||undefined});
 });
}
$('#syncBtn').onclick=async()=>{
 if(syncing)return;
 if(tokOk()){sync(true);return}
 try{if(!window.google?.accounts?.oauth2){await loadGis();toast('もう一度押してログインしてください');return}
  await signIn();sync(true)}
 catch(e){toast(e.message||String(e))}
};
$('#meLogin').onclick=()=>$('#syncBtn').click();
// 期限切れ（または残り5分未満）なら、次のタップやキー操作のときに自動でログインし直す。
// ブラウザは操作の直後でないとログイン画面を開かせないので、操作に便乗する。
let reauthAt=0;
function autoReauth(e){
 if(!M.email||!navigator.onLine||syncing||(tok&&tok.exp-Date.now()>300000))return;
 if(e.target.closest?.('#syncBtn,#meLogin,#acctDlg'))return;
 if(Date.now()-reauthAt<120000||!window.google?.accounts?.oauth2)return;
 reauthAt=Date.now();
 signIn().then(()=>{reauthAt=0;showStat();sync(false)}).catch(()=>{});
}
document.addEventListener('click',autoReauth,true);
document.addEventListener('keydown',autoReauth,true);
async function api(url,o={},as='json'){
 if(!/^https:/.test(url))url='https://www.googleapis.com/drive/v3/'+url;
 const r=await fetch(url,{...o,headers:{...(o.headers||{}),Authorization:'Bearer '+tok.t}});
 if(r.status===401){tok=null;saveTok();const e=new Error('ログインの有効期限が切れました');e.auth=1;throw e}
 if(!r.ok){const detail=(await r.text()).slice(0,300);console.error('Drive',r.status,detail);const e=new Error('Google ドライブのエラー（'+r.status+'）');e.status=r.status;throw e}
 if(as==='blob')return r.blob();if(as==='text')return r.text();return r.status===204?null:r.json();
}
const q=s=>encodeURIComponent(s);
async function findFile(qs){const r=await api('files?q='+q(qs+' and trashed=false')+'&fields=files(id)&spaces=drive');return r.files[0]?.id||null}
async function upload(name,blob,parents){const f=new FormData();f.append('metadata',new Blob([JSON.stringify({name,parents})],{type:'application/json'}));f.append('file',blob);return(await api('https://www.googleapis.com/upload/drive/v3/files?uploadType=multipart&fields=id',{method:'POST',body:f})).id}
// M.dirty は、まだドライブへ送っていない変更の数。アプリを閉じても残す
function queueSync(){pairPush();setMeta('dirty',(M.dirty||0)+1);showStat();clearTimeout(qt);if(M.email)qt=setTimeout(()=>sync(false),2500)}
async function sync(manual){
 if(!M.email&&!manual)return;
 if(syncing){again=true;return}
 if(!navigator.onLine){showStat();if(manual)toast('オフラインです。変更はこの端末に保存されています');return}
 if(!tokOk()){showStat();if(manual)toast('再ログインしてください');return}
 syncing=true;busyAt=Date.now();busyShow=!!manual;showStat();const bt=setTimeout(showStat,3100);
 try{
  await syncOnce();S.syncErr=null;
 }catch(e){
  if(e.status===404){await setMeta('folderId',null);await setMeta('fileId',null)}
  S.syncErr=e;if(manual||!e.auth)toast((e.auth?'':'同期できませんでした：')+e.message);
 }
 clearTimeout(bt);syncing=false;showStat();
 if(again){again=false;sync(false)}
}
async function syncOnce(){
 const sent=M.dirty;
 // 1. アカウントの確認
 const me=(await api('about?fields=user(emailAddress)')).user.emailAddress;
 if(M.email&&M.email!==me){if(!await confirmSwitch(M.email,me))throw new Error('アカウントの切り替えをキャンセルしました');await resetLocal()}
 if(M.email!==me)await setMeta('email',me);
 // クライアントIDが変わると、前のIDで作ったドライブのファイルは開けない。端末のデータは残し、ファイルの記録だけを消して上げ直す
 if(M.clientId!==CLIENT_ID){
  for(const im of await iall('imgs'))if(im.driveId){im.driveId=null;await iput('imgs',im)}
  await setMeta('folderId',null);await setMeta('fileId',null);await setMeta('clientId',CLIENT_ID)}
 // 2. フォルダとデータファイル
 if(!M.folderId)await setMeta('folderId',await findFile(`name='${FOLDER}' and mimeType='application/vnd.google-apps.folder'`)||(await api('files?fields=id',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({name:FOLDER,mimeType:'application/vnd.google-apps.folder'})})).id);
 if(!M.fileId)await setMeta('fileId',await findFile(`name='${DATAFILE}' and '${M.folderId}' in parents`));
 // 3. 端末にしかない画像を先に上げる
 // 取り消しや「読み込んだ時の内容に戻す」で使う画像も、使用中として残す
 const refs=()=>{const s=new Set(),add=o=>{if(o?.map)s.add(o.map);if(o?.img)s.add(o.img)};for(const r of R.values())if(!r.del){add(r);add(r.src)}for(const u of M.undo||[])for(const e of u.list){add(e.old);add(e.b)}return s};
 const put=im=>upload(im.id+(/png/.test(im.blob.type)?'.png':'.jpg'),im.blob,[M.folderId]),fresh=new Set();
 for(const im of await iall('imgs'))if(!im.driveId&&refs().has(im.id)){im.driveId=await put(im);fresh.add(im.id);await iput('imgs',im)}
 // 4. ドライブの内容を読む
 const remote=M.fileId?JSON.parse(await api('files/'+M.fileId+'?alt=media',{},'text')||'{}'):{};
 const rem=new Map((remote.recs||[]).map(r=>[r.id,r]));
 // 5. 新しい方を残して合わせる
 let push=!M.fileId,pulled=false;
 for(const[id,r]of rem){const l=R.get(id);if(!l||r.u>l.u){R.set(id,r);await iput('recs',r);pulled=true}}
 for(const[id,l]of R){const r=rem.get(id);if(!r||l.u>r.u)push=true}
 const images={...(remote.images||{})},used=refs();
 for(const im of await iall('imgs'))if(im.driveId&&images[im.id]!==im.driveId){
  // 別の端末が片づけた画像を、取り消しでまた使うときは上げ直す
  if(used.has(im.id)&&!fresh.has(im.id)&&!(await api('files/'+im.driveId+'?fields=id').catch(e=>{if(e.status===404)return null;throw e}))){im.driveId=await put(im);await iput('imgs',im)}
  images[im.id]=im.driveId;push=true}
 // 6. 使われなくなった画像を片づけ、足りない画像を取ってくる
 for(const id of Object.keys(images))if(!used.has(id)){api('files/'+images[id],{method:'DELETE'},'text').catch(()=>{});delete images[id];push=true}
 for(const im of await iall('imgs'))if(!used.has(im.id)){await idel('imgs',im.id);URLS.delete(im.id)}
 for(const id of used){if(images[id]&&!(await iget('imgs',id))){const blob=await api('files/'+images[id]+'?alt=media',{},'blob');await iput('imgs',{id,blob,driveId:images[id]});pulled=true}}
 // 7. 古い削除記録を捨てる
 const old=Date.now()-90*864e5;for(const[id,r]of R)if(r.del&&r.u<old){R.delete(id);await idel('recs',id);push=true}
 // 8. ドライブへ書く
 if(push){const body=JSON.stringify({v:1,u:Date.now(),recs:[...R.values()],images});
  if(M.fileId)await api('https://www.googleapis.com/upload/drive/v3/files/'+M.fileId+'?uploadType=media',{method:'PATCH',headers:{'Content-Type':'application/json'},body},'text');
  else await setMeta('fileId',await upload(DATAFILE,new Blob([body],{type:'application/json'}),[M.folderId]))}
 // 同期している間に加えた変更は、次の同期まで「未送信」のまま残す
 if(M.dirty===sent)await setMeta('dirty',0);
 await setMeta('lastSync',Date.now());
 if(pulled){derive();render();pairPush()}
}
const ad=$('#acctDlg');
function confirmSwitch(a,b){return new Promise(res=>{$('#acctMsg').textContent=`この端末には ${a} のデータがあります。${b} に切り替えると、この端末のデータを消して ${b} のデータを読み込みます。${a} のドライブのデータは残ります。`;ad.showModal();$('#acctOk').onclick=()=>{ad.close();res(true)};$('#acctNo').onclick=()=>{ad.close();res(false)}})}
async function resetLocal(){R.clear();await iclear('recs');await iclear('imgs');pairClose();for(const k of['folderId','fileId','lastSync','undo','pair','peers'])await setMeta(k,null);undoBtnState();URLS.clear();S.tfs={};derive();render()}
$('#logout').onclick=async()=>{dd.close();if(tok&&window.google?.accounts?.oauth2)google.accounts.oauth2.revoke(tok.t,()=>{});tok=null;saveTok();showStat();toast('ログアウトしました')};
addEventListener('online',()=>{showStat();loadGis().then(initTc).catch(()=>{});sync(false)});
addEventListener('offline',showStat);
document.addEventListener('visibilitychange',()=>{if(document.visibilityState==='visible'&&Date.now()-(M.lastSync||0)>30000)sync(false)});
setInterval(()=>{if(document.visibilityState==='visible')sync(false)},120000);
setInterval(()=>{if(!syncing)showStat()},30000);

/* ===== 起動 ===== */
(async()=>{
 S.paper=/Android|iPhone/.test(navigator.userAgent);try{const v=JSON.parse(localStorage.getItem('comitact.view')||'{}');S.day=v.day||null;S.view=v.view||'map';S.hide=v.hide===true;if(typeof v.paper==='boolean')S.paper=v.paper}catch{}
 render();
 try{idb=await openDb()}catch(e){emptyMap('データを保存できません','');return}
 for(const m of await iall('meta'))M[m.k]=m.v;
 for(const r of await iall('recs'))R.set(r.id,r);
 derive();if(M.dirty==null&&M.lastSync)M.dirty=[...R.values()].some(r=>r.u>M.lastSync)?1:0;S.loaded=true;render();undoBtnState();showStat();
 navigator.storage?.persist?.().catch(()=>{});
 pairOpen().catch(()=>{});openShare();
 if(M.email&&navigator.onLine){loadGis().then(initTc).catch(()=>{});sync(false)}
 else if(navigator.onLine)loadGis().then(initTc).catch(()=>{});
 if('serviceWorker'in navigator&&(location.protocol==='https:'||location.hostname==='localhost')){
  // 新しい版を受け取ったら読み込み直す（入力中のダイアログがあるときは次回に回す）
  const had=!!navigator.serviceWorker.controller;let done=false;
  navigator.serviceWorker.addEventListener('controllerchange',()=>{if(had&&!done&&!document.querySelector('dialog[open]')&&!S.edit){done=true;location.reload()}});
  navigator.serviceWorker.register('sw.js').catch(()=>{});
 }
})();
}
