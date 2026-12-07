/**
 * أعلام الميزات المؤقتة (مثل زر الترم الثاني) عبر platform_settings
 */
import { supabase } from './supabase.js';

export const FEATURE_TERM2 = 'feature_term2';

function normalize(raw) {
  if (raw == null) return { enabled: false };
  if (typeof raw === 'boolean') return { enabled: raw };
  if (typeof raw === 'string') {
    try { return normalize(JSON.parse(raw)); } catch { return { enabled: raw === 'true' || raw === '1' }; }
  }
  if (typeof raw === 'object') {
    return {
      enabled: !!raw.enabled,
      title: typeof raw.title === 'string' ? raw.title : '',
      updated_at: raw.updated_at || null
    };
  }
  return { enabled: false };
}

export async function getFeatureFlag(key) {
  const { data, error } = await supabase
    .from('platform_settings')
    .select('value')
    .eq('key', key)
    .maybeSingle();
  if (error) throw error;
  return normalize(data?.value);
}

/** الأدمن: تفعيل أو إلغاء ميزة بضغطة واحدة */
export async function setFeatureFlag(key, enabled, meta = {}) {
  const value = {
    enabled: !!enabled,
    title: meta.title || '',
    updated_at: new Date().toISOString()
  };
  const { error } = await supabase.from('platform_settings').upsert(
    {
      key,
      value,
      description: meta.description || key
    },
    { onConflict: 'key' }
  );
  if (error) throw error;
  return value;
}

export async function toggleFeatureFlag(key, meta = {}) {
  const current = await getFeatureFlag(key);
  return setFeatureFlag(key, !current.enabled, meta);
}
