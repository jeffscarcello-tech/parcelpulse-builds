/* ---------- what's new: short lines above Update now, or once after updating ----------
   The lines are in news.json, newest version first. The build puts them in the page and at the end of sw.js, so a page still
   on an older version can ask the site for the newer lines (every site serves /sw.js fresh; no server change needed).
   Nobody sees the same list twice: what was on the screen above Update now is not shown again after the update.
   New people never see it: they have nothing to compare with. A saved value of "off" switches it off (used by the tests). */
var WhatsNew = (function () {
  var LIST = __NEWS__, BUILD = '__NEWS_BUILD__', KEY = '__NEWS_KEY__', MOST = 3, had = false, last = '', asked = '', old = false;
  try { had = localStorage.length > 0; last = localStorage.getItem(KEY) || ''; } catch (e) {}
  /* the lines of every version newer than `since`, newest first, three at most */
  function lines(list, since) {
    var out = [];
    for (var i = 0; i < list.length && list[i].b !== since; i++) for (var j = 0; j < list[i].t.length && out.length < MOST; j++) out.push(String(list[i].t[j]));
    return out;
  }
  function at(b) { for (var i = 0; i < LIST.length; i++) if (LIST[i].b === b) return i; return -1; }
  /* the build the site names, or this page's own when the site names an older one: for a minute or two after an update the
     answer can still come from the old copy, and that is not a new version */
  function now(b) { return b && b !== BUILD && at(b) >= 0 ? BUILD : b; }
  /* asks the site what its newer version brings. Never fails: no answer in 4 seconds means no lines */
  function get(build) {
    var ask = fetch('/sw.js?n=' + Date.now(), { cache: 'no-store' }).then(function (r) { return r.ok ? r.text() : ''; }).then(function (t) {
      var m = /\/\*NEWS(\{.*\})NEWS\*\//.exec(t), j = m && JSON.parse(m[1]);
      old = !!j && j.build !== BUILD && now(j.build) === BUILD;
      if (!j || !Array.isArray(j.news) || now(j.build) === BUILD || (build && j.build !== build)) return [];
      asked = j.build; return lines(j.news, BUILD);
    }).catch(function () { return []; });
    return Promise.race([ask, new Promise(function (r) { setTimeout(function () { r([]); }, 4000); })]);
  }
  function ul(ls) { var u = document.createElement('ul'); u.className = 'wnl'; ls.forEach(function (t) { var li = document.createElement('li'); li.textContent = t; u.appendChild(li); }); return u; }
  /* puts the lines into the app's own "new version" message, under its text (`after`) and above its button */
  function banner(host, after, ls) {
    var old = host.querySelector('.wnl'); if (old) old.remove();
    host.classList.toggle('wnb', ls.length > 0); if (!ls.length) return;
    var u = ul(ls); after.insertAdjacentElement('afterend', u);
    mark(u, asked);
  }
  /* remembers that these lines were really on the screen (an app can hold its message back during a game or a row) */
  function mark(u, b) {
    if (!u || !u.isConnected) return;
    if (!u.getClientRects().length || document.hidden) return void setTimeout(function () { mark(u, b); }, 300);
    try { localStorage.setItem(KEY + '_told', b || asked); } catch (e) {}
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
    var told = ''; try { told = localStorage.getItem(KEY + '_told') || ''; } catch (e) {}
    var from = at(told) >= 0 && (at(last) < 0 || at(told) < at(last)) ? told : last;   // what the message above Update now already said
    var ls = last || had ? lines(LIST, from) : []; if (!ls.length) { mark(); return false; }
    var show = function () {
      if (document.visibilityState !== 'visible' || inWay() || (busy && busy())) { setTimeout(show, 1500); return; }
      try { if (localStorage.getItem(KEY) === BUILD) return; } catch (e) {}   // already shown in another tab
      mark(); var c = document.createElement('div'), h = document.createElement('b'), b = document.createElement('button');
      c.className = 'wn'; c.setAttribute('role', 'status'); h.textContent = 'Updated. What’s new:'; b.type = 'button'; b.textContent = 'OK'; b.onclick = function () { c.remove(); };
      c.appendChild(h); c.appendChild(ul(ls)); c.appendChild(b); document.body.appendChild(c); setTimeout(function () { c.remove(); }, 60000);
    };
    setTimeout(show, 900); return true;
  }
  return { get: get, banner: banner, shown: mark, after: after, lines: lines, list: LIST, now: now, stale: function () { return old; } };
})();
