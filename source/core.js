/* ParcelPulse core: email-event cleaning, quick reading and order merging. Shared by the app and the server. */
/* ---------- Pure logic: parsing, merging, dates. Exposed as window.PPCore for tests. ---------- */
{
const KINDS=["ordered","processing","shipped","in_transit","out_for_delivery","delivered","ready_for_pickup","picked_up","delayed","cancelled","return_started","return_shipped","return_received","refunded","other"];
const CATS=["shoes","clothing","hockey","sports","electronics","tools","home","toys","books","beauty","food","outdoor","kids","pets","auto","jewelry","office","other"];
const RANK={ordered:0,processing:1,shipped:2,in_transit:2.5,delayed:2.6,out_for_delivery:3,ready_for_pickup:3.1,delivered:4,picked_up:4.1,cancelled:5,return_started:6,return_shipped:7,return_received:8,refunded:9,other:-1};
const CARRIERS=[["ups","UPS"],["canadapost","Canada Post"],["postescanada","Canada Post"],["canada post","Canada Post"],["fedex","FedEx"],["purolator","Purolator"],["dhl","DHL"],["usps","USPS"],["intelcom","Intelcom"],["dragonfly","Dragonfly"],["canpar","Canpar"],["loomis","Loomis"],["gls","GLS"],["uniuni","UniUni"]];
const pad=n=>String(n).padStart(2,"0");
const ymd=d=>d.getFullYear()+"-"+pad(d.getMonth()+1)+"-"+pad(d.getDate());
const okDate=s=>typeof s==="string"&&/^\d{4}-\d{2}-\d{2}$/.test(s)&&!isNaN(parseD(s));
function parseD(s){const [y,m,d]=String(s).split("-").map(Number);const dt=new Date(y,m-1,d);return (dt.getFullYear()===y&&dt.getMonth()===m-1&&dt.getDate()===d)?dt:new Date(NaN)}
function addDays(s,n){const d=parseD(s);d.setDate(d.getDate()+n);return ymd(d)}
function diffDays(a,b){return Math.round((parseD(a)-parseD(b))/864e5)}
function localDay(iso){const d=new Date(iso);return isNaN(d)?null:ymd(d)}
function normKey(s){if(s==null)return "";let k=String(s).toUpperCase().replace(/[^A-Z0-9]/g,"");if(/^\d+$/.test(k))k=k.replace(/^0+/,"");return k}
const BAD_KEYS=new Set(["NA","NONE","NULL","UNKNOWN","TBD","ORDER","TRACKING"]);
function goodKey(k){return k.length>=5&&/\d/.test(k)&&!BAD_KEYS.has(k)}
function carrierFrom(text){const t=String(text||"").toLowerCase();for(const [k,v] of CARRIERS){if(k.length<=4?new RegExp("(^|[^a-z])"+k+"([^a-z]|$)").test(t):t.includes(k))return v}return null}
function carrierFromTracking(n){const t=normKey(n);if(/^1Z[0-9A-Z]{16}$/.test(t))return "UPS";if(/^[A-Z]{2}\d{9}[A-Z]{2}$/.test(t))return "Canada Post";if(/^\d{16}$/.test(t))return "Canada Post";if(/^\d{12}$/.test(t)||/^\d{15}$/.test(t))return null;return null}
function trackUrl(carrier,n){const t=encodeURIComponent(String(n).replace(/\s/g,""));const c=carrier||carrierFromTracking(n)||"";
 switch(c){case "UPS":return "https://www.ups.com/track?loc=en_CA&tracknum="+t;
 case "Canada Post":return "https://www.canadapost-postescanada.ca/track-reperage/en#/search?searchFor="+t;
 case "FedEx":return "https://www.fedex.com/fedextrack/?trknbr="+t;
 case "Purolator":return "https://www.purolator.com/en/shipping/tracker?pin="+t;
 case "DHL":return "https://www.dhl.com/ca-en/home/tracking.html?tracking-id="+t;
 case "USPS":return "https://tools.usps.com/go/TrackConfirmAction?tLabels="+t;
 default:return "https://www.google.com/search?q="+encodeURIComponent((c?c+" ":"")+"tracking "+n)}}
function str(v,max){if(v==null)return null;const s=String(v).replace(/\s+/g," ").trim();if(!s||/^(null|none|n\/a|unknown)$/i.test(s))return null;return s.slice(0,max||120)}
/* Turn whatever came back from Claude (or the quick reader) into a safe event record */
function cleanEvent(raw,meta){raw=raw&&typeof raw==="object"?raw:{};
 const kind=KINDS.includes(raw.kind)?raw.kind:"other";
 let tracking=Array.isArray(raw.tracking)?raw.tracking:(raw.tracking?[raw.tracking]:[]);
 tracking=[...new Set(tracking.map(x=>String(x).replace(/\s/g,"").toUpperCase()).filter(x=>goodKey(normKey(x))).slice(0,6))];
 let items=Array.isArray(raw.items)?raw.items:[];
 items=items.slice(0,10).map(it=>({name:str(it&&it.name,90),qty:Math.max(1,Math.min(99,parseInt(it&&it.qty,10)||1)),price:str(it&&it.price,14)})).filter(it=>it.name);
 const cat=CATS.includes(raw.category)?raw.category:"other";
 let carrier=str(raw.carrier,30);if(carrier){carrier=carrierFrom(carrier)||carrier}
 if(!carrier&&tracking.length)carrier=carrierFromTracking(tracking[0]);
 const order=str(raw.orderNumber,40);
 const ev={v:1,id:String(meta.id),threadId:meta.threadId||null,date:meta.date||new Date().toISOString(),from:str(meta.from,120),fromName:str(meta.fromName,80),subject:str(meta.subject,200),viewUrl:/^https:\/\//.test(meta.viewUrl||"")?meta.viewUrl:null,
  relevant:raw.relevant!==false&&kind!=="other",kind,store:str(raw.store,60),orderNumber:order?order.replace(/^#/,""):null,carrier,tracking,
  eta:okDate(raw.eta)?raw.eta:null,etaEnd:okDate(raw.etaEnd)?raw.etaEnd:null,eventDate:okDate(raw.eventDate)?raw.eventDate:null,
  items,category:cat,total:str(raw.total,14),currency:str(raw.currency,4),pickupAt:str(raw.pickupAt,100),summary:str(raw.summary,110),parser:meta.parser||"claude",scannedAt:new Date().toISOString()};
 if(ev.etaEnd&&ev.eta&&ev.etaEnd<ev.eta)ev.etaEnd=null;
 if(ev.etaEnd&&!ev.eta){ev.eta=ev.etaEnd;ev.etaEnd=null}
 return ev}
/* Quick reader: works with no Claude at all, from subject + body text */
const MONTHS={jan:1,feb:2,mar:3,apr:4,may:5,jun:6,jul:7,aug:8,sep:9,sept:9,oct:10,nov:11,dec:12};
function quickParse(msg){const subj=msg.subject||"";const body=String(msg.body||"").slice(0,6000);const all=(subj+"\n"+body);const low=all.toLowerCase();const sl=subj.toLowerCase();
 const fromAll=((msg.fromName||"")+" "+(msg.from||"")).toLowerCase();
 if(/mailer-daemon|google play|play store|apple\.com|app store|teamsnap|payment confirmation|invoice|statement|subscription|donation/.test(fromAll+" "+sl))return {relevant:false,kind:"other"};
 let kind="other";const t=sl+" "+low.slice(0,400);
 const rules=[[/return.{0,40}(received|processed)|we received your .*return/,"return_received"],[/refund/,"refunded"],[/return.{0,30}(on its way|shipped|in transit)/,"return_shipped"],[/return (label|code)|start(ed)? (a|your) return|return request|shipping label for .*return/,"return_started"],[/cancel/,"cancelled"],[/out for delivery/,"out_for_delivery"],[/pick ?up completed|picked up/,"picked_up"],[/ready for pick ?up/,"ready_for_pickup"],[/delivery notification|avis de livraison/,"delivered"],[/(has been |was |been )?delivered|has arrived|arrived!/,"delivered"],[/delay|exception|rescheduled|attempted/,"delayed"],[/shipped|on its way|on the way|shipping confirmation|in transit|coming your way|scheduled for delivery|we have your package|shipment/,"shipped"],[/working on|being processed|processing|preparing/,"processing"],[/order (confirmation|confirmed|received)|thank you for your order|thanks for your order|confirmation of your order|order #?\w+ confirmed/,"ordered"]];
 for(const [re,k] of rules){if(re.test(sl)){kind=k;break}}
 if(kind==="other")for(const [re,k] of rules){if(re.test(t)){kind=k;break}}
 if(kind==="delayed"&&/scheduled|estimated delivery/.test(t))kind="in_transit";
 const carrier=carrierFrom(fromAll)||carrierFrom(low.slice(0,1500));
 const isCarrierMail=!!carrierFrom(fromAll);
 let store=null;if(!isCarrierMail){store=(msg.fromName||"").replace(/\b(customer ?(support|service)|no-?reply|orders?|notifications?|team|canada)\b/gi,"").replace(/\s+/g," ").trim()||null;if(!store&&msg.from){const dom=msg.from.split("@")[1]||"";const parts=dom.split(".");store=parts.length>1?parts[parts.length-2]:null;if(store)store=store[0].toUpperCase()+store.slice(1)}}
 else{const m=body.match(/\b[Ff]rom:?\s*\*?([A-Z][A-Za-z0-9 &'.-]{2,40}?)\s*(?:\*|\n|$)/);if(m&&!carrierFrom(m[1]))store=m[1].trim().toLowerCase().replace(/\b\w/g,c=>c.toUpperCase())}
 let order=null;const om=all.match(/order\s*(?:number|no\.?|#|:|id)?\s*[:#]?\s*#?\s*([A-Z0-9][A-Z0-9-]{4,24})/i);if(om&&/\d/.test(om[1]))order=om[1];
 const tr=new Set();let m;const reU=/\b1Z[0-9A-Z]{16}\b/g;while((m=reU.exec(all)))tr.add(m[0]);
 const reC=/\b[A-Z]{2}\d{9}[A-Z]{2}\b/g;while((m=reC.exec(all)))tr.add(m[0]);
 const reT=/tracking(?:\s*(?:number|no\.?|#|pin|id))?\s*[:#]?\s*([A-Z0-9]{8,30})\b/gi;while((m=reT.exec(all))){if(/\d{6}/.test(m[1]))tr.add(m[1].toUpperCase())}
 if(order)tr.delete(order.toUpperCase());
 let eta=null;const sent=msg.date?new Date(msg.date):new Date();
 for(const cm of low.matchAll(/(?:estimated delivery|expected|arriv\w*|deliver\w* (?:by|on)|scheduled for delivery)(?=([\s\S]{0,80}))/g)){const c=cm[0]+cm[1];let d=c.match(/(\d{1,2})\/(\d{1,2})\/(\d{4})/);if(d){const dt=new Date(+d[3],+d[1]-1,+d[2]);if(!isNaN(dt))eta=ymd(dt)}
  if(!eta){d=c.match(/(jan|feb|mar|apr|may|jun|jul|aug|sept?|oct|nov|dec)[a-z]*\.?\s+(\d{1,2})(?:,?\s*(\d{4}))?/);if(d){let y=d[3]?+d[3]:sent.getFullYear();const dt=new Date(y,MONTHS[d[1]]-1,+d[2]);if(!d[3]&&dt<new Date(sent.getFullYear(),sent.getMonth()-2,1))dt.setFullYear(y+1);eta=ymd(dt)}}
  if(!eta&&/\btoday\b/.test(c))eta=ymd(sent);if(!eta&&/\btomorrow\b/.test(c)){const dt=new Date(sent);dt.setDate(dt.getDate()+1);eta=ymd(dt)}
  if(eta)break}
 if(!eta&&/scheduled for delivery today|out for delivery/.test(sl))eta=ymd(sent);
 if(!eta&&/scheduled for delivery tomorrow/.test(sl)){const dt=new Date(sent);dt.setDate(dt.getDate()+1);eta=ymd(dt)}
 const relevant=kind!=="other";
 return {relevant,kind,store,orderNumber:order,carrier,tracking:[...tr],eta,items:[],category:"other",summary:subj.slice(0,100)}}
/* Gmail text tidy-up for the prompt: drop link targets but keep tracking numbers found inside links */
function tidyBody(text,max){let t=String(text||"");const found=new Set();const re=/(?:tracknum|trackingnumber|tracking_number|trackingid|tracking-id|trknbr|pin|searchfor|tlabels|tracking)=([A-Za-z0-9]{8,34})/gi;let m;while((m=re.exec(t)))found.add(m[1]);
 t=t.replace(/\[([^\]]*)\]\((https?:[^)]*)\)/g,"$1").replace(/\(\s*https?:[^)\s]*\s*\)/g,"").replace(/https?:\/\/\S+/g,"").replace(/\|/g," ").replace(/[ \t]+/g," ").replace(/\n\s*\n+/g,"\n").replace(/-{4,}/g,"").trim();
 if(t.length>max){const head=t.slice(0,Math.floor(max*.75));const rest=t.slice(Math.floor(max*.75));const keep=rest.split("\n").filter(l=>/track|deliver|arriv|expect|estimat|ship|pick ?up|order|total/i.test(l)).join("\n").slice(0,Math.floor(max*.25));t=head+"\n…\n"+keep}
 if(found.size)t+="\nTracking numbers found in links: "+[...found].join(", ");return t}
/* Merge email events into orders */
function statusClass(k){return ({ordered:"ordered",processing:"ordered",shipped:"moving",in_transit:"moving",delayed:"bad",out_for_delivery:"today",ready_for_pickup:"pickup",delivered:"done",picked_up:"done",cancelled:"bad",return_started:"return",return_shipped:"return",return_received:"return",refunded:"return"})[k]||"moving"}
const LABEL={ordered:"Ordered",processing:"Being packed",shipped:"Shipped",in_transit:"On the road",delayed:"Delayed",out_for_delivery:"Out for delivery",ready_for_pickup:"Ready for pickup",delivered:"Delivered",picked_up:"Picked up",cancelled:"Cancelled",return_started:"Return started",return_shipped:"Return on its way",return_received:"Return received",refunded:"Refunded",other:"Update"};
function stageOf(k){return ({ordered:0,processing:1,shipped:2,in_transit:2,delayed:2,out_for_delivery:3,ready_for_pickup:3,delivered:4,picked_up:4})[k]??-1}
/* Status: returns win (furthest along), then a final cancel; otherwise the least-advanced parcel decides, and an order-level note can push it further */
function pickKind(E){const better=(a,b)=>!a?b:!b?a:(stageOf(b.kind)>stageOf(a.kind)||(stageOf(b.kind)===stageOf(a.kind)&&b.date>=a.date))?b:a;
 const rets=E.filter(e=>/^return|refunded/.test(e.kind));if(rets.length)return rets.reduce((a,b)=>(RANK[b.kind]>RANK[a.kind]||(RANK[b.kind]===RANK[a.kind]&&b.date>=a.date))?b:a).kind;
 const flow=E.filter(e=>stageOf(e.kind)>=0||e.kind==="cancelled");if(!flow.length)return E[E.length-1].kind;
 if(flow[flow.length-1].kind==="cancelled")return "cancelled";
 const live=flow.filter(e=>e.kind!=="cancelled");if(!live.length)return "cancelled";
 const ship=new Map();let orderBest=null;
 for(const e of live){const ts=(e.tracking||[]).map(normKey).filter(goodKey);if(!ts.length){orderBest=better(orderBest,e);continue}for(const t of ts)ship.set(t,better(ship.get(t),e))}
 let shipMin=null;for(const ev of ship.values()){if(!shipMin||stageOf(ev.kind)<stageOf(shipMin.kind)||(stageOf(ev.kind)===stageOf(shipMin.kind)&&ev.date>shipMin.date))shipMin=ev}
 return better(shipMin,orderBest).kind}
function buildOrders(events,edits,today){edits=edits||{};const evs=events.filter(e=>e&&e.relevant!==false&&e.kind&&e.kind!=="other");
 const parent={};const find=x=>{while(parent[x]!==x){parent[x]=parent[parent[x]];x=parent[x]}return x};const add=x=>{if(!(x in parent))parent[x]=x};const union=(a,b)=>{a=find(a);b=find(b);if(a!==b){if(a<b)parent[b]=a;else parent[a]=b}};
 const evKeys=new Map();
 for(const e of evs){const ks=[];const o=normKey(e.orderNumber);if(goodKey(o))ks.push("o:"+o);for(const t of e.tracking||[]){const k=normKey(t);if(goodKey(k))ks.push("t:"+k)}if(e.link)ks.push(String(e.link));if(!ks.length)ks.push("m:"+normKey(e.id));ks.forEach(add);for(let i=1;i<ks.length;i++)union(ks[0],ks[i]);evKeys.set(e,ks)}
 const groups=new Map();for(const e of evs){const r=find(evKeys.get(e)[0]);if(!groups.has(r))groups.set(r,{evs:[],keys:new Set()});const g=groups.get(r);g.evs.push(e);evKeys.get(e).forEach(k=>g.keys.add(k))}
 const out=[];
 for(const g of groups.values()){const E=g.evs.sort((a,b)=>(a.date<b.date?-1:a.date>b.date?1:(RANK[a.kind]??0)-(RANK[b.kind]??0)));
  const keys=[...g.keys].sort();const id=keys.find(k=>k.startsWith("o:"))||keys.find(k=>k.startsWith("t:"))||keys[0];
  let ed={};for(const k of keys){if(edits[k])ed=Object.assign({},edits[k],ed)}
  const tally={};for(const e of E){if(e.store&&!carrierFrom(e.store)){const fromCarrier=!!carrierFrom((e.fromName||"")+" "+(e.from||""));const w=fromCarrier?1:e.parser==="basic"?2:3;tally[e.store]=(tally[e.store]||0)+w}}
  let store=Object.entries(tally).sort((a,b)=>b[1]-a[1])[0]?.[0]||null;
  const carrier=[...E].reverse().find(e=>e.carrier)?.carrier||null;
  const tracking=[...new Set(E.flatMap(e=>e.tracking||[]))];
  const orderNumber=E.find(e=>e.orderNumber)?.orderNumber||null;
  const items=[];const seen=new Set();for(const e of E)for(const it of e.items||[]){const k=String(it.name).toLowerCase().replace(/[^a-z0-9]/g,"").slice(0,40);if(k&&!seen.has(k)){seen.add(k);items.push(it)}}
  const cats={};for(const e of E)if(e.category&&e.category!=="other")cats[e.category]=(cats[e.category]||0)+(e.parser==="basic"?1:2);
  const category=ed.category||Object.entries(cats).sort((a,b)=>b[1]-a[1])[0]?.[0]||"other";
  const total=E.find(e=>e.total)?.total||null;const currency=E.find(e=>e.currency)?.currency||null;
  const pickupAt=[...E].reverse().find(e=>e.pickupAt)?.pickupAt||null;
  let last=E[E.length-1];let kind=pickKind(E);
  const firstDay=localDay(E[0].date);const lastDay=localDay(last.date);
  const orderedDay=localDay((E.find(e=>e.kind==="ordered"||e.kind==="processing")||E[0]).date);
  const shippedEv=E.find(e=>["shipped","in_transit","out_for_delivery","delayed"].includes(e.kind));const shippedDay=shippedEv?localDay(shippedEv.date):null;
  const delEv=[...E].reverse().find(e=>e.kind==="delivered"||e.kind==="picked_up");
  let deliveredDay=delEv?(delEv.eventDate||localDay(delEv.date)):null;
  const etaEv=[...E].reverse().find(e=>e.eta);let eta=etaEv?etaEv.eta:null,etaEnd=etaEv?etaEv.etaEnd:null;
  if(okDate(ed.eta)){eta=ed.eta;etaEnd=null}
  let manual=false;
  if(ed.received&&stageOf(kind)<4&&!/^return|refunded|cancelled/.test(kind)){kind="delivered";deliveredDay=okDate(ed.receivedOn)?ed.receivedOn:today;manual=true}
  const stage=stageOf(kind);
  const isReturn=/^return|refunded/.test(kind);const done=stage===4||isReturn||kind==="cancelled";
  let late=false,stale=false;
  if(!done){const effEnd=etaEnd||eta;if(effEnd&&effEnd<today)late=true;
   const age=diffDays(today,lastDay);if((age>21&&!(eta&&eta>=today))||(effEnd&&diffDays(today,effEnd)>7))stale=true;
   if(okDate(ed.snoozeUntil)&&ed.snoozeUntil>=today)stale=false}
  const name=str(ed.name,60)||store||(carrier?"Package via "+carrier:"Package");
  out.push({id,keys,events:E,store,name,carrier,tracking,orderNumber,items,category,total,currency,pickupAt,kind,stage,done,isReturn,late,stale,manual,eta,etaEnd,firstDay,lastDay,orderedDay,shippedDay,deliveredDay,hidden:!!ed.hidden,note:str(ed.note,500),edit:ed,lastDate:last.date})}
 return out}
/* Our guess for parcels with no date: the carrier's usual ship-to-door time in this inbox */
function transitStats(orders){const per={};const all=[];for(const o of orders){if(o.deliveredDay&&o.shippedDay&&!o.manual){const d=diffDays(o.deliveredDay,o.shippedDay);if(d>=0&&d<40){all.push(d);(per[o.carrier||"?"]=per[o.carrier||"?"]||[]).push(d)}}}
 const med=a=>{const s=[...a].sort((x,y)=>x-y);return s.length?s[Math.floor((s.length-1)/2)]:null};const res={all:med(all)??4,n:all.length,per:{}};for(const k in per)if(per[k].length>=2)res.per[k]=med(per[k]);return res}
function expectedFor(o,stats,today){if(o.done)return null;if(o.eta)return {day:o.eta,end:o.etaEnd,guess:false};if(o.kind==="ready_for_pickup")return {day:o.lastDay>=today?o.lastDay:today,guess:false,pickup:true};if(o.kind==="out_for_delivery")return {day:o.lastDay>=today?o.lastDay:today,guess:false};
 if(o.shippedDay){const t=stats.per[o.carrier]??stats.all;let d=addDays(o.shippedDay,Math.max(1,t));if(d<today)d=today;return {day:d,guess:true}}return null}
globalThis.PPCore={KINDS,CATS,LABEL,ymd,parseD,addDays,diffDays,localDay,normKey,goodKey,carrierFrom,carrierFromTracking,trackUrl,cleanEvent,quickParse,tidyBody,buildOrders,transitStats,expectedFor,statusClass,stageOf,okDate};
}
