"""What's new: reads news.json for the build script and gives back the piece for the page's <head> and the piece for the end of sw.js.
The newest version must be the first entry, so no version goes out without somebody deciding what to tell people ("t": [] = nothing worth telling)."""
import json, os, re


def whats_new(folder, build, key):
    rd = lambda f: open(os.path.join(folder, f), encoding='utf-8').read()
    news = json.loads(rd('news.json'))[:8]
    if news[0]['b'] != build:
        raise SystemExit('news.json: add %s at the top ("t": [] when there is nothing to tell)' % build)
    for n in news:
        if len(n['t']) > 3:
            raise SystemExit('news.json: 0 to 3 lines for ' + n['b'])
        for t in n['t']:
            if len(t) > 110 or re.search(r'[<>]|\*/', t):
                raise SystemExit('news.json: too long, or < > in: ' + t)
    dump = lambda o: json.dumps(o, ensure_ascii=False, separators=(',', ':'))
    js = rd('whatsnew.js').replace('__NEWS__', dump(news), 1).replace('__NEWS_BUILD__', build, 1).replace('__NEWS_KEY__', key, 1)
    return '<style>\n' + rd('whatsnew.css') + '</style>\n<script>\n' + js + '</script>\n', '\n/*NEWS' + dump({'build': build, 'news': news}) + 'NEWS*/\n'
