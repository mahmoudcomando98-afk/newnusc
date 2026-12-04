/**
 * Shared helpers for solution image paths and signed URLs.
 */
import { getSignedMaterialUrl, normalizeObjectPath } from './signed-url-cache.js';
import { supabase } from './supabase.js';

/** Normalize a storage object path or full URL into a bucket-relative path. */
export function normalizeStoragePath(raw) {
  return normalizeObjectPath(raw);
}

/** Read solution path from a button[data-solution] (may be URI-encoded). */
export function decodeDataSolution(btn) {
  if (!btn) return '';
  const raw = btn.getAttribute('data-solution') || btn.dataset?.solution || '';
  if (!raw) return '';
  try {
    return decodeURIComponent(raw);
  } catch {
    return raw;
  }
}

/**
 * Resolve a solution image path to a usable URL for <img src>.
 * Tries signed URL first, then public URL.
 */
export async function resolveSolutionUrl(path) {
  const normalized = normalizeStoragePath(path);
  if (!normalized) return null;
  try {
    return await getSignedMaterialUrl(normalized, 3600);
  } catch (err) {
    console.warn('[NUSC] resolveSolutionUrl signed failed:', err?.message || err);
  }
  try {
    const { data } = supabase.storage.from('materials').getPublicUrl(normalized);
    if (data?.publicUrl) return data.publicUrl;
  } catch (err) {
    console.warn('[NUSC] resolveSolutionUrl public failed:', err?.message || err);
  }
  return null;
}

export async function resolveSolutionImageUrl(path) {
  return resolveSolutionUrl(path);
}
