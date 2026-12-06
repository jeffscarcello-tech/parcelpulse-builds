/* ---- getting your orders from the server ---- */
let refreshing=false;
async function refresh(manual){if(!API.key){showLock();return}if(refreshing)return;refreshing=true;
 const btn=$("#scanBtn");btn.disabled=true;$("#scanLbl").textContent="Refreshing…";
 const before=new Set(Object.keys(S.events));
 try{await flush();const d=await API.call("data");applyData(d);S.fetchedAt=Date.now();saveCache(d);clearStatusIf("Offline");clearStatusIf("Couldn't reach");
  const fresh=Object.values(S.events).filter(e=>!before.has(e.id)&&e.relevant!==false).length;
  if(manual)toast(fresh&&before.size?`${fresh} new update${fresh>1?"s":""}`:"Up to date")}
 catch(e){if(e.status===401)showLock(e.message);else if(e.status===429)setStatus(esc(e.message),true);else{S.offline=true;setStatus(S.fetchedAt?"Offline: showing what this phone saved "+agoTxt(S.fetchedAt):"Couldn't reach ParcelPulse. Check your connection.",true)}}
 finally{refreshing=false;btn.disabled=false;$("#scanLbl").textContent="Refresh";if(S.mode==="loading")S.mode="ready";scheduleRender()}}
const agoTxt=t=>{const m=Math.round((Date.now()-t)/60000);return m<1?"just now":m<60?m+" min ago":m<1440?Math.round(m/60)+" h ago":Math.round(m/1440)+" days ago"};
function showLock(msg){$("#lock").classList.add("on");if(msg)$("#lockMsg").textContent=msg+" Open your private ParcelPulse link on this phone, or paste your key.";setTimeout(()=>{try{$("#keyIn").focus()}catch(e){}},200)}
function setKey(k){k=String(k||"").trim();if(!/^[A-Za-z0-9_-]{16,128}$/.test(k)){toast("That key doesn't look right");return false}API.key=k;ls.set("key",k);$("#lock").classList.remove("on");refresh();return true}
$("#keyGo").onclick=()=>setKey($("#keyIn").value);
$("#keyIn").addEventListener("keydown",e=>{if(e.key==="Enter")setKey($("#keyIn").value)});

/* ---- Settings ---- */
const FWD_QUERY='{subject:(order OR shipped OR shipping OR shipment OR delivery OR delivered OR "on its way" OR "on the way" OR "out for delivery" OR package OR parcel OR tracking OR "pick up" OR pickup OR arriving OR arrived OR return OR refund OR "e-receipt") from:(ups.com OR fedex.com OR purolator.com OR canadapost-postescanada.ca OR canadapost.ca OR narvar.com OR narvarnotify.com OR dragonflyinternational.com OR intelcom.ca OR dhl.com)}';
function renderData(){const n=Object.keys(S.events).length;const relN=Object.values(S.events).filter(e=>e.relevant!==false).length;
 $("#dataStats").textContent=`${n} emails read, ${relN} about orders, ${ORD.length} orders.`+(queue.length?` ${queue.length} change${queue.length>1?"s":""} waiting to sync.`:"")+(S.fetchedAt?` Last synced ${agoTxt(S.fetchedAt)}.`:"");
 $("#inboxAddr").textContent=S.inbox;$("#fwdQuery").value=FWD_QUERY;
 const lm=S.meta.lastMail,cnt=S.meta.mailCount||0,gs=$("#gmStatus");
 if(lm){gs.textContent=`Working: ${cnt} email${cnt===1?"":"s"} received, the last one ${agoTxt(lm)}.`;gs.className="okline"}else{gs.textContent="No forwarded emails yet. Follow the steps below once.";gs.className="warnline"}
 const f=S.meta.fwd;$("#fwdCode").innerHTML=f&&f.code&&!lm?`<p>Gmail confirmation code (${esc(agoTxt(f.at))}):</p><div class="row"><span class="code">${esc(f.code)}</span>${safeUrl(f.link)?`<a class="btn sun small" href="${esc(f.link)}" target="_blank" rel="noopener">Or confirm with this link</a>`:""}</div>`:"";
 $("#mailLog").innerHTML=S.log.length?S.log.map(l=>`<li><b>${esc(l.subject||"(no subject)")}</b><span>${esc(l.result||"")} · ${esc(agoTxt(l.at))}</span></li>`).join(""):`<li><span>Nothing received yet.</span></li>`;
 $("#sumChk").checked=S.meta.summary!==false;$("#sumChk").disabled=!S.mailer;$("#sumTest").disabled=!S.mailer;
 $("#verLine").textContent=`Version ${APP_LABEL} (${APP_BUILD})`}
document.addEventListener("click",async e=>{const b=e.target.closest("[data-copy-el]");if(!b)return;const el=document.getElementById(b.dataset.copyEl);const v=el.value!==undefined&&el.tagName==="TEXTAREA"?el.value:el.textContent;try{await navigator.clipboard.writeText(v);toast("Copied")}catch(err){if(el.select)el.select();toast("Copy blocked; select it and copy")}});
$("#sumChk").onchange=async()=>{S.meta.summary=$("#sumChk").checked;await send("settings",{summary:S.meta.summary});toast(S.meta.summary?"Morning email on":"Morning email off")};
$("#sumTest").onclick=async()=>{$("#sumTest").disabled=true;try{const r=await API.call("summary-test",{method:"POST",body:{}});toast(r.result==="sent"?"Sent. Check your Gmail.":"Couldn't send ("+r.result+")")}catch(e){toast("Couldn't send: "+e.message)}$("#sumTest").disabled=false};
$("#bakBtn").onclick=()=>{const data={app:"parcelpulse",saved:new Date().toISOString(),build:APP_BUILD,events:Object.values(S.events),edits:S.edits};const blob=new Blob([JSON.stringify(data)],{type:"application/json"});const a=document.createElement("a");a.href=URL.createObjectURL(blob);a.download="ParcelPulse backup "+today()+".json";document.body.appendChild(a);a.click();setTimeout(()=>{URL.revokeObjectURL(a.href);a.remove()},1000);toast("Backup saved")};
$("#restFile").onchange=async e=>{const f=e.target.files[0];e.target.value="";if(!f)return;let d;try{d=JSON.parse(await f.text())}catch(err){toast("That file isn't a ParcelPulse backup");return}if(!d||d.app!=="parcelpulse"||!Array.isArray(d.events)){toast("That file isn't a ParcelPulse backup");return}
 try{const r=await API.call("import",{method:"POST",body:{events:d.events,edits:d.edits||{}}});toast(`Restored ${r.events} emails`);refresh()}catch(err){toast("Couldn't restore: "+err.message)}};
$("#forgetBtn").onclick=()=>{ls.set("key","");ls.set("cache",null);API.key="";S.events={};S.edits={};render();showLock("Signed out.")};
let wipeArm=0;$("#wipeBtn").onclick=async()=>{if(Date.now()-wipeArm>4000){wipeArm=Date.now();$("#wipeBtn").textContent="Tap again to erase everything";setTimeout(()=>{$("#wipeBtn").textContent="Erase everything"},4000);return}
 $("#wipeBtn").disabled=true;try{await API.call("wipe",{method:"POST",body:{confirm:"ERASE"}});S.events={};S.edits={};toast("All erased");refresh()}catch(err){toast("Couldn't erase: "+err.message)}$("#wipeBtn").disabled=false;$("#wipeBtn").textContent="Erase everything";render()};

/* ---- updates: the server says which build is current ---- */
const APP_BUILD="__BUILD__",APP_LABEL="__LABEL__";
async function liveBuild(){const r=await fetch("/api/health?t="+Date.now(),{cache:"no-store"});if(!r.ok)throw new Error("server");const j=await r.json();return j.build}
async function applyUpdate(b){ls.set("updTo",{b,at:Date.now()});try{const reg=await navigator.serviceWorker.getRegistration();if(reg)await Promise.race([reg.update(),new Promise(r=>setTimeout(r,4000))])}catch(e){}try{const ks=await caches.keys();await Promise.all(ks.map(k=>caches.delete(k)))}catch(e){}location.reload()}
$("#updCheck").onclick=async()=>{if(navigator.onLine===false){toast("Check for updates needs a connection");return}$("#updCheck").disabled=true;try{const b=await liveBuild();if(!b||b===APP_BUILD)toast("You have the latest version ("+APP_BUILD+")");else{toast("Updating to "+b+"…");applyUpdate(b)}}catch(e){toast("Could not check right now")}$("#updCheck").disabled=false};
let lastQuiet=0;
async function quietUpdateCheck(){if(Date.now()-lastQuiet<8000||navigator.onLine===false)return;lastQuiet=Date.now();try{const b=await liveBuild();if(b&&b!==APP_BUILD&&ls.get("updSeen","")!==b){$("#updTxt").textContent="A new version is ready ("+b+")";$("#upd").classList.add("on");$("#updBtn").onclick=()=>{ls.set("updSeen",b);$("#updBtn").textContent="Updating…";applyUpdate(b)}}}catch(e){}}
function afterUpdate(){const u=ls.get("updTo",null);if(!u)return;if(u.b===APP_BUILD){ls.set("updTo",null);setTimeout(()=>toast("Updated to "+APP_BUILD),600)}else if(Date.now()-u.at<120000&&!u.retried){u.retried=true;ls.set("updTo",u);setTimeout(()=>applyUpdate(u.b),3000)}else ls.set("updTo",null)}

/* ---- Report a problem: a short form, then a ready-to-send email ----
   Gmail on iPhone drops line breaks when it sends, so each part starts with a marker (1) 2) •) and still reads in order. */
const REPORT_TO="support@shotpulse.app";
function reportInfo(){const ua=navigator.userAgent||"";
 const dev=/iPhone/.test(ua)?"iPhone":/iPad/.test(ua)||(navigator.platform==="MacIntel"&&navigator.maxTouchPoints>1)?"iPad":/Android/.test(ua)?(/Mobile/.test(ua)?"Android phone":"Android tablet"):/Mac/.test(ua)?"Mac":/Windows/.test(ua)?"Windows":"Other";
 const ios=ua.match(/OS (\d+)[_.](\d+)/),and=ua.match(/Android ([\d.]+)/);const os=ios&&/iPhone|iPad/.test(ua)?"iOS "+ios[1]+"."+ios[2]:and?"Android "+and[1]:"";
 const inst=(window.matchMedia&&matchMedia("(display-mode: standalone)").matches)||navigator.standalone?"home-screen app":"browser";
 return ["Build: "+APP_BUILD+" (v"+APP_LABEL+")","Device: "+dev+(os?" ("+os+")":""),"Opened as: "+inst,"Screen: "+screen.width+"x"+screen.height+", window "+innerWidth+"x"+innerHeight,"Page: "+(tab||"")+(location.hash||""),"Online: "+(navigator.onLine===false?"no":"yes"),"Emails / orders / on the way: "+Object.keys(S.events).length+" / "+ORD.length+" / "+ORD.filter(isActive).length,"Waiting to sync: "+queue.length+" · Last email: "+(S.meta.lastMail?agoTxt(S.meta.lastMail):"none"),"Time: "+new Date().toString(),"Browser: "+ua].join("\n")}
function reportUrl(what,expected){const clean=v=>String(v||"").trim().replace(/\s*[\r\n]+\s*/g," / ").slice(0,1000);
 const body="1) What happened: "+clean(what)+"\n\n2) What I expected: "+clean(expected)+"\n\n— Details for the fix (please leave) —\n"+reportInfo().split("\n").map(l=>"• "+l).join("\n");
 return "mailto:"+REPORT_TO+"?subject="+encodeURIComponent("ParcelPulse problem ("+APP_BUILD+")")+"&body="+encodeURIComponent(body).replace(/%0A/g,"%0D%0A")}
function reportProblem(what,expected){location.href=reportUrl(what,expected);setTimeout(()=>toast("If no email opened, write to "+REPORT_TO),1200)}
function reportSheet(){openSheet(`<button class="circ x" type="button" data-close aria-label="Close">×</button><div class="repbox"><h3 id="sheetTitle" style="font-size:28px">Report a problem</h3>
 <label for="repWhat">What happened?</label><textarea id="repWhat" maxlength="1000" style="height:96px" placeholder="e.g. My Canada Post parcel arrived but still shows On the road."></textarea>
 <label for="repExp">What did you expect?</label><textarea id="repExp" maxlength="1000" style="height:72px" placeholder="e.g. It to move to Arrived."></textarea>
 <p style="color:var(--muted);font-weight:600;font-size:14px">Next, your email app opens with this filled in, plus your version and phone type. Just tap Send. No order details are included.</p>
 <div class="cardacts"><button class="btn plain" type="button" data-close>Cancel</button><button class="btn sun" type="button" id="repGo">Open email</button></div></div>`);
 $("#repGo").onclick=()=>{const w=$("#repWhat").value,x=$("#repExp").value;closeSheet();reportProblem(w,x)}}
$("#repBtn").onclick=reportSheet;
