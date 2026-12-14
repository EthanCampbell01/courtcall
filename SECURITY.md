# Security notes

## Reporting

Use GitHub's private vulnerability reporting on this repository (Security tab → Report a vulnerability). Please don't open a public issue for a vulnerability.

## How access works

- Players sign in with a username and 4–8 digit PIN. PINs are stored as salted scrypt hashes.
  New and changed PINs can't be one of the 20-odd PINs people pick most (1234, 0000, 1111…), which
  attackers try first. Existing PINs keep working.
- A successful sign-in sets an httpOnly, SameSite=Lax session cookie (30 days). The browser never sees the token.
- Every API route takes the player from the session. A `user_id` sent by the browser is ignored.
- Picks are private until the match locks (round deadline or scheduled start, whichever is first).
  League feeds, reactions and head-to-head only show locked picks, and only to people who share a league.
  A league feed card for a round reveals each pick only once that pick's own match has locked.
- Admin access needs an admin account or the `ADMIN_KEY` header.
- Sign-in is rate limited three ways (in memory: fine for one Railway instance):
  10 failures per username and IP per 15 minutes; 30 failures per IP across any usernames per 15 minutes
  (stops one address trying a common PIN on every account; a clubhouse on shared wifi stays well under);
  100 failures per username across all IPs per day.

## Dependency advisories (reviewed 14 Dec 2026)

`cd server && npm audit` finds nothing. The December upgrades: Puppeteer 22 → 26 (checked driving system Chrome with every call the auto-scraper makes), React Router 6 → 7, Vite 5 → 8 with the React and PWA plugins, `qs` pinned to 6.17 under Express, and Node 22 in the Docker image.

What `cd client && npm audit` still reports, and why it's left:

| Package | Why it's left |
| --- | --- |
| `glob`, `minimatch`, `workbox-build` (via `vite-plugin-pwa`) | Build-time only: used to list files for the service worker while building, never shipped to phones or run by the server. The "fix" npm offers is a downgrade of the PWA plugin. |

Run both audits again before each release.
