# 🎾 CourtCall

**Tennis prediction app — pick your winners, compete with mates.**

Built for Irish tennis tournaments (Tennis Ireland) and British university tennis (BUCS). Create leagues with friends, predict match outcomes, earn points, and climb the leaderboard.

## Quickstart (Local)

```bash
# 1. Install dependencies
cd server && npm install
cd ../client && npm install

# 2. Start the server (creates the database on first run, serves API + built frontend)
cd ../server && ADMIN_KEY=$(openssl rand -hex 24) npm run dev

# 3. In another terminal, start the frontend dev server
cd ../client && npm run dev
```

Open `http://localhost:5173` — the Vite dev server proxies API calls to the Express server on port 3001.

The first account you register is an admin. Add more admins with `ADMIN_USERS=name1,name2`
or from the Admin Panel.

### Tests

```bash
cd server && npm test
```

## Configuration

| Variable | Required | What it does |
| --- | --- | --- |
| `ADMIN_KEY` | Yes in production | Long random string (`openssl rand -hex 24`). Lets the Chrome extension and scripts call admin endpoints via the `x-admin-key` header, and unlocks the full `/status` page (`/status?key=...`). Keys under 16 characters, and the old default key, are ignored. |
| `ADMIN_USERS` | No | Comma-separated usernames that are always admins. |
| `DB_PATH` | No | Where the SQLite file lives. Defaults to the Railway volume if one is attached, otherwise `server/courtcall.db`. |
| `DISABLE_SCRAPER` | No | `true` stops the background tournamentsoftware scraper. |
| `HISTORY_IMPORT` | No | `off` skips the automatic first-deploy import of the last three seasons. |
| `HISTORY_CIRCUITS` | No | Circuits to import history for (default `ti-ulster`). |
| `VAPID_PUBLIC_KEY` / `VAPID_PRIVATE_KEY` | No | Push notification keys. Generated and stored automatically if not set. |
| `VAPID_SUBJECT` | Recommended | `mailto:` address push services can contact about this server, e.g. `mailto:you@example.com`. |
| `PUBLIC_URL` | No | The site's address, e.g. `https://courtcall.app`, used in link previews. Worked out from each request if unset. |
| `BACKUP_DIR` / `BACKUP_KEEP` | No | Where backups go (default: a `backups` folder next to the database) and how many to keep (default 14). |
| `BACKUP_S3_ENDPOINT`, `BACKUP_S3_BUCKET`, `BACKUP_S3_ACCESS_KEY_ID`, `BACKUP_S3_SECRET_ACCESS_KEY` | Recommended | Off-site copy of each backup to S3-compatible storage (see Backups). Optional: `BACKUP_S3_REGION` (default `auto`), `BACKUP_S3_PREFIX`. |
| `RESTORE_BACKUP` | No | A backup's file name: restores it on the next start (see Backups). Remove it afterwards. |
| `BUCS_IMPORT` | No | `off` stops the automatic BUCS import (see BUCS university tennis). |
| `ENABLE_BUY_IN` | No | Leave unset. Paid-entry leagues are off by default because they sit close to gambling regulation. |

## Deploy to Railway (recommended)

1. Create a project from the GitHub repo. Railway builds the Dockerfile, which builds the frontend and serves it from Express.
2. **Attach a volume** to the service (any mount path). The server finds it through `RAILWAY_VOLUME_MOUNT_PATH` and, on first boot, copies the existing database onto it. Without a volume every redeploy wipes the database.
3. Set `ADMIN_KEY`, then paste the same value into the Chrome extension's Settings.
4. Generate a domain under **Settings → Networking**.

Health check path: `/api/health`.

**Launch checklist:** after the first deploy, sign up in the app (the first account is the admin) and open **Admin Panel → 🚀 Launch**. It lists what the live server still needs, worst first, with how to fix each: the volume, `ADMIN_KEY`, backups and their off-site copy, notification settings, and whether past results and BUCS have been imported. The same list is printed in Railway's deploy log at every start (lines starting ⛔ must be fixed; ⚠️ should be).

On first boot the server waits two minutes, then imports the last three seasons of finished Ulster senior tournaments from tournamentsoftware (about an hour at one request every two seconds). These are hidden from the Draws list and feed ratings, underdog points and the form guide. Progress is shown under Admin Panel → TI Scraper → Import past seasons, where you can also import other seasons.

### Upgrading from the April 2026 build

- Everyone signs in once more with their PIN. Their picks are safe; old PIN hashes are upgraded automatically.
- If `ADMIN_KEY` was never set on Railway, the default key in the old code let anyone act as admin. Set a new key and check the Admin Panel's user list for unexpected admins.

## Deploy to Render (alternative)

1. Push to GitHub
2. Go to [render.com](https://render.com) → **New Web Service** → Connect your repo
3. Render will use `render.yaml` for configuration
4. Add a **Disk** at `/data` for SQLite persistence
5. Set `DB_PATH=/data/courtcall.db` in environment variables

## BUCS university tennis

BUCS team tennis runs on Wednesdays from October to March, while Irish club tennis is out of season. CourtCall imports it from the public BUCS Play pages (bucs.playwaze.com):

- **One tournament per region** (Scottish, Northern, Midlands, Western, South Eastern, Premier), **a draw per league** ("Men's Tier 1"), **a round per match day** ("Wed 27 Jan").
- **Team ties:** two university teams, six rubbers. Players pick the home team, the away team or a **draw** (3-3, about one tie in seven), then the rubber score. The result pays underdog-weighted points (a draw pays 25), the exact score 15, both a 10 bonus. No set points. A walkover counts for nobody, because BUCS doesn't publish who was given it.
- **Knockout cups** (the conference cups, the Fast4 trophies and the national trophies) go in one more tournament, **"BUCS Tennis 26-27 · Cups"**, with a bracket per cup. A cup tie can't be drawn and often stops once a team has won, so players just pick the team that goes through (underdog-weighted points). Byes stay in the bracket. BUCS doesn't say who was given a walkover, so it goes to whichever team plays in the next round.
- It updates **every 6 hours** while a season is running: one request for the season's competitions plus one per league and one per cup, spaced out (a minute or two in all). The first import starts a few minutes after the server does.
- **Admin Panel → BUCS** shows the last import and has **Import now**. Each September BUCS starts a new season page: paste the address of any BUCS tennis page from the new season there and import.

The page parsing (`server/playwaze-parse.js`) was checked against every 2026-27 league and cup in December 2026: 44 leagues and 1,736 ties, and 19 cups, all parsed, with every walkover's winner found.

## Backups

Every pick and league lives in one SQLite file, so CourtCall copies it:

- **Before each deploy's migrations** (unless there's a copy from the last 6 hours), **once a day**, and on demand from **Admin Panel → Backups**, where any copy can also be downloaded.
- The newest 14 are kept in a `backups` folder beside the database, on the Railway volume.

Those copies protect against bad data or a bad deploy, but they share the volume with the database. To survive losing the volume, add off-site storage. Cloudflare R2's free tier is plenty:

1. In Cloudflare, create an R2 bucket (e.g. `courtcall-backups`) and an API token with **Object Read & Write** on that bucket.
2. On Railway, set `BACKUP_S3_ENDPOINT` (`https://<account-id>.r2.cloudflarestorage.com`), `BACKUP_S3_BUCKET`, `BACKUP_S3_ACCESS_KEY_ID` and `BACKUP_S3_SECRET_ACCESS_KEY`.
3. Admin Panel → Backups → **Back up now**, and check it says "Off-site copy: on". Backblaze B2 and AWS S3 work the same way (set `BACKUP_S3_REGION` for those).

**Restoring:** set `RESTORE_BACKUP` to the backup's file name (as listed in the Admin Panel) and redeploy. The current database is kept beside it as `courtcall.db.before-restore-<time>`, and the restore only happens once. Remove the setting afterwards. To restore from a downloaded file on your own machine: `cd server && npm run restore -- /path/to/backup.db.gz` with the server stopped.

## Forgotten PINs

Accounts have no email, so a forgotten PIN is reset by an admin: **Admin Panel → Players → Reset PIN** shows a one-time 6-digit PIN to send to the player. Their devices are signed out; they sign in with the one-time PIN and must choose a new one before doing anything else. Players can change their own PIN from the account menu (their other devices are signed out).

## How to add a real tournament

### Option A: Admin Panel (easiest)
1. Sign in as the first registered user (admin)
2. Go to ⚙️ Admin Panel
3. **Add Tournament** tab → Fill in name, club, dates, surface
4. **Add Matches** tab → Select the tournament → QuickSetup creates the event + round
5. Type matches: `C. McAllister [1] vs D. O'Brien` (one per line)
6. When results come in → **Enter Results** tab

### Option B: Chrome Extension (for TournamentSoftware)
1. Load the `extension/` folder as an unpacked Chrome extension
2. Browse to a tournament on `ti.tournamentsoftware.com`
3. Click the CourtCall extension icon → one-click import of the full draw

### Option C: API
```bash
# Create tournament
curl -X POST http://localhost:3001/api/admin/tournaments \
  -H "Content-Type: application/json" \
  -d '{"name":"My Tournament","club":"My Club","dates":"1-7 Jul","surface":"Hard","user_id":"YOUR_ADMIN_ID"}'

# Create event
curl -X POST http://localhost:3001/api/admin/events \
  -H "Content-Type: application/json" \
  -d '{"tournament_id":"my-tournament","code":"MS","name":"Mens Singles","user_id":"YOUR_ADMIN_ID"}'
```

## On a phone

CourtCall is built to be added to the Home Screen and used like an app.

- **iPhone:** open the site in Safari, tap Share, then **Add to Home Screen**. Push notifications on iPhone only work from the Home Screen app (iOS 16.4+). If you were signed in in Safari when you added it, the app opens signed in.
- **Android:** Chrome offers **Install app** from the menu.

The installed app has no browser toolbar, so everything works without one: every screen has its own way back (and opening a shared link straight into a screen still gets you home), **pull down to refresh**, and data refreshes when you come back to the app after a while. Layout stays clear of the notch, status bar and home indicator. Going back from a pick returns you to the same draw, round and scroll position.

## Tech Stack

| Layer | Tech |
|-------|------|
| Frontend | React 18 + Vite (PWA) |
| Backend | Express + SQLite (better-sqlite3) |
| Scoring | Custom engine (5–30pt winner by underdog odds, 5pt sets, 15pt score, 10pt perfect) |
| Deploy | Docker / Railway / Render |

## Project Structure

```
courtcall/
├── client/           # React frontend
│   ├── src/
│   │   ├── pages/    # 13 pages (Auth, Tournaments, Predict, Leagues, Stats...)
│   │   ├── components/ # 9 components (Countdown, BracketView, ReactionBar...)
│   │   ├── hooks/    # useAuth
│   │   └── utils/    # API client
│   └── public/       # PWA manifest, icons
├── server/           # Express backend
│   ├── index.js      # 30 API endpoints
│   ├── setup-db.js   # Schema + seed data
│   ├── scoring.js    # Scoring engine
│   ├── scraper.js    # TournamentSoftware HTTP scraper
│   └── scraper-auto.js # Puppeteer scraper
├── extension/        # Chrome extension for TI import
├── Dockerfile        # Multi-stage Docker build
├── docker-compose.yml
├── railway.toml
└── render.yaml
```

## Scoring System

| Category | Points | Condition |
|----------|--------|-----------|
| Correct winner | 5–30 | Underdog points: 10 × (0.5 ÷ win chance). Even match 10, a 25% outsider 20, a 75% favourite 7 |
| Correct sets | 5 | Best-of-three events only: 2 or 3 sets |
| Correct score | 15 | Exact scoreline (requires correct winner) |
| Perfect match | 10 | Winner + score (+ sets in best-of-three) all correct |

**Maximum per match: 60 points.** Walkovers and retirements pay the winner points only.

### Win chances (`server/ratings.js`)

- **CourtCall rating:** Elo-style, starting at 1500, built from every real result imported. Beating a higher-rated player moves you more; a big win (10-2) counts more than a close one (10-8). Walkovers and byes are ignored. Doubles teams have their own rating.
- **Seeding** nudges the chance (#1 ≈ +120 rating points, #8 ≈ +15).
- The two are blended by how much history the players have: no results means seeding only; about 12 results between them means roughly two thirds rating.
- The payout is shown before picking and **fixed when the pick is saved**. Picks saved before underdog points keep the old rules (10 for the winner, plus 8 for a seeded upset).
