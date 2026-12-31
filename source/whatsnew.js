/* ---------- what's new: short lines above Update now, and once after updating ----------
   The lines are in news.json, newest version first. The build puts them in the page and at the end of sw.js, so a page still
   on an older version can ask the site for the newer lines (every site serves /sw.js fresh; no server change needed).
   New people never see it: they have nothing to compare with. A saved value of "off" switches it off (used by the tests). */
var WhatsNew = (function () {
  var LIST = __NEWS__, BUILD = '__NEWS_BUILD__', KEY = '__NEWS_KEY__', MOST = 3, had = false, last = '';
  try { had = localStorage.length > 0; last = localStorage.getItem(KEY) || ''; } catch (e) {}
  /* the lines of every version newer than `since`, newest first, three at most */
  function lines(list, since) {
    var out = [];
    for (var i = 0; i < list.length && list[i].b !== since; i++) for (var j = 0; j < list[i].t.length && out.length < MOST; j++) out.push(String(list[i].t[j]));
    return out;
  }
  /* asks the site what its newer version brings. Never fails: no answer in 4 seconds means no lines */
  function get(build) {
    var ask = fetch('/sw.js?n=' + Date.now(), { cache: 'no-store' }).then(function (r) { return r.ok ? r.text() : ''; }).then(function (t) {
      var m = /\/\*NEWS(\{.*\})NEWS\*\//.exec(t), j = m && JSON.parse(m[1]);
      return j && Array.isArray(j.news) && j.build !== BUILD && (!build || j.build === build) ? lines(j.news, BUILD) : [];
    }).catch(function () { return []; });
    return Promise.race([ask, new Promise(function (r) { setTimeout(function () { r([]); }, 4000); })]);
  }
  function ul(ls) { var u = document.createElement('ul'); u.className = 'wnl'; ls.forEach(function (t) { var li = document.createElement('li'); li.textContent = t; u.appendChild(li); }); return u; }
  /* puts the lines into the app's own "new version" message, under its text (`after`) and above its button */
  function banner(host, after, ls) {
    var old = host.querySelector('.wnl'); if (old) old.remove();
    host.classList.toggle('wnb', ls.length > 0); if (ls.length) after.insertAdjacentElement('afterend', ul(ls));
  }
  /* a pop-up is open, or somebody is typing */
  function inWay() {
    var el = document.elementFromPoint(innerWidth / 2, innerHeight / 2), a = document.activeElement;
    return !!((el && el.closest('[aria-modal="true"],[role="dialog"]')) || (a && /^(INPUT|TEXTAREA|SELECT)$/.test(a.tagName)));
  }
  /* once after an update. True when it has something to say, so the app can leave out its own "Updated" message.
     It waits while a pop-up is open, and while busy() says something is running */
  function after(busy) {
    var mark = function () { try { localStorage.setItem(KEY, BUILD); } catch (e) {} };
    if (last === BUILD || last === 'off') return false;
    var ls = last || had ? lines(LIST, last) : []; if (!ls.length) { mark(); return false; }
    var show = function () {
      if (document.visibilityState !== 'visible' || inWay() || (busy && busy())) { setTimeout(show, 1500); return; }
      try { if (localStorage.getItem(KEY) === BUILD) return; } catch (e) {}   // already shown in another tab
      mark(); var c = document.createElement('div'), h = document.createElement('b'), b = document.createElement('button');
      c.className = 'wn'; c.setAttribute('role', 'status'); h.textContent = 'Updated. What’s new:'; b.type = 'button'; b.textContent = 'OK'; b.onclick = function () { c.remove(); };
      c.appendChild(h); c.appendChild(ul(ls)); c.appendChild(b); document.body.appendChild(c); setTimeout(function () { c.remove(); }, 60000);
    };
    setTimeout(show, 900); return true;
  }
  return { get: get, banner: banner, after: after, lines: lines, list: LIST };
})();
