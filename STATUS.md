# ParcelPulse — status

Order and delivery tracker. Gmail forwards order and shipping emails to parcels@shotpulse.app; the site Worker reads each one and the phone app shows a road of trucks, a delivery calendar, order cards, insights, and a morning email.

## Installed
| Site | Address | App build | Loader | How to check |
|---|---|---|---|---|
| Test | https://parceltest.shotpulse.app | pp-20261231b (v1.10.1: what's new shows once) | l10 | D1 `parcelpulsetest`: `SELECT k, v FROM appmeta WHERE k IN ('ghbuild','ghlast')`; `/api/health` |
| Live | not set up yet | — | — | — |

## Done
- v1.0: web app, site Worker, updater, Gmail forwarding, AI reading, morning email; 48 order emails moved over from the artifact version.
- v1.1 + loader l2: **People**: the main link adds people (name + Gmail) in Settings and gets a private link for each; each person sees only their own orders, Gmail code and email log. Data rows have an `owner` (main = `me`); version-1 rows and edits moved to `me` automatically. Home-screen fix: the manifest link carries the phone key so the home-screen icon opens signed in.

- v1.6 + loader l9: **Real Canada Post dates** from the Canada Post Developer Portal (production app with the Shipping Tracking product; key, secret and customer number are Worker secrets CP_KEY, CP_SECRET, CP_CUSTOMER). OAuth token from `/prod/devportal-portaildesdeveloppeurs/cpc-api-native-oauth-provider/oauth2/token` on api.canadapost-postescanada.ca (client_credentials, scope merchant); lookup `/tracking/v1/pins/{pin}/summaries`. Canada Post parcels from the last 45 days are checked at most every 2 hours (hourly timer, and when the app opens); results are stored per person and added to the app's data as updates with id `cp:<pin>`. Purolator and UPS still use our guess.

- v1.9: **PostHog analytics** (project 818686, US Cloud). Snippet in `source/gen/posthog.html`, token and host in `source/posthog.json` (no file = no snippet). Pageviews, page leaves and clicks only; no session replay, all text and attributes masked, anonymous visitors (no profiles), and the `#k=` key stripped from every URL before an event is sent. Each event carries `app_build`. Test site only so far.

## How it works
- **Emails in:** Gmail filter → forward to `parcels@shotpulse.app` → Cloudflare Email Routing → `parcelpulsetest` Worker `email()` → Workers AI reads it (basic reader if AI fails) → D1 `events`. Only mail forwarded from the Gmail address in the `FORWARDERS` secret is read. Gmail's "confirm forwarding" email is caught and its code shown in Settings.
- **App:** single-file PWA served from D1 (updater installs `test/app.json`). Private: phones need the link with the app key (`#k=…`, kept in localStorage, sent as `X-PP-Key`). Offline: last data cached on the phone; changes made offline wait and sync.
- **Morning email:** hourly cron; after 6 AM Winnipeg, only when something is arriving, due, ready for pickup or arrived yesterday. Sent with the Email Routing `send_email` binding `MAILER` to `SUMMARY_TO`.
- **Order logic:** `source/core.js` is shared by the app and the Worker (same merging and dates everywhere).

## Resources (ParcelPulse owns only these)
- GitHub `jeffscarcello-tech/parcelpulse-builds` (public). Push to `test/` → webhook/cron → `parcelpulse-updater` installs into D1. The updater also copies `test/worker.js` into D1 (`appmeta.workercode` + `workersha`) so Claude can deploy the site Worker through the Cloudflare connector from there.
- D1 `parcelpulsetest` (244e1faf-14d0-4aa5-9093-34c3e4625fea).
- Site Worker `parcelpulsetest` (no workers.dev address; only parceltest.shotpulse.app): DB (D1), AI (Workers AI, llama-3.3-70b-instruct-fp8-fast), MAILER (send_email), secrets APP_KEY, FORWARDERS, SUMMARY_TO (ADMIN_PASSWORD not set yet, so the /admin backup page is off). Cron hourly.
- Updater Worker `parcelpulse-updater`: TEST_DB, HOOK_SECRET, cron */5.
- Email Routing rule on shotpulse.app: parcels@shotpulse.app → Worker parcelpulsetest.
- Support address for problem reports: support@shotpulse.app (subject "ParcelPulse problem (<build>)").

## Waiting on Jeff
- Add his wife in Settings → People and send her the link. Her morning email needs her address verified in Email Routing first (ask Claude).
- GitHub webhook (instant installs): repo → Settings → Webhooks → Add webhook; URL `https://parcelpulse-updater.jeffscarcello.workers.dev/hook`, content type `application/json`, secret from chat, push event only.
- Gmail forwarding + filter (Settings → Gmail connection in the app shows the steps and the code).
- Canada Post developer account → API key and secret for real delivery dates (portal said "not authorized": needs an organization / customer number).
- The first commit in this repo's history contains Jeff's Gmail address inside `test/worker.js`; removing it needs a history rewrite (force push) or a new repo. Ask Jeff.

## Release steps
Edit `source/` (UI parts in `source/gen/`, then `python3 source/gen/make_index.py`), bump `source/version.json`, `python3 source/build.py`, run `node source/tests/server.test.mjs` and `python3 source/tests/browser/app.py`, copy `dist/app.json`, `dist/build.txt`, `dist/worker.js` to `test/`, push. Check `ghbuild` in D1. Worker changes: deploy from `appmeta.workercode` after checking `workersha` matches the tested file, keeping secrets.

## What's new lines
- **What's new** (Dec 31 2026): every new version needs an entry at the top of `source/news.json`: none to three short, plain lines on what users can now do or what is fixed. Behind-the-scenes changes: leave the list empty (`"t": []`). The build stops when the entry is missing. The lines show above Update now, and once after updating (`source/whatsnew.js`); new people see nothing. No server part: the build adds the lines to the end of `sw.js`, and an older page reads them there. Test: `node source/tests/browser/whatsnew.test.mjs`; the other tests switch the list off.

## Next version numbers
App: pp-<date><letter> (2.0). Loader: l11.
