# Family Budget — Full-Stack Deployment Guide (Railway)

## What Changed From the Original

| File | Change |
|------|--------|
| `js/api.js` | **NEW** — REST client (`apiLoadData`, `apiSaveData`) |
| `js/state.js` | `loadAppData()` is now **async**, tries server first, then localStorage fallback |
| `js/app.js` | `init()` is now **async** so it can `await loadAppData()` |
| `index.html` | Adds `<script src="js/api.js">` **before** `state.js` |
| Everything else | Unchanged — all original UI, modals, PWA behaviour preserved |

---

## Project Structure

```
family-budget-app/
├── Dockerfile                          # Multi-stage build (JDK 21 → JRE 21)
├── railway.toml                        # Railway config (health check, restart)
├── mvnw                                # Maven wrapper (no local Maven needed)
├── pom.xml                             # Spring Boot 3.2 + PostgreSQL + JPA
└── src/
    └── main/
        ├── java/com/familybudget/
        │   ├── FamilyBudgetApplication.java      # @SpringBootApplication entry
        │   ├── config/
        │   │   ├── SecurityConfig.java           # Spring Security (CSRF off for API)
        │   │   └── WebConfig.java                # Serve static SPA assets
        │   ├── controller/
        │   │   └── BudgetController.java         # GET /api/data, PUT /api/data, GET /api/health
        │   ├── exception/
        │   │   └── GlobalExceptionHandler.java   # Clean JSON error responses
        │   ├── model/
        │   │   └── AppDataEntity.java            # JPA entity with JSONB column
        │   ├── repository/
        │   │   └── AppDataRepository.java        # Spring Data JPA
        │   └── service/
        │       └── BudgetService.java            # Load/save business logic
        └── resources/
            ├── application.properties            # Local dev (H2 in-memory)
            ├── application-prod.properties       # Railway prod (PostgreSQL)
            └── static/                           # Served as-is by Tomcat
                ├── index.html
                ├── manifest.json
                ├── sw.js
                ├── css/styles.css
                ├── icons/icon.svg
                └── js/
                    ├── api.js      ← NEW
                    ├── data.js
                    ├── utils.js
                    ├── state.js    ← MODIFIED
                    ├── render.js
                    ├── modals.js
                    ├── receipt.js
                    ├── pin.js
                    └── app.js      ← MODIFIED (async init)
```

---

## REST API

| Method | Path | Description |
|--------|------|-------------|
| `GET` | `/api/health` | Health probe — always returns `{"status":"ok"}` |
| `POST` | `/api/auth/signup`, `/confirm`, `/signin`, `/google`, `/forgot`, `/reset` | Accounts and sign-in (open) |
| `GET` | `/api/auth/me` | The signed-in person, their households, and whether an old budget is waiting |
| `GET`/`POST` | `/api/households` | List or create households |
| `POST` | `/api/households/claim-old` | Bring the ledger from before accounts into a new household (needs `BUDGET_API_TOKEN` once) |
| `GET`/`DELETE` | `/api/households/{id}/members[/{userId}]` | Members; owners remove, anyone can leave |
| `POST` | `/api/households/{id}/invites`, `/api/invites/preview`, `/api/invites/accept` | One-time invite links (7 days) |
| `GET` | `/api/households/{id}/data` | Load a household's ledger (`204` if none yet) |
| `PUT` | `/api/households/{id}/data` | Save it (`409` if out of date) |

Everything except health, sign-in and the invite preview needs `Authorization: Bearer <session>`.
Anyone outside a household gets `404` for it.

The frontend's `AppData` shape is stored verbatim as a PostgreSQL `JSONB` column, so zero schema migrations are needed when the frontend data structure evolves.

---

## Deploying to Railway — Step by Step

### Prerequisites
- A [Railway account](https://railway.app) (free tier works)
- Git installed locally

---

### Step 1 — Push to GitHub

```bash
cd family-budget-app
git init
git add .
git commit -m "Initial full-stack family budget app"
# Create a new repo on GitHub, then:
git remote add origin https://github.com/YOUR_USERNAME/family-budget-app.git
git push -u origin main
```

---

### Step 2 — Create a New Railway Project

1. Go to [railway.app](https://railway.app) → **New Project**
2. Choose **Deploy from GitHub repo**
3. Select your `family-budget-app` repository
4. Railway detects the `Dockerfile` automatically and begins the first build

---

### Step 3 — Add a PostgreSQL Database

1. In your Railway project dashboard click **+ New**
2. Choose **Database → PostgreSQL**
3. Railway provisions the DB and injects `DATABASE_URL` automatically into
   all services in the same project — no copy-pasting needed

---

### Step 4 — Set Environment Variables

In **your Spring Boot service → Variables**, add:

| Variable | Value |
|----------|-------|
| `SPRING_PROFILES_ACTIVE` | `prod` |
| `APP_URL` | The app's public address, e.g. `https://your-app.up.railway.app`. Used in emailed links. |
| `RESEND_API_KEY` | Sends the confirm-your-email and reset-password emails (resend.com). **Without it, emails only go to the server log**, so nobody can finish signing up. |
| `MAIL_FROM` | The sender, e.g. `Family Budget <budget@yourdomain.com>`. The domain must be verified in Resend. |
| `GOOGLE_CLIENT_ID` | *(optional)* Turns on "Sign in with Google". A Web OAuth client ID from Google Cloud Console, with your app's address as an authorized JavaScript origin. |
| `BUDGET_API_TOKEN` | *(only if you used the app before accounts)* The old household access code. Needed once, on "Bring over our existing budget". Remove it after. |
| `ANTHROPIC_API_KEY` | *(optional)* Turns on the budget assistant, bank CSV import and receipt scanning. It stays on the server; phones never see it. |
| `PORT` | `8080` *(Railway sets this automatically — you can skip it)* |

> Limits: 10 wrong passwords for one email (or 20 from one address) in 15 minutes shuts it out for 15 minutes.
> One address can ask for 10 emails (sign-ups, resends, resets) per 15 minutes.
> Passwords are stored with BCrypt; sessions, email links and invites are random secrets stored only as hashes.

> `DATABASE_URL` is injected automatically by the PostgreSQL plugin.
> You do **not** need to set it manually.

---

### Step 5 — Deploy

Railway redeploys automatically when you push to `main`.
To trigger a manual deploy: **Deployments → Redeploy**.

Watch the build log — you should see:

```
Started FamilyBudgetApplication in X.XXX seconds
```

---

### Step 6 — Open the App

Railway assigns a public URL. Find yours under **Settings → Networking**.

Click it — your app is live. Both phones can now open the same URL and all
data syncs through the database automatically.

---

## Running Locally

```bash
# No local PostgreSQL needed — uses H2 in-memory DB
./mvnw spring-boot:run
```

Open `http://localhost:8082` — the full app runs locally. With no `RESEND_API_KEY`, the sign-up screen shows the confirmation link itself, so you can try accounts without email.

H2 console available at `http://localhost:8082/h2-console`
- JDBC URL: `jdbc:h2:mem:familybudget`
- User: `sa`, Password: *(empty)*

If you get an error, run this command: 
`Get-NetTCPConnection -LocalPort 8082 -State Listen | Select-Object -ExpandProperty OwningProcess | ForEach-Object { Stop-Process -Id $_ -Force }`

---

## How Data Sync Works

```
Phone A  ──PUT /api/households/{id}/data──►  PostgreSQL  ◄──GET──  Phone B (same household)
                                      │
                              (single source of truth)
```

1. **On any change**: the phone saves to its own storage right away, then sends the
   change to the server a moment later
2. **Staying current**: an open app checks for the other phone's changes every 20 seconds,
   and whenever you come back to it
3. **No overwriting**: every save says which version it started from. If the other phone
   saved first, the server refuses with `409`, and `sync.js` combines both sets of changes
4. **Offline**: changes wait on the phone and sync when the connection returns

Run the browser-side tests with `node --test src/test/js/budget.test.js`.

---

## Production Hardening Checklist

- [ ] Set `APP_URL`, `RESEND_API_KEY` and `MAIL_FROM` (see Step 4)
- [ ] Bring over the old budget, then remove `BUDGET_API_TOKEN`
- [ ] Enable Railway's **Private Networking** to keep the DB off the public internet
- [ ] Set up Railway's **Usage Limits** to avoid unexpected charges
- [ ] Add a custom domain via **Settings → Domains**
- [ ] Review Railway's **automatic HTTPS** — it's on by default (no extra config)

---

## Troubleshooting

| Symptom | Fix |
|---------|-----|
| Build fails: `mvnw: Permission denied` | Run `git update-index --chmod=+x mvnw` then re-push |
| `DATABASE_URL` not found | Make sure PostgreSQL plugin is in the **same Railway project** |
| App starts but data doesn't persist | Check `SPRING_PROFILES_ACTIVE=prod` is set |
| 403 on `/api/data` | Check `SecurityConfig.java` — ensure `/api/**` is permitted |
| H2 console shows no tables locally | Hibernate creates them on first request — make one API call first |
