# Security notes

## Reporting

Use GitHub's private vulnerability reporting on this repository (Security tab → Report a vulnerability). Please don't open a public issue for a vulnerability.

## How access works

- Players sign in with a username and 4–8 digit PIN. PINs are stored as salted scrypt hashes.
- A successful sign-in sets an httpOnly, SameSite=Lax session cookie (30 days). The browser never sees the token.
- Every API route takes the player from the session. A `user_id` sent by the browser is ignored.
- Picks are private until the match locks (round deadline or scheduled start, whichever is first).
  League feeds, reactions and head-to-head only show locked picks, and only to people who share a league.
- Admin access needs an admin account or the `ADMIN_KEY` header. Sign-in is rate limited to 10 failures
  per username and IP per 15 minutes (in memory: fine for one Railway instance).

## Known dependency advisories (reviewed 13 Dec 2026, review again before launch)

| Package | Why it's deferred |
| --- | --- |
| `puppeteer` 22 chain (`basic-ftp`, `extract-zip`, `ws`) | Only reached when Puppeteer downloads a browser or by the optional auto-scraper. Production uses system Chromium with downloads skipped. Fix needs a Puppeteer major upgrade; test the scraper against tournamentsoftware first. |
| `react-router` 6 | The open-redirect advisory needs navigation to a user-supplied path; CourtCall only navigates to its own routes and IDs. The SSR advisory doesn't apply (no SSR). Fix needs React Router 7. |
| `serialize-javascript` (via `vite-plugin-pwa`) | Build-time only. |
