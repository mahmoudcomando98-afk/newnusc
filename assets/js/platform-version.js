/**
 * نظام إصدار المنصة — الأدمن ينشر تحديث، والطالب يبحث ويطبّق.
 * التخزين: platform_settings.key = platform_release
 * القيمة: { version: number, message?: string, published_at?: string }
 */

import { supabase } from './supabase.js';

export const RELEASE_KEY = 'platform_release';
export const LOCAL_VERSION_KEY = 'comando_platform_release_v';

function toRelease(raw) {
  if (raw == null) return { version: 0, message: '', published_at: null };
  if (typeof raw === 'number') {
    return { version: raw, message: '', published_at: null };
  }
  if (typeof raw === 'string') {
    try {
      return toRelease(JSON.parse(raw));
    } catch {
      const n = Number(raw);
      return { version: Number.isFinite(n) ? n : 0, message: '', published_at: null };
    }
  }
  if (typeof raw === 'object') {
    const version = Number(raw.version);
    return {
      version: Number.isFinite(version) ? version : 0,
      message: typeof raw.message === 'string' ? raw.message : '',
      published_at: raw.published_at || null
    };
  }
  return { version: 0, message: '', published_at: null };
}

export function getLocalVersion() {
  try {
    const n = Number(localStorage.getItem(LOCAL_VERSION_KEY) || '0');
    return Number.isFinite(n) ? n : 0;
  } catch {
    return 0;
  }
}

export function setLocalVersion(version) {
  try {
    localStorage.setItem(LOCAL_VERSION_KEY, String(version || 0));
  } catch {
    /* ignore quota */
  }
}

export async function fetchPlatformRelease() {
  const { data, error } = await supabase
    .from('platform_settings')
    .select('value')
    .eq('key', RELEASE_KEY)
    .maybeSingle();
  if (error) throw error;
  return toRelease(data?.value);
}

/** الأدمن: يزيد الإصدار برقم واحد وينشر رسالة اختيارية */
export async function publishPlatformRelease({ message = '' } = {}) {
  const current = await fetchPlatformRelease();
  const next = {
    version: (current.version || 0) + 1,
    message: String(message || '').trim().slice(0, 280),
    published_at: new Date().toISOString()
  };
  const { error } = await supabase.from('platform_settings').upsert(
    {
      key: RELEASE_KEY,
      value: next,
      description: 'إصدار المنصة — زر البحث عن تحديثات عند الطلاب'
    },
    { onConflict: 'key' }
  );
  if (error) throw error;
  return next;
}

/**
 * تطبيق التحديث عند الطالب: حفظ الإصدار، مسح كاش الخدمة إن وجد، ثم إعادة تحميل.
 */
export async function applyClientUpdate(release) {
  const version = release?.version ?? 0;
  setLocalVersion(version);

  try {
    if (typeof caches !== 'undefined' && caches.keys) {
      const keys = await caches.keys();
      await Promise.all(keys.map((k) => caches.delete(k)));
    }
  } catch {
    /* ignore */
  }

  try {
    const reg = await navigator.serviceWorker?.getRegistration?.();
    if (reg?.waiting) {
      reg.waiting.postMessage({ type: 'SKIP_WAITING' });
    }
  } catch {
    /* ignore */
  }

  const url = new URL(window.location.href);
  url.searchParams.set('_v', String(version || Date.now()));
  window.location.replace(url.toString());
}

export async function checkPlatformUpdate() {
  const remote = await fetchPlatformRelease();
  const local = getLocalVersion();
  const hasUpdate = remote.version > local;
  return { hasUpdate, remote, local };
}
