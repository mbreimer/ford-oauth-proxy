# Ford OAuth Proxy (for Scriptable widget)

This small Node/Express server handles Ford OAuth (Authorization Code + PKCE), stores tokens, and exposes a minimal REST endpoint your Scriptable widget can call:

```
GET https://your-domain.com/vehicle/:vin/status
Authorization: Bearer <CLIENT_BEARER>
```

It returns a simplified JSON with lock state, fuel/battery %, range, odometer, tire pressures, outside temperature (if provided by Ford), and last updated.

## 1) Setup

1. **Clone / unzip** this folder.
2. Install dependencies:
   ```bash
   npm install
   ```
3. Initialize the database:
   ```bash
   npm run schema
   ```
4. Copy `.env.example` to `.env` and fill all TODOs:
   - `FORD_CLIENT_ID`, `FORD_AUTH_URL`, `FORD_TOKEN_URL`, `FORD_REDIRECT_URI`
   - `BASE_URL` (public https URL for this server)
   - `ENC_KEY` (long random string)
   - `CLIENT_BEARER` (long random string to secure client calls)

> The Ford OAuth values depend on a registered client. If you don't have one, you'll need to register an app/client with Ford or adapt this to whatever OAuth values are valid for your region.

## 2) Run locally

```bash
npm start
```

Open http://localhost:8787 and click **Connect Ford account**. After logging in, home page should show *Connected*.

## 3) Deploy

Deploy to any HTTPS host (Render, Railway, Fly.io, VPS). Be sure your `FORD_REDIRECT_URI` matches the deployed URL + `/oauth/callback`.

## 4) Scriptable widget

Use the Scriptable client I provided in chat. Set `PROXY_BASE` to your domain and `CLIENT_BEARER` to the same value as `.env`. Set the widget parameter to your VIN (uppercase, no spaces).

## 5) Notes

- This is for your **personal use**. Treat tokens like passwords.
- Polling Ford too frequently can lead to temporary account limits. Keep widget refresh gentle.
- If Ford changes payloads or endpoints, update `server.js` parsers accordingly.
