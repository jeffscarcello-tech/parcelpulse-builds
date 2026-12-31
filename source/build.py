#!/usr/bin/env python3
"""Builds dist/app.json + dist/build.txt (for the ParcelPulse auto-updater) and dist/worker.js (the site Worker)."""
import json, base64, subprocess, os, re
from whatsnew import whats_new
here = os.path.dirname(os.path.abspath(__file__)); out = os.path.join(here, '..', 'dist'); os.makedirs(out, exist_ok=True)
v = json.load(open(os.path.join(here, 'version.json')))
build, label = v['build'], v['label']
assert re.fullmatch(r'[A-Za-z0-9._-]{3,40}', build), 'bad build name'
assert "'" not in label and '"' not in label, 'no quotes in label'
sub = lambda t: t.replace('__BUILD__', build).replace('__LABEL__', label)
core = open(os.path.join(here, 'core.js')).read()
html = sub(open(os.path.join(here, 'index.html')).read()).replace('__CORE__', core.replace('</script', '<\\/script'))
ph_cfg = os.path.join(here, 'posthog.json')
if os.path.exists(ph_cfg):   # analytics are optional: no config file, no snippet
    ph = json.load(open(ph_cfg))
    snippet = sub(open(os.path.join(here, 'gen', 'posthog.html')).read()).replace('__PH_TOKEN__', ph['token']).replace('__PH_HOST__', ph['host'])
    assert html.count('</head>') == 1
    html = html.replace('</head>', snippet + '</head>')
sw = sub(open(os.path.join(here, 'sw.js')).read())
news_head, news_sw = whats_new(here, build, 'pp_lastbuild')   # the lines at Update now (news.json)
html = html.replace('</head>', news_head + '</head>', 1); sw += news_sw
svg = open(os.path.join(here, 'icon.svg')).read()
def png(size, square=False):
    src = svg.replace('rx="112" ', '') if square else svg
    r = subprocess.run(['rsvg-convert', '-w', str(size), '-h', str(size)], input=src.encode(), capture_output=True, check=True)
    return base64.b64encode(r.stdout).decode()
manifest = json.dumps({ 'name': 'ParcelPulse', 'short_name': 'ParcelPulse', 'description': 'Your orders and deliveries, straight from your inbox', 'start_url': '/', 'scope': '/', 'display': 'standalone',
  'orientation': 'portrait', 'background_color': '#3352ff', 'theme_color': '#3352ff',
  'icons': [ {'src': f'/icon-192.png?v={build}', 'sizes': '192x192', 'type': 'image/png'},
             {'src': f'/icon-512.png?v={build}', 'sizes': '512x512', 'type': 'image/png', 'purpose': 'any maskable'} ] })
for t in (html, sw): assert '__BUILD__' not in t and '__LABEL__' not in t and '__CORE__' not in t
font = lambda f: { 'type': 'font/woff2', 'b64': base64.b64encode(open(os.path.join(here, 'vendor', f), 'rb').read()).decode() }
app = { 'app': 'parcelpulse', 'build': build, 'label': label, 'html': html, 'sw': sw, 'manifest': manifest, 'icon_svg': svg,
        'i192': png(192), 'i512': png(512, True), 'apple': png(180, True),
        'files': { '/fredoka-600.woff2': font('fredoka-latin-600-normal.woff2'), '/fredoka-700.woff2': font('fredoka-latin-700-normal.woff2'),
                   '/nunito-400.woff2': font('nunito-latin-400-normal.woff2'), '/nunito-700.woff2': font('nunito-latin-700-normal.woff2'), '/nunito-800.woff2': font('nunito-latin-800-normal.woff2') } }
json.dump(app, open(os.path.join(out, 'app.json'), 'w'))
open(os.path.join(out, 'build.txt'), 'w').write(build + '\n')
open(os.path.join(out, 'index.html'), 'w').write(html)
# the site Worker: bundle postal-mime + core.js into one file
tools = os.path.join(here, '..', 'tools')
subprocess.run([os.path.join(tools, 'node_modules', '.bin', 'esbuild'), os.path.join(here, 'workers', 'loader.js'), '--bundle', '--format=esm', '--platform=neutral', '--external:cloudflare:*', '--main-fields=module,main', '--minify', '--outfile=' + os.path.join(out, 'worker.js'), '--log-level=warning'], check=True, env=dict(os.environ, NODE_PATH=os.path.join(tools, 'node_modules')))
print('built', build, label, len(json.dumps(app)), 'bytes')
