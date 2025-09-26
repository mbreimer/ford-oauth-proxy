import 'dotenv/config';
import express from 'express';
import pino from 'pino';
import pinoHttp from 'pino-http';
import fetch from 'node-fetch';
import { generateChallenge } from 'pkce-challenge';
import qs from 'qs';
import { saveTokens, getTokens, clearTokens } from './tokenStore.js';

const log = pino({ level: 'info' });
const app = express();
app.use(pinoHttp({ logger: log }));
app.use(express.urlencoded({ extended: true }));
app.use(express.json());

const {
  PORT = 8787,
  BASE_URL,
  FORD_CLIENT_ID,
  FORD_REDIRECT_URI,
  FORD_AUTH_URL,
  FORD_TOKEN_URL,
  FORD_API_BASE = 'https://usapi.cv.ford.com',
  FORD_VEHICLES_ENDPOINT = 'https://services.cx.ford.com/api/dashboard/v1/users/vehicles',
  FORD_STATUS_ENDPOINT = '/api/vehicles/v4/{VIN}/status',
  CLIENT_BEARER
} = process.env;

if (!FORD_CLIENT_ID || !FORD_REDIRECT_URI || !FORD_AUTH_URL || !FORD_TOKEN_URL) {
  throw new Error('Missing Ford OAuth env values. Copy .env.example to .env and fill in.');
}

function requireClientAuth(req, res, next) {
  if (!CLIENT_BEARER) return next();
  const auth = req.headers.authorization || '';
  if (auth === `Bearer ${CLIENT_BEARER}`) return next();
  return res.status(401).json({ error: 'unauthorized' });
}

let pkceState = null;
let pkceVerifier = null;

// Home
app.get('/', (_, res) => {
  res.type('html').send(`
    <h1>Ford OAuth Proxy</h1>
    <p>Status: ${getTokens() ? 'Connected' : 'Not connected'}</p>
    <p><a href="/oauth/start">Connect Ford account</a> · <a href="/oauth/clear">Disconnect</a></p>
    <hr/>
    <p>After connecting, Scriptable can call:</p>
    <pre>GET ${BASE_URL || 'https://your-domain'}/vehicle/:vin/status</pre>
    ${CLIENT_BEARER ? `<p>Header: Authorization: Bearer ${CLIENT_BEARER}</p>` : ''}
  `);
});

// Begin OAuth (PKCE)
app.get('/oauth/start', (req, res) => {
  const { code_verifier, code_challenge } = generateChallenge();
  pkceVerifier = code_verifier;
  pkceState = (Math.random().toString(36).slice(2) + Date.now());

  const params = {
    response_type: 'code',
    client_id: FORD_CLIENT_ID,
    redirect_uri: FORD_REDIRECT_URI,
    code_challenge: code_challenge,
    code_challenge_method: 'S256',
    scope: 'openid profile offline_access',
    state: pkceState
  };
  const url = `${FORD_AUTH_URL}?${qs.stringify(params)}`;
  res.redirect(url);
});

// OAuth callback
app.get('/oauth/callback', async (req, res) => {
  const { code, state, error, error_description } = req.query;
  if (error) return res.status(400).send(`<h3>OAuth Error</h3><pre>${error}: ${error_description}</pre>`);
  if (!code || state !== pkceState) return res.status(400).send('Invalid state or missing code');

  // Exchange code for tokens
  const body = {
    grant_type: 'authorization_code',
    code,
    redirect_uri: FORD_REDIRECT_URI,
    client_id: FORD_CLIENT_ID,
    code_verifier: pkceVerifier
  };
  try {
    const r = await fetch(FORD_TOKEN_URL, {
      method: 'POST',
      headers: { 'Content-Type': 'application/x-www-form-urlencoded', 'Accept': 'application/json' },
      body: qs.stringify(body)
    });
    const j = await r.json();
    if (!r.ok) return res.status(r.status).send(`<pre>${JSON.stringify(j, null, 2)}</pre>`);
    if (!j.access_token || !j.refresh_token) return res.status(500).send(`<pre>Missing tokens: ${JSON.stringify(j)}</pre>`);
    saveTokens({ access_token: j.access_token, refresh_token: j.refresh_token, expires_in: j.expires_in || 300 });
    return res.type('html').send(`<h3>Connected ✔</h3><p>You can close this tab.</p>`);
  } catch (e) {
    return res.status(500).send(`<pre>${e}</pre>`);
  }
});

app.get('/oauth/clear', (_, res) => {
  clearTokens();
  res.redirect('/');
});

// Token refresh
async function ensureAccessToken() {
  const t = getTokens();
  if (!t) throw new Error('not_connected');
  const now = Math.floor(Date.now()/1000);
  if (t.expires_at && t.expires_at - 60 > now) return t.access_token; // still valid

  // refresh
  const body = {
    grant_type: 'refresh_token',
    refresh_token: t.refresh_token,
    client_id: FORD_CLIENT_ID
  };
  const r = await fetch(FORD_TOKEN_URL, {
    method: 'POST',
    headers: { 'Content-Type': 'application/x-www-form-urlencoded', 'Accept': 'application/json' },
    body: qs.stringify(body)
  });
  const j = await r.json();
  if (!r.ok) throw new Error(`refresh_failed:${r.status}:${JSON.stringify(j)}`);
  saveTokens({ access_token: j.access_token, refresh_token: j.refresh_token || t.refresh_token, expires_in: j.expires_in || 300 });
  return j.access_token;
}

// Vehicles (optional)
app.get('/vehicles', requireClientAuth, async (req, res) => {
  try {
    const token = await ensureAccessToken();
    const r = await fetch(FORD_VEHICLES_ENDPOINT, {
      headers: {
        'Authorization': `Bearer ${token}`,
        'Accept': 'application/json',
        'Application-Id': '71A3AD0A-CF46-4CCF-B473-FC7FE5BC4592',
        'User-Agent': 'FordPassProxy/1.0'
      }
    });
    const j = await r.json();
    return res.status(r.ok ? 200 : r.status).json(j);
  } catch (e) {
    return res.status(500).json({ error: String(e) });
  }
});

// Vehicle status
app.get('/vehicle/:vin/status', requireClientAuth, async (req, res) => {
  const { vin } = req.params;
  try {
    const token = await ensureAccessToken();
    const url = `${FORD_API_BASE}${FORD_STATUS_ENDPOINT.replace('{VIN}', vin)}`;
    const r = await fetch(url, {
      headers: {
        'Authorization': `Bearer ${token}`,
        'Accept': 'application/json',
        'Application-Id': '71A3AD0A-CF46-4CCF-B473-FC7FE5BC4592',
        'User-Agent': 'FordPassProxy/1.0'
      }
    });
    const j = await r.json();
    if (!r.ok) return res.status(r.status).json(j);

    const s = j.status || j;
    const out = {
      lockState: (s?.doorStatus?.value || s?.doorStatus?.lockStatus || s?.doors?.lockStatus) ?? null,
      fuelPct: s?.fuel?.fuelLevel ?? s?.fuelLevel ?? null,
      battPct: s?.evStatus?.batteryStatus?.stateOfCharge ?? null,
      rangeKm: s?.evStatus?.estimatedDistanceToEmpty ?? s?.distanceToEmpty ?? null,
      odometerKm: s?.odometer?.value ?? s?.odometer ?? null,
      tires: {
        fl: s?.tirePressure?.frontLeft?.value ?? null,
        fr: s?.tirePressure?.frontRight?.value ?? null,
        rl: s?.tirePressure?.rearLeft?.value ?? null,
        rr: s?.tirePressure?.rearRight?.value ?? null
      },
      outsideTempC:
        s?.outsideTemperature?.valueC ??
        s?.outsideTempC ?? s?.ambientTemperatureC ??
        (typeof s?.outsideTemperature === 'number' ? s?.outsideTemperature : null),
      lastUpdated: s?.lastRefresh ?? s?.lastUpdated ?? null,
      raw: j
    };
    return res.json(out);
  } catch (e) {
    return res.status(500).json({ error: String(e) });
  }
});

app.listen(PORT, () => log.info(`Ford OAuth proxy listening on :${PORT}`));
