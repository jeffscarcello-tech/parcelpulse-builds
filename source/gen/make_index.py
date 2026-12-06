import re
src=open('/home/claude/parcelpulse/index.html').read()
def cut(s,a,b,new,inclusive_end=True):
    i=s.index(a); j=s.index(b,i)
    if inclusive_end: j+=len(b)
    return s[:i]+new+s[j:]
s=src
# ---- head ----
s=s.replace('<meta name="viewport" content="width=device-width, initial-scale=1">','<meta name="viewport" content="width=device-width, initial-scale=1, viewport-fit=cover">\n<meta name="theme-color" content="#3352ff">\n<meta name="apple-mobile-web-app-capable" content="yes">\n<meta name="mobile-web-app-capable" content="yes">\n<meta name="apple-mobile-web-app-title" content="ParcelPulse">\n<meta name="apple-mobile-web-app-status-bar-style" content="black-translucent">\n<link rel="manifest" href="/manifest.webmanifest?v=__BUILD__">\n<link rel="icon" href="/icon.svg?v=__BUILD__" type="image/svg+xml">\n<link rel="apple-touch-icon" href="/apple-touch-icon.png?v=__BUILD__">')
s=re.sub(r'<link rel="preconnect"[^\n]*\n<link rel="preconnect"[^\n]*\n<link href="https://fonts.googleapis.com[^\n]*\n','',s)
fonts='''@font-face{font-family:Fredoka;font-weight:600;font-display:swap;src:url(/fredoka-600.woff2?v=__BUILD__) format("woff2")}
@font-face{font-family:Fredoka;font-weight:700;font-display:swap;src:url(/fredoka-700.woff2?v=__BUILD__) format("woff2")}
@font-face{font-family:Nunito;font-weight:400;font-display:swap;src:url(/nunito-400.woff2?v=__BUILD__) format("woff2")}
@font-face{font-family:Nunito;font-weight:600 700;font-display:swap;src:url(/nunito-700.woff2?v=__BUILD__) format("woff2")}
@font-face{font-family:Nunito;font-weight:800;font-display:swap;src:url(/nunito-800.woff2?v=__BUILD__) format("woff2")}
'''
s=s.replace(':root{color-scheme:light dark;',fonts+':root{color-scheme:light dark;',1)
s=s.replace('.top{background:var(--blue);color:#fff;position:relative;overflow:hidden}','.top{background:var(--blue);color:#fff;position:relative;overflow:hidden;padding-top:max(clamp(24px,3.6vw,52px),calc(env(safe-area-inset-top,0px) + 14px))}')
# ---- header buttons ----
s=s.replace('<span id="scanLbl">Check email</span>','<span id="scanLbl">Refresh</span>')
s=s.replace('<path d="M3 6h18v12H3z" fill="none" stroke="currentColor" stroke-width="2.4"/><path d="M3 7l9 6 9-6" fill="none" stroke="currentColor" stroke-width="2.4"/>','<path d="M20 12a8 8 0 1 1-2.3-5.6M20 4v5h-5" fill="none" stroke="currentColor" stroke-width="2.6" stroke-linecap="round" stroke-linejoin="round"/>')
s=s.replace('<button class="btn ghost small" id="stopBtn" type="button" hidden>Stop</button>','<button class="btn ghost small" id="setBtn" type="button" aria-label="Settings">Settings</button>')
s=s.replace('<p id="lastCheck">Your orders, straight from your inbox</p>','<p id="lastCheck">Your orders, straight from your inbox</p>')
# ---- footer settings ----
footer_new=open('/home/claude/pp/gen/footer.html').read()
s=cut(s,'<footer class="band foot">','</footer>',footer_new)
# ---- core script ----
core_i=s.index('<script>'); core_j=s.index('</script>',core_i)+len('</script>')
s=s[:core_i]+'<script>\n__CORE__\n</script>'+s[core_j:]
# ---- app script replacements ----
s=cut(s,"/* ---- storage: the page's db, or this device as a fallback ---- */","\n/* ---- status line ---- */",open('/home/claude/pp/gen/store.js').read()+"\n/* ---- status line ---- */")
s=cut(s,"/* ---- Gmail scan ---- */","\n/* ---- confetti ---- */",open('/home/claude/pp/gen/refresh.js').read()+"\n/* ---- confetti ---- */")
s=s.replace('$("#scanBtn").onclick=()=>scan();$("#deepBtn").onclick=()=>{$("#setDetails").open=false;scrollTo({top:0,behavior:"smooth"});scan({deep:true})};\n$("#stopBtn").onclick=()=>abortCtl&&abortCtl.abort();\n','$("#scanBtn").onclick=()=>refresh(true);$("#setBtn").onclick=()=>{$("#setDetails").open=true;$("#setDetails").scrollIntoView({behavior:"smooth"})};\n')
s=s.replace('$("#winSel").value=String(ls.get("win",45));$("#winSel").onchange=()=>ls.set("win",+$("#winSel").value);\n$("#autoChk").checked=ls.get("auto",true);$("#autoChk").onchange=()=>ls.set("auto",$("#autoChk").checked);\n','')
i=s.index('let wipeArm=0;$("#wipeBtn").onclick=async()=>{if(Date.now()-wipeArm>4000){wipeArm=Date.now();$("#wipeBtn").textContent="Tap again to erase everything";setTimeout(()=>{$("#wipeBtn").textContent="Clear all saved data"}'); j=s.index('render()};\n',i)+len('render()};\n'); s=s[:i]+s[j:]
s=s.replace('setInterval(()=>{if(!scanning)scheduleRender()},5*60*1000);','setInterval(()=>{if(!refreshing)scheduleRender()},5*60*1000);')
s=cut(s,"/* ---- boot ---- */","})();\n",open('/home/claude/pp/gen/boot.js').read())
# lastCheck text: based on fetchedAt / lastMail
s=s.replace('const lc=S.meta.lastScan?new Date(S.meta.lastScan):null;$("#lastCheck").textContent=lc&&!isNaN(lc)?`Checked ${C.ymd(lc)===t?"today":nice(C.ymd(lc))} at ${lc.toLocaleTimeString([],{hour:"numeric",minute:"2-digit"})}`:"Your orders, straight from your inbox"}',
 'const lc=S.meta.lastMail?new Date(S.meta.lastMail):null;$("#lastCheck").textContent=lc&&!isNaN(lc)?`Last email ${C.ymd(lc)===t?"today":nice(C.ymd(lc))} at ${lc.toLocaleTimeString([],{hour:"numeric",minute:"2-digit"})}`:"Your orders, straight from your inbox"}')
s=s.replace('if(!ORD.length){big.textContent="No orders found yet";sub.textContent="Tap Check email and we\'ll go find them";return}','if(!ORD.length){big.textContent="No orders yet";sub.textContent="Forward order emails from Gmail and they appear here (Settings shows how)";return}')
i=s.index('function renderData(){'); j=s.index('\n',i)+1; s=s[:i]+s[j:]
s=s.replace('<p class="small" id="footNote">','<p class="small" id="footNoteOld" hidden>')
open('/home/claude/pp/source/index.html','w').write(s)
print('ok',len(s))
