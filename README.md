# Business Outreach for Vercel

Scrape Google Maps leads via Apify, generate AI messages via OpenRouter or n8n, send via Brevo.

## Deploy to Vercel

### 1. Fork this repo

### 2. Set up Vercel Postgres

```bash
# Install Vercel CLI
npm i -g vercel

# Login and link
vercel login
vercel link

# Provision Postgres
vercel postgres create business-outreach-db --region iad1
vercel env pull .env.development.local
```

Or via Vercel Dashboard:
- Go to Storage → Create → Postgres → connect to your project
- Vercel auto-sets the `POSTGRES_URL` env var

### 3. Deploy

```bash
vercel --prod
```

Or connect your GitHub repo in Vercel Dashboard → Add New Project → Import.

### 4. Set up

Open your deployed URL → go to **Settings** → paste your API keys:
- **OpenRouter API key** (free models available)
- **Apify API key**
- **Brevo API key**

Click **Test** next to each to verify.

### 5. Use

- **Scrape** tab → enter category, city, country → start scraping
- **Generate** tab → pick OpenRouter or n8n → generate messages
- **Send** → one at a time or batch all drafts

## Files

```
├── public/index.html      ← Static UI (all HTML/CSS/JS inline)
├── pages/api/handler.js   ← Single API file with action-based routing
├── lib/db.js              ← Database (@vercel/postgres)
├── lib/api-clients.js     ← Apify, OpenRouter, Brevo, n8n clients
├── sql/schema.sql         ← SQL schema for Postgres
└── vercel.json
```

## Architecture

- **Static frontend** — plain HTML in `public/`, no React build step
- **Serverless API** — single `pages/api/handler.js` with `?action=` routing
- **Database** — Vercel Postgres via `@vercel/postgres`
- **Apify polling** — client-side (browser polls every 3s, server checks Apify status on each request)
- **Generate/Send** — runs synchronously within serverless timeout
