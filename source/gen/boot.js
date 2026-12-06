/* ---- boot ---- */
(()=>{const m=location.hash.match(/[#&]k=([A-Za-z0-9_-]{16,128})/);
 if(m){API.key=m[1];ls.set("key",m[1]);history.replaceState(null,"",location.pathname)}
 const setManifest=()=>{const l=document.querySelector('link[rel="manifest"]');if(l&&API.key)l.href="/manifest.webmanifest?v="+APP_BUILD+"&k="+encodeURIComponent(API.key)};setManifest();
 loadCache();render();afterUpdate();
 if(!API.key){S.mode="ready";render();showLock()}else refresh();
 document.addEventListener("visibilitychange",()=>{if(document.visibilityState==="visible"){if(Date.now()-S.fetchedAt>60000)refresh();quietUpdateCheck()}});
 addEventListener("online",()=>{refresh();quietUpdateCheck()});
 setInterval(()=>{if(document.visibilityState==="visible")refresh()},3*60*1000);
 setTimeout(quietUpdateCheck,2500);
 if("serviceWorker" in navigator&&(location.protocol==="https:"||/^(localhost|127\.0\.0\.1)$/.test(location.hostname))){navigator.serviceWorker.register("/sw.js").catch(()=>{});navigator.serviceWorker.addEventListener("controllerchange",()=>quietUpdateCheck())}
 window.__PP={S,API,refresh,render,applyData,queue:()=>queue,flush,reportInfo,reportUrl,setKey,liveBuild,quietUpdateCheck,ORD:()=>ORD,core:C};
})();
