/**
 * Reuse signed Storage URLs within the tab session.
 * Longer TTL + session reuse reduces re-sign + re-download (Storage Egress).
 */
import { supabase } from './supabase.js';

const cache = new Map();

/** Default 1 hour — same token in-session lets the browser HTTP-cache the file bytes. */
const DEFAULT_TTL_SEC = 3600;

/** Strip bucket prefix / full URL noise so createSignedUrl gets a clean object path. */
export function normalizeObjectPath(raw) {
  if (!raw) return '';
  let path = String(raw).trim();
  if (!path) return '';
  try {
    if (/^https?:\/\//i.test(path)) {
      const u = new URL(path);
      const markers = [
        '/object/public/materials/',
        '/object/sign/materials/',
        '/object/authenticated/materials/',
        '/storage/v1/object/public/materials/',
        '/storage/v1/object/sign/materials/'
      ];
      for (const m of markers) {
        const idx = u.pathname.indexOf(m);
        if (idx !== -1) {
          path = decodeURIComponent(u.pathname.slice(idx + m.length));
          break;
        }
      }
      path = path.split('?')[0];
    }
  } catch {
    /* keep path */
  }
  path = path.replace(/^\/+/, '');
  if (path.startsWith('materials/')) path = path.slice('materials/'.length);
  try {
    path = decodeURIComponent(path);
  } catch {
    /* keep */
  }
  return path;
}

/**
 * @param {string} path storage object path
 * @param {number} [ttlSec=3600] signed URL lifetime (seconds)
 * @param {string} [bucket='materials']
 * @returns {Promise<string>} signed URL
 */
export async function getSignedMaterialUrl(path, ttlSec = DEFAULT_TTL_SEC, bucket = 'materials') {
  const normalized = normalizeObjectPath(path);
  if (!normalized) throw new Error('مسار الملف فاضي');

  const candidates = [normalized];
  try {
    const enc = encodeURI(normalized);
    if (enc !== normalized) candidates.push(enc);
  } catch {
    /* ignore */
  }

  let lastError = null;
  for (const objectPath of candidates) {
    const key = bucket + ':' + objectPath;
    const now = Date.now();
    const hit = cache.get(key);
    if (hit && hit.expiresAt > now + 90_000) {
      return hit.url;
    }
    try {
      const { data, error } = await supabase.storage.from(bucket).createSignedUrl(objectPath, ttlSec);
      if (error) {
        lastError = error;
        continue;
      }
      if (!data?.signedUrl) {
        lastError = new Error('تعذر إنشاء رابط الملف');
        continue;
      }
      cache.set(key, {
        url: data.signedUrl,
        expiresAt: now + ttlSec * 1000
      });
      return data.signedUrl;
    } catch (err) {
      lastError = err;
    }
  }

  try {
    const { data: pub } = supabase.storage.from(bucket).getPublicUrl(normalized);
    if (pub?.publicUrl) return pub.publicUrl;
  } catch {
    /* ignore */
  }

  throw lastError || new Error('تعذر إنشاء رابط الملف');
}

export function peekSignedMaterialUrl(path, bucket = 'materials') {
  const normalized = normalizeObjectPath(path);
  const hit = cache.get(bucket + ':' + normalized);
  if (hit && hit.expiresAt > Date.now() + 90_000) return hit.url;
  return null;
}

export function clearSignedUrlCache() {
  cache.clear();
}
