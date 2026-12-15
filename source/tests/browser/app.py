# Browser tests for ParcelPulse against the real Worker running locally: phone (390) and desktop (1280), light and dark.
import subprocess, json, sys, time, os
from playwright.sync_api import sync_playwright
HERE = os.path.dirname(os.path.abspath(__file__)); SHOTS = os.path.join(HERE, '..', '..', '..', 'shots'); os.makedirs(SHOTS, exist_ok=True)
KEY = 'k_test_1234567890abcdef'
def server(port, seed=True, appfile=None):
    env = dict(os.environ); 
    if appfile: env['APPFILE'] = appfile
    p = subprocess.Popen(['node', os.path.join(HERE, 'serve.mjs'), str(port), 'seed' if seed else 'empty'], stdout=subprocess.PIPE, text=True, env=env)
    while True:
        l = p.stdout.readline()
        if not l: raise SystemExit('server failed')
        if l.startswith('READY'): return p, l.split()[1]
fails = []
def ok(c, m):
    print(('ok   ' if c else 'FAIL ') + m)
    if not c: fails.append(m)
FIXED = "(()=>{const T=new Date('2026-12-05T14:00:00').getTime();const D=Date;const off=T-D.now();class FD extends D{constructor(...a){if(a.length)super(...a);else super(D.now()+off)}static now(){return D.now()+off}};window.Date=FD;})();"
def page(b, url, w, h, dark=False, key=True):
    ctx = b.new_context(viewport={'width': w, 'height': h}, color_scheme='dark' if dark else 'light', reduced_motion='reduce')
    # PostHog's script is not reachable from the test machine: serve a stand-in that keeps the init options for checking
    ctx.route('https://us-assets.i.posthog.com/**', lambda r: r.fulfill(status=200, content_type='application/javascript', body='window.__phInit=(window.posthog._i||[])[0];'))
    pg = ctx.new_page(); errs = []
    pg.on('pageerror', lambda e: errs.append(str(e)))
    pg.on('console', lambda m: errs.append(m.text) if m.type == 'error' else None)
    pg.add_init_script(FIXED)
    pg.goto(url + ('#k=' + KEY if key else ''), wait_until='domcontentloaded'); pg.wait_for_timeout(1500)
    return ctx, pg, errs
srv, URL = server(8791)
try:
  with sync_playwright() as p:
    b = p.chromium.launch()
    # 1) phone, with the key link
    ctx, pg, errs = page(b, URL, 390, 844)
    ok(pg.evaluate('location.hash') == '', 'key removed from the address after opening the link')
    ok(pg.evaluate("localStorage.getItem('pp.key')") == json.dumps(KEY), 'key kept on this phone')
    ph = pg.evaluate("""()=>{const i=window.__phInit;if(!i)return null;const o=i[1];
      const ev=o.before_send({event:'$pageview',properties:{$current_url:'https://x.test/#k=SECRETKEY123456789',$referrer:'https://x.test/#k=SECRETKEY123456789'},$set_once:{$initial_current_url:'https://x.test/#k=SECRETKEY123456789'}});
      return {host:o.api_host,replay:o.disable_session_recording,mask:o.mask_all_text,json:JSON.stringify(ev)}}""")
    ok(ph is not None and ph['host'] == 'https://us.i.posthog.com', 'PostHog starts with the US host')
    ok(ph is not None and ph['replay'] is True and ph['mask'] is True, 'PostHog: no session replay, text masked')
    ok(ph is not None and 'SECRETKEY' not in ph['json'] and '#k=' not in ph['json'], 'PostHog events never carry the app key')
    head = pg.inner_text('#headBig'); ok('on the way' in head or 'today' in head, 'headline: ' + head)
    ok(pg.locator('.card').count() >= 3, 'order cards shown')
    ok(not pg.is_visible('#lock'), 'not locked')
    ov = pg.evaluate('document.documentElement.scrollWidth - innerWidth'); ok(ov <= 0, 'no sideways scroll at 390')
    pg.screenshot(path=SHOTS + '/web_phone.png', full_page=True)
    # Got it -> saved on server
    pg.click('.card:has-text("Prairie Hockey Shop") [data-got]'); pg.wait_for_timeout(800)
    r = pg.evaluate(f"fetch('/api/data',{{headers:{{'X-PP-Key':'{KEY}'}}}}).then(r=>r.json()).then(j=>Object.values(j.edits).some(e=>e.received))"); ok(r, 'Got it saved to the server')
    # Seen it -> leaves the main screen, shows in History
    pg.click('[data-tab=active]'); pg.wait_for_timeout(200)
    ok(pg.locator('#cards [data-seen]').count() >= 1, 'arrived parcels wait on the main screen with Seen it')
    sid = pg.get_attribute('#cards [data-seen]>>nth=0', 'data-seen'); n0 = pg.locator('#cards .card').count()
    pg.click('#cards [data-seen]>>nth=0'); pg.wait_for_timeout(500)
    ok(pg.locator('#cards .card').count() == n0 - 1 and pg.locator(f'#cards [data-seen="{sid}"]').count() == 0, 'Seen it clears it from the main screen')
    pg.click('[data-tab=arrived]'); pg.wait_for_timeout(200)
    ok('History' in pg.inner_text('#tabs') and pg.locator('#cards .card').count() >= 1, 'it shows in History')
    r = pg.evaluate(f"fetch('/api/data',{{headers:{{'X-PP-Key':'{KEY}'}}}}).then(r=>r.json()).then(j=>Object.values(j.edits).some(e=>e.seen))"); ok(r, 'Seen it saved to the server')
    pg.screenshot(path=SHOTS + '/history.png'); pg.click('[data-tab=active]'); pg.wait_for_timeout(200)
    # settings
    pg.click('#setBtn'); pg.wait_for_timeout(500)
    ok(pg.is_visible('#gmailCard'), 'settings open from header')
    ok('parcels@shotpulse.app' in pg.inner_text('#inboxAddr'), 'inbox address shown')
    ok('No forwarded emails yet' in pg.inner_text('#gmStatus'), 'gmail status before any email')
    ok(pg.inner_text('#verLine').startswith('Version 1.') and 'pp-' not in pg.inner_text('#verLine'), 'version shown plainly: ' + pg.inner_text('#verLine'))
    pg.click('#updCheck'); pg.wait_for_timeout(700); ok('latest version' in pg.inner_text('#toast'), 'check for updates: latest')
    pg.click('#repBtn'); pg.wait_for_timeout(300); ok(pg.is_visible('#repWhat'), 'report a problem box opens')
    url = pg.evaluate("__PP.reportUrl('a\\nb','c')"); ok(url.startswith('mailto:support@shotpulse.app?subject=ParcelPulse%20problem') and '%0D%0A' in url, 'report email address, subject and line breaks')
    pg.keyboard.press('Escape')
    pg.screenshot(path=SHOTS + '/web_settings.png', full_page=False)
    # home-screen icon keeps the key
    ok(('k=' + KEY) in pg.evaluate("document.querySelector('link[rel=manifest]').href"), 'home-screen manifest link carries the key')
    # people: add a person, open their link
    pg.fill('#pName', 'Sam'); pg.fill('#pGmail', 'sam.example@gmail.com'); pg.click('#addPerson button[type=submit]'); pg.wait_for_timeout(1000)
    link = pg.input_value('#newLinkTxt') if pg.locator('#newLinkTxt').count() else ''
    ok('#k=' in link and 'Sam' in pg.inner_text('#peopleList'), 'person added, link shown, listed in People')
    pg.screenshot(path=SHOTS + '/web_people.png', full_page=False)
    ctx2 = b.new_context(viewport={'width': 390, 'height': 844}); pg2 = ctx2.new_page(); pg2.add_init_script(FIXED)
    pg2.goto(URL + '#k=' + link.split('#k=')[1]); pg2.wait_for_timeout(1500)
    ok(not pg2.is_visible('#lock') and pg2.locator('.card').count() == 0 and 'No orders yet' in pg2.inner_text('#headBig'), "Sam's link opens Sam's own empty list")
    pg2.click('#setBtn'); pg2.wait_for_timeout(400)
    ok("Sam's list" in pg2.inner_text('#peopleCard') and not pg2.is_visible('#addPerson'), 'Sam sees whose list it is, cannot add people')
    ok('sam.example@gmail.com' in pg2.inner_text('#gmFrom'), "Sam's Gmail shown in the setup card")
    ctx2.close()
    # add a package by hand
    pg.evaluate("scrollTo(0,0)"); pg.click('#addBtn'); pg.fill('#adStore', 'Marketplace seller'); pg.fill('#adTrack', 'LX123456789CA'); pg.click('#addForm button[type=submit]'); pg.wait_for_timeout(800)
    r = pg.evaluate(f"fetch('/api/data',{{headers:{{'X-PP-Key':'{KEY}'}}}}).then(r=>r.json()).then(j=>j.events.some(e=>e.store==='Marketplace seller'))"); ok(r, 'manual package saved to the server')
    ok(not [e for e in errs if 'favicon' not in e], 'no page errors: ' + '; '.join(errs[:3]))
    # offline: changes wait, then sync
    pg.evaluate("()=>{const e=Object.values(__PP.S.events).find(x=>(x.tracking||[]).includes('LX123456789CA'));const d=new Date(Date.now()+3*864e5).toISOString().slice(0,10);__PP.S.events['cp:LX123456789CA']={v:1,id:'cp:LX123456789CA',date:new Date().toISOString(),from:'canadapost.ca',fromName:'Canada Post tracking',subject:'Canada Post tracking',relevant:true,kind:'in_transit',carrier:'Canada Post',tracking:['LX123456789CA'],eta:d,items:[],category:'other',summary:'Item in transit · Kamloops, BC',parser:'carrier'};__PP.render()}"); pg.wait_for_timeout(300)
    ok('from Canada Post tracking' in pg.inner_text('body'), 'real Canada Post date shown on the card')
    pg.screenshot(path='/home/claude/pp/shots/cp_card.png')
    pg.click('[data-tab=all]'); pg.evaluate("()=>{Object.values(__PP.S.events).forEach(e=>{e.preview='Hi there\\nYour order shipped. Thank you!'});__PP.render()}"); pg.click('.card [data-open]>>nth=0'); pg.wait_for_timeout(300)
    ok(pg.locator('details.rd').count() >= 1, 'Read the email here is offered'); pg.locator('details.rd summary').first.click(); pg.wait_for_timeout(200)
    ok('Your order shipped' in pg.inner_text('details.rd pre'), 'email text shows inside the app')
    pg.screenshot(path='/home/claude/pp/shots/read_email.png'); pg.click('[data-close]'); pg.wait_for_timeout(200)
    ctx.set_offline(True); pg.click('[data-tab=all]'); pg.click('.card [data-open]>>nth=0'); pg.wait_for_timeout(300); pg.fill('#edNote', 'offline note'); pg.click('#editForm button[type=submit]'); pg.wait_for_timeout(500)
    ok(pg.evaluate('__PP.queue().length') == 1, 'offline change waits on the phone')
    ctx.set_offline(False); pg.evaluate('__PP.refresh(true)'); pg.wait_for_timeout(1200)
    ok(pg.evaluate('__PP.queue().length') == 0, 'waiting change synced when back online')
    r = pg.evaluate(f"fetch('/api/data',{{headers:{{'X-PP-Key':'{KEY}'}}}}).then(r=>r.json()).then(j=>Object.values(j.edits).some(e=>e.note==='offline note'))"); ok(r, 'offline note reached the server')
    # reload offline: shows saved copy (service worker + cache)
    pg.reload(); pg.wait_for_timeout(1500); ctx.set_offline(True); pg.reload(); pg.wait_for_timeout(1500)
    ok(pg.locator('.card').count() >= 3, 'opens with no signal and shows saved orders')
    ctx.set_offline(False); ctx.close()
    # 2) desktop dark
    ctx, pg, errs = page(b, URL, 1280, 900, dark=True)
    ok(pg.evaluate('document.documentElement.scrollWidth - innerWidth') <= 0, 'no sideways scroll at 1280')
    pg.screenshot(path=SHOTS + '/web_desktop_dark.png', full_page=False)
    ok(not errs, 'desktop no errors ' + '; '.join(errs[:3])); ctx.close()
    # 3) no key: locked; wrong key; then right key
    ctx, pg, errs = page(b, URL, 390, 844, key=False)
    ok(pg.is_visible('#lock'), 'locked without the link')
    pg.fill('#keyIn', 'wrongwrongwrongwrong'); pg.click('#keyGo'); pg.wait_for_timeout(800); ok(pg.is_visible('#lock'), 'wrong key stays locked')
    pg.fill('#keyIn', KEY); pg.click('#keyGo'); pg.wait_for_timeout(1000); ok(not pg.is_visible('#lock') and pg.locator('.card').count() >= 3, 'right key opens')
    pg.click('#setBtn'); pg.click('#forgetBtn'); pg.wait_for_timeout(300); ok(pg.is_visible('#lock'), 'sign out locks again')
    ctx.close()
    b.close()
finally:
    srv.terminate()
# 4) new version banner: serve an older build, then switch server to a newer one
import shutil
d = json.load(open(os.path.join(HERE, '..', '..', '..', 'dist', 'app.json')))
newer = dict(d); newer['build'] = d['build'] + 'x'; newer['label'] = '9.9'; open('/tmp/pp_newer.json', 'w').write(json.dumps(newer))
srv, URL = server(8792)
try:
  with sync_playwright() as p:
    b = p.chromium.launch(); ctx, pg, errs = page(b, URL, 390, 844)
    ok(not pg.is_visible('#upd'), 'no update banner on the current build')
    pg.evaluate("""fetch('/admin',{method:'POST',body:(()=>{const f=new FormData();f.append('pw','pw-test');return f})()})""")
    srv2 = None
    # install newer through admin from the page context
    pg.evaluate("async (t)=>{const f=new FormData();f.append('pw','pw-test');f.append('f',new Blob([t]),'a.json');return (await fetch('/admin',{method:'POST',body:f})).text()}", json.dumps(newer))
    pg.wait_for_timeout(16000)  # loader re-reads D1 every 15 s
    pg.evaluate('__PP.quietUpdateCheck()'); pg.wait_for_timeout(800)
    ok(pg.is_visible('#upd') and pg.inner_text('#updTxt') == 'Version 9.9 is ready', 'banner: ' + pg.inner_text('#updTxt'))
    pg.wait_for_timeout(500)
    g = pg.evaluate('''()=>{const u=document.getElementById('upd').getBoundingClientRect(),bt=document.getElementById('updBtn');return {l:u.left,r:innerWidth-u.right,h:u.height,bo:bt.scrollWidth>bt.clientWidth+1,bh:bt.getBoundingClientRect().height}}''')
    ok(abs(g['l'] - g['r']) < 2, 'banner centered %s' % g)
    ok(not g['bo'] and g['bh'] < 60 and g['h'] < 110, 'button fits on one line %s' % g)
    pg.screenshot(path='/home/claude/pp/shots/upd_phone.png')
    pg.set_viewport_size({'width': 1280, 'height': 800}); pg.wait_for_timeout(400)
    g = pg.evaluate('''()=>{const u=document.getElementById('upd').getBoundingClientRect();return {l:u.left,r:innerWidth-u.right,w:u.width}}''')
    ok(abs(g['l'] - g['r']) < 2 and g['w'] <= 441, 'banner centered on desktop %s' % g)
    pg.screenshot(path='/home/claude/pp/shots/upd_desktop.png')
    b.close()
finally:
    srv.terminate()
print('FAILURES: ' + str(len(fails)) if fails else 'ALL BROWSER TESTS PASS')
sys.exit(1 if fails else 0)
