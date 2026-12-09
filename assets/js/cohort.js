/**
 * فرق المنصة — helpers للفرونت
 */
import { supabase } from './supabase.js';

let cached = null;

export async function loadCohorts({ activeOnly = true } = {}) {
  let q = supabase.from('cohorts').select('id, name, slug, sort_order, is_active, is_default').order('sort_order', { ascending: true });
  if (activeOnly) q = q.eq('is_active', true);
  const { data, error } = await q;
  if (error) throw error;
  return data || [];
}

export async function getMyProfileCohort() {
  if (cached) return cached;
  const { data: auth } = await supabase.auth.getUser();
  const uid = auth?.user?.id;
  if (!uid) return { cohortId: null, role: null, isSuper: false };
  const { data, error } = await supabase
    .from('profiles')
    .select('id, role, cohort_id')
    .eq('id', uid)
    .maybeSingle();
  if (error) throw error;
  const role = String(data?.role || 'student').toLowerCase();
  cached = {
    cohortId: data?.cohort_id || null,
    role,
    isSuper: role === 'super_admin',
    isAdmin: ['admin', 'moderator', 'super_admin'].includes(role)
  };
  return cached;
}

export function clearCohortCache() {
  cached = null;
}

/** للطالب: فلترة صفوف حسب فرقته. للـ super_admin: بدون فلترة. */
export async function filterByMyCohort(rows, { subjectCohortMap = null } = {}) {
  const list = rows || [];
  if (!list.length) return list;
  const me = await getMyProfileCohort();
  if (me.isSuper) return list;
  const cid = me.cohortId;
  if (!cid) return []; // طالب بدون فرقة → منصة فاضية
  return list.filter((row) => {
    if (row.cohort_id) return row.cohort_id === cid;
    if (row.subject_id && subjectCohortMap) {
      const sc = subjectCohortMap[row.subject_id];
      return !sc || sc === cid;
    }
    // صف عام بدون cohort: للطالب ما نظهرهاش إلا لو مفيش subject
    return !row.subject_id;
  });
}

export async function defaultCohortId() {
  const rows = await loadCohorts();
  const d = rows.find((c) => c.is_default) || rows[0];
  return d?.id || null;
}
