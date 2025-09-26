// tokenStore.js — file-based, encrypted (no native deps)
import CryptoJS from 'crypto-js';
import fs from 'fs';

const ENC_KEY = process.env.ENC_KEY;
if (!ENC_KEY || ENC_KEY.length < 16) {
  throw new Error('ENC_KEY not set or too short');
}

const PATH = 'data.tokens.json';

function enc(plain) { return CryptoJS.AES.encrypt(plain, ENC_KEY).toString(); }
function dec(cipher) { return CryptoJS.AES.decrypt(cipher, ENC_KEY).toString(CryptoJS.enc.Utf8); }

function readRaw() {
  try { return JSON.parse(fs.readFileSync(PATH, 'utf8')); } catch { return null; }
}
function writeRaw(obj) {
  fs.writeFileSync(PATH, JSON.stringify(obj, null, 2));
}

export function saveTokens({ access_token, refresh_token, expires_in }) {
  const expires_at = Math.floor(Date.now()/1000) + (expires_in || 300);
  const payload = {
    access_token: enc(access_token),
    refresh_token: enc(refresh_token),
    expires_at
  };
  writeRaw(payload);
}

export function getTokens() {
  const raw = readRaw();
  if (!raw) return null;
  return {
    access_token: dec(raw.access_token),
    refresh_token: dec(raw.refresh_token),
    expires_at: raw.expires_at
  };
}

export function clearTokens() {
  try { fs.unlinkSync(PATH); } catch {}
}