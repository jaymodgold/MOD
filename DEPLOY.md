# Demo deployment (internal testing only)

Free tiers: **TiDB Cloud Starter** (database, PostgreSQL-compatible mode) + **Render** (backend) + **Vercel** (frontend).
Use demo data only. Not a production setup: free tiers sleep, lose uploaded files on redeploy, and the daily job is off.

```
Browser ──> Vercel (React, static)
              └─ /api/*  (rewrite, same origin) ──> Render (Express) ──> TiDB Cloud (PostgreSQL mode)
```

The session cookie is `SameSite=Strict`. The Vercel rewrite keeps the browser on one domain, so login works without CORS.

## 0. Before you start
- Region: keep Render and TiDB in the same region (**Virginia / us-east-1**). Distance is the main cause of slowness.
- Never commit or paste the database password. Locally it lives in the git-ignored `.env` as `TIDB_PG_URL`.
- Database URL format (PostgreSQL mode):
  `postgresql://<user>:<password>@<host>:5432/mod_gold?sslmode=require`

## 1. Database (TiDB Cloud)
Already created: Starter instance in **PostgreSQL Compatible** mode, database `mod_gold`.

### Load or reset the schema
This **deletes everything** in the database. Run it from the project root (PowerShell, Docker Desktop running):

```powershell
$env:PGSSLMODE = "require"
$url = "<the TiDB URL without ?sslmode>"          # do not save this line anywhere
docker run --rm -e PGSSLMODE -v "${PWD}/Database:/d" postgres:17 psql $url -c "DROP SCHEMA public CASCADE; CREATE SCHEMA public;"
docker run --rm -e PGSSLMODE -v "${PWD}/Database:/d" postgres:17 psql $url -f /d/schema.sql
```

Expect no `ERROR` lines (67 tables, 7 roles). A fresh, never-used database can skip the first command.

### Create the first admin
Run from `MOD-Backend` (PowerShell):

```powershell
$env:DATABASE_URL = "<the TiDB URL with ?sslmode=require>"
$env:ADMIN_USERNAME = "admin"; $env:ADMIN_PASSWORD = "<a temporary password>"
npm run create-admin
```
The admin must change the password at first sign-in.

### Optional: demo data
Same shell (so `DATABASE_URL` is still set), then `npm run seed:demo`. It adds about a month of activity in offices BKO and KYS and prints one shared password for the demo logins **once**; copy it. It only adds data. Run it once per database, on a freshly loaded schema.  

## 2. Backend (Render)
New → **Web Service** → connect the GitHub repo.

| Setting | Value |
|---|---|
| Root Directory | `MOD-Backend` |
| Runtime | Node |
| Build Command | `npm install --include=dev` |
| Start Command | `npm start` |
| Instance type | Free |
| Region | Virginia (US East) |
| Health Check Path | `/api/health` |

`--include=dev` matters: Render sets `NODE_ENV=production`, which would skip the `prisma` CLI that `postinstall` needs (`prisma generate`).

### Environment variables
| Name | Value |
|---|---|
| `NODE_ENV` | `production` |
| `NODE_VERSION` | `24` |
| `DATABASE_URL` | the TiDB URL ending in `?sslmode=require` |
| `JWT_SECRET` | 48+ random characters: `node -e "console.log(require('crypto').randomBytes(48).toString('hex'))"` |
| `APP_TIMEZONE` | e.g. `Africa/Bamako` |
| `JOBS_ENABLED` | `false` (the daily swap/revaluation job is off on the demo; pg-boss is not used) |
| `DB_POOL_MAX` | `5` |
| `LOGIN_RATE_LIMIT` | `30` (limit is per IP + username; testers may mistype) |
| `UPLOAD_DIR` | leave unset (files are lost on every redeploy; fine for testing) |

Do **not** set `CORS_ORIGIN` (CORS is only enabled outside production, and the rewrite makes it unnecessary). `PORT` is set by Render.

After the first deploy, open `https://<your-app>.onrender.com/api/health`. Expect `{"ok":true}`.

## 3. Frontend (Vercel)
1. Edit [MOD-Frontend/vercel.json](MOD-Frontend/vercel.json): replace `REPLACE-WITH-RENDER-APP` with your Render service name (done for the demo: `mod-agvy`), commit and push.
2. Vercel → Add New Project → import the repo.

| Setting | Value |
|---|---|
| Root Directory | `MOD-Frontend` |
| Framework Preset | Vite |
| Build Command | `npm run build` |
| Output Directory | `dist` |

No environment variables are needed: the app calls a relative `/api`.

## 4. Check it works
1. Open the Vercel URL and sign in as `admin`, then change the password.
2. Create (or, with the seed, find) a party and an office, then create a reception, and check it gets a number like `BKO-RC-2026-00001`.
3. Refresh a deep page (for example a party profile). It should reload, not 404.

## 5. Free-tier behaviour to expect
- **Render sleeps after 15 minutes idle.** The first request afterwards takes 30–60 s. Optional: a free UptimeRobot monitor on `/api/health` every 5 minutes keeps it awake.
- **Uploaded files vanish** on every Render redeploy or restart.
- **The daily job does not run** (no automatic daily swap charge or revaluation).
- **TiDB Starter** has a free monthly quota (about 50 GiB storage and 500M request units at the time of writing; check the console).
- Redeploys: every push to the connected branch redeploys both Render and Vercel.

## 6. Before sharing the link
- Reset the TiDB password if it was ever pasted anywhere, then update `DATABASE_URL` on Render.
- Reload the schema (section 1) so testers start clean, recreate the admin, optionally reseed.
- Share the Vercel URL, never the Render one.

## 7. Troubleshooting
| Symptom | Likely cause |
|---|---|
| Login works locally, fails on Vercel | `vercel.json` still has the placeholder, or the cookie domain changed because the browser called Render directly |
| Every `/api` call returns the Vercel index page | Rewrite order: `/api/:path*` must come **before** `/(.*)` |
| Render build fails at `prisma generate` | Build Command lacks `--include=dev` |
| `Invalid environment settings` in Render logs | A required variable is missing (`DATABASE_URL`, `JWT_SECRET` ≥ 16 characters) |
| `expired transaction` errors | Database and Render are in different regions, or the free database was cold; retry |
| 403 on every screen after first login | The admin has not changed the temporary password yet |
