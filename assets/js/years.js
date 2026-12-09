/**
 * Academic years (cohorts) helper
 */
import { supabase, readProfileCache } from './supabase.js';

let yearsCache = null;
let yearsCacheAt = 0;
const YEARS_TTL = 5 * 60 * 1000;

export async function fetchAcademicYears() {
  const now = Date.now();
  if (yearsCache && now - yearsCacheAt < YEARS_TTL) return yearsCache;
  try {
    const { data, error } = await supabase
      .from('academic_years')
      .select('id, name, slug, sort_order, is_active')
      .eq('is_active', true)
      .order('sort_order', { ascending: true });
    if (error) throw error;
    yearsCache = data || [];
  } catch (err) {
    console.warn('[years]', err?.message || err);
    yearsCache = yearsCache || [];
  }
  yearsCacheAt = Date.now();
  return yearsCache;
}

export function getProfileYearId() {
  try {
    const p = readProfileCache();
    return p?.year_id || null;
  } catch {
    return null;
  }
}

/** سنة العمل الحالية للأدمن (من localStorage أو سنة البروفايل) */
export function getAdminWorkingYearId() {
  try {
    const saved = localStorage.getItem('comando_admin_year_id');
    if (saved) return saved;
  } catch {}
  return getProfileYearId();
}

export function setAdminWorkingYearId(id) {
  try {
    if (id) localStorage.setItem('comando_admin_year_id', id);
    else localStorage.removeItem('comando_admin_year_id');
  } catch {}
}

export function yearLabel(years, id) {
  if (!id || !years?.length) return '';
  const y = years.find((x) => String(x.id) === String(id));
  return y?.name || '';
}
