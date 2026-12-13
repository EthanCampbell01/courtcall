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
| `ENABLE_BUY_IN` | No | Leave unset. Paid-entry leagues are off by default because they sit close to gambling regulation. |

## Deploy to Railway (recommended)

1. Create a project from the GitHub repo. Railway builds the Dockerfile, which builds the frontend and serves it from Express.
2. **Attach a volume** to the service (any mount path). The server finds it through `RAILWAY_VOLUME_MOUNT_PATH` and, on first boot, copies the existing database onto it. Without a volume every redeploy wipes the database.
3. Set `ADMIN_KEY`, then paste the same value into the Chrome extension's Settings.
4. Generate a domain under **Settings → Networking**.

Health check path: `/api/health`.

### Upgrading from the April 2026 build

- Everyone signs in once more with their PIN. Their picks are safe; old PIN hashes are upgraded automatically.
- If `ADMIN_KEY` was never set on Railway, the default key in the old code let anyone act as admin. Set a new key and check the Admin Panel's user list for unexpected admins.

## Deploy to Render (alternative)

1. Push to GitHub
2. Go to [render.com](https://render.com) → **New Web Service** → Connect your repo
3. Render will use `render.yaml` for configuration
4. Add a **Disk** at `/data` for SQLite persistence
5. Set `DB_PATH=/data/courtcall.db` in environment variables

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

## Tech Stack

| Layer | Tech |
|-------|------|
| Frontend | React 18 + Vite (PWA) |
| Backend | Express + SQLite (better-sqlite3) |
| Scoring | Custom engine (10pt winner, 5pt sets, 15pt score, 8pt upset, 10pt perfect) |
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
| Correct Winner | 10 | Pick the right player |
| Correct Sets | 5 | Predict 2 or 3 sets correctly |
| Correct Score | 15 | Exact scoreline (requires correct winner) |
| Upset Bonus | 8 | Correctly predict lower seed winning |
| Perfect Match | 10 | Winner + sets + score all correct |

**Maximum per match: 48 points** (upset + perfect)
