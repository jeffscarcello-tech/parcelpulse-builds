/* ---- storage: your orders live on the server; this phone keeps a copy for when there's no signal ---- */
const S={mode:"loading",events:{},edits:{},meta:{},log:[],inbox:"parcels@shotpulse.app",fetchedAt:0,offline:false};
const API={key:ls.get("key",""),
 async call(path,opt){opt=opt||{};const r=await fetch("/api/"+path,{method:opt.method||"GET",headers:{"X-PP-Key":API.key,"Content-Type":"application/json"},body:opt.body?JSON.stringify(opt.body):undefined,cache:"no-store"});
  let j={};try{j=await r.json()}catch(e){}
  if(!r.ok){const e=new Error(j.message||j.error||("HTTP "+r.status));e.code=j.error||String(r.status);e.status=r.status;throw e}return j}};
/* writes made with no signal wait here and go out on the next refresh */
let queue=ls.get("queue",[]);
async function send(path,b){try{await API.call(path,{method:"POST",body:b});return true}catch(e){if(!e.status||e.status>=500){queue.push({path,b});ls.set("queue",queue);setStatus("Saved on this phone. It will sync when you're back online.",true)}else if(e.status===401)showLock(e.message);else setStatus("Couldn't save: "+esc(e.message),true);return false}}
async function flush(){if(!queue.length)return;const q=queue;queue=[];ls.set("queue",queue);for(const it of q){try{await API.call(it.path,{method:"POST",body:it.b})}catch(e){if(!e.status||e.status>=500){queue.push(it)}}}ls.set("queue",queue);if(!queue.length)clearStatusIf("Saved on this phone")}
function applyData(d){S.events=Object.fromEntries((d.events||[]).map(e=>[e.id,e]));S.edits=d.edits||{};
 for(const it of queue){if(it.path==="edit"&&it.b.id){if(it.b.data)S.edits[it.b.id]=it.b.data;else delete S.edits[it.b.id]}if(it.path==="event"&&it.b.event)S.events[it.b.event.id]=it.b.event}
 S.meta=d.meta||{};S.log=d.log||[];S.me=d.me||{id:"me",admin:true,name:""};S.people=d.people||null;S.inbox=d.inbox||S.inbox;S.ai=!!d.ai;S.mailer=!!d.mailer;S.mode="ready";S.offline=false}
function loadCache(){const c=ls.get("cache",null);if(c&&c.events){applyData(c);S.fetchedAt=c.at||0;S.offline=true}}
function saveCache(d){try{localStorage.setItem("pp.cache",JSON.stringify(Object.assign({},d,{at:Date.now()})))}catch(e){}}
async function saveEvent(ev){S.events[ev.id]=ev;scheduleRender();await send("event",{event:ev})}
async function saveEdit(id,patch){const cur=Object.assign({},S.edits[id]||{},patch,{at:new Date().toISOString()});for(const k in cur)if(cur[k]===undefined||cur[k]===null||cur[k]==="")delete cur[k];S.edits[id]=cur;scheduleRender();await send("edit",{id,data:cur})}
