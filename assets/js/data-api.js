/**
 * Shared lightweight Supabase loaders + cohort filter.
 */
import { supabase } from './supabase.js';
import { filterByMyCohort } from './cohort.js';

const QUERY_MS = 10000;

function withTimeout(promise, ms = QUERY_MS, label = 'query') {
  return Promise.race([
    promise,
    new Promise((_, reject) =>
      setTimeout(() => reject(new Error('انتهت مهلة تحميل البيانات (' + label + ')')), ms)
    )
  ]);
}

export function isVisibleRow(row) {
  if (!row) return false;
  if (row.is_published === false) return false;
  if (row.is_active === false) return false;
  if (row.publish_at) {
    const t = new Date(row.publish_at).getTime();
    if (!Number.isNaN(t) && t > Date.now()) return false;
  }
  if (row.expires_at) {
    const t = new Date(row.expires_at).getTime();
    if (!Number.isNaN(t) && t < Date.now()) return false;
  }
  return true;
}

async function selectCols(table, cols, { order = 'created_at', ascending = false, limit = 50 } = {}) {
  let q = supabase.from(table).select(cols);
  if (order) q = q.order(order, { ascending });
  if (limit) q = q.limit(limit);
  const { data, error } = await withTimeout(q, QUERY_MS, table);
  if (error) throw error;
  return data || [];
}

const narrowState = new Map();

async function selectSafe(table, preferredCols, opts) {
  if (narrowState.get(table) !== 'failed') {
    try {
      return await selectCols(table, preferredCols, opts);
    } catch (err) {
      console.warn('[data-api] narrow select failed for', table, err?.message || err);
      narrowState.set(table, 'failed');
    }
  }
  try {
    return await selectCols(table, '*', opts);
  } catch (err2) {
    console.warn('[data-api] * select failed for', table, err2?.message || err2);
    return [];
  }
}

function isLectureMaterialType(type) {
  const t = String(type || 'lecture').toLowerCase().trim();
  const excluded = new Set(['section','sections','assignment','assignments','quiz','past_exam','summary','summaries']);
  return !excluded.has(t);
}

export async function getVisibleSubjectIdSet() {
  try {
    let rows = await selectSafe('subjects', 'id, is_published, is_active, cohort_id', { order: 'name', ascending: true, limit: 300 });
    if (!rows || !rows.length) {
      rows = await selectSafe('subjects', 'id, is_published, is_active', { order: 'name', ascending: true, limit: 300 });
    }
    let visible = (rows || []).filter(isVisibleRow);
    try { visible = await filterByMyCohort(visible); } catch (e) { console.warn('[data-api] cohort filter skipped', e?.message || e); }
    return new Set(visible.map((s) => s.id).filter(Boolean));
  } catch {
    return null;
  }
}

export async function filterByVisibleSubjects(rows) {
  const list = rows || [];
  if (!list.length) return list;
  const ids = await getVisibleSubjectIdSet();
  let out = list;
  if (ids) {
    out = ids.size === 0
      ? list.filter((row) => !row.subject_id)
      : list.filter((row) => !row.subject_id || ids.has(row.subject_id));
  }
  try { out = await filterByMyCohort(out); } catch (e) { console.warn('[data-api] cohort row filter skipped', e?.message || e); }
  return out;
}

export async function fetchSubjects(limit = 50) {
  let rows = await selectSafe('subjects', 'id, name, code, instructor, description, sort_order, is_published, is_active, cohort_id, created_at', { order: 'name', ascending: true, limit });
  if (!rows || !rows.length) {
    rows = await selectSafe('subjects', 'id, name, code, instructor, description, sort_order, is_published, is_active, created_at', { order: 'name', ascending: true, limit });
  }
  let visible = (rows || []).filter(isVisibleRow);
  try { visible = await filterByMyCohort(visible); } catch (e) { console.warn('[data-api] subjects cohort filter skipped', e?.message || e); }
  return visible;
}

export async function fetchAnnouncements(limit = 40) {
  const rows = await selectSafe('announcements', 'id, title, content, body, importance, priority, is_pinned, is_published, publish_at, expires_at, subject_id, created_at', { order: 'created_at', ascending: false, limit: Math.max(limit, 40) });
  const visible = await filterByVisibleSubjects(rows.filter(isVisibleRow));
  return visible.sort((a, b) => {
    const pin = Number(!!b.is_pinned) - Number(!!a.is_pinned);
    if (pin) return pin;
    return new Date(b.created_at || 0) - new Date(a.created_at || 0);
  }).slice(0, limit);
}

export async function fetchMaterials(limit = 40) {
  const rows = await selectSafe('materials', 'id, title, subject_id, material_type, file_type, file_size, is_published, publish_at, is_important, is_pinned, is_delivered, due_at, download_count, created_at', { order: 'created_at', ascending: false, limit });
  return filterByVisibleSubjects(rows.filter(isVisibleRow));
}

export async function fetchQuizzes(limit = 40) {
  let rows = [];
  try {
    rows = await selectSafe('quizzes', 'id, title, subject_id, status, start_at, end_at, quiz_date, duration_minutes, is_published, is_active, created_at', { order: 'created_at', ascending: false, limit: Math.max(limit, 40) });
  } catch {
    rows = await selectSafe('quizzes', 'id, title, subject_id, status, start_at, end_at, is_published, is_active, created_at', { order: 'created_at', ascending: false, limit: Math.max(limit, 40) });
  }
  return filterByVisibleSubjects((rows || []).filter(isVisibleRow));
}

export async function fetchLectureFeed(limit = 20) {
  const [matsResult, lecResult] = await Promise.all([
    selectSafe('materials', 'id, title, subject_id, material_type, file_type, created_at, is_published, publish_at', { order: 'created_at', ascending: false, limit: Math.max(limit, 30) }).catch(() => []),
    selectSafe('lectures', 'id, title, subject_id, lecture_number, lecture_date, created_at, is_published', { order: 'created_at', ascending: false, limit: Math.max(limit, 30) }).catch(() => [])
  ]);
  let materialLectures = (matsResult || []).filter(isVisibleRow).filter((m) => isLectureMaterialType(m.material_type));
  let lectureRows = (lecResult || []).filter(isVisibleRow);
  materialLectures = await filterByVisibleSubjects(materialLectures);
  lectureRows = await filterByVisibleSubjects(lectureRows);
  const merged = [
    ...materialLectures.map((m) => ({ ...m, _kind: 'material' })),
    ...lectureRows.map((l) => ({ ...l, _kind: 'lecture' }))
  ].sort((a, b) => new Date(b.created_at || 0) - new Date(a.created_at || 0));
  return merged.slice(0, limit);
}

export async function fetchSubjectNames(ids) {
  const list = [...new Set((ids || []).filter(Boolean))];
  if (!list.length) return {};
  try {
    const { data, error } = await supabase.from('subjects').select('id, name').in('id', list);
    if (error) throw error;
    const map = {};
    (data || []).forEach((s) => { map[s.id] = s.name; });
    return map;
  } catch {
    return {};
  }
}

export async function fetchAssignmentsDue(limit = 30) {
  let rows = [];
  try {
    rows = await selectSafe('materials', 'id, title, subject_id, material_type, due_at, is_delivered, is_published, publish_at, created_at', { order: 'due_at', ascending: true, limit: Math.max(limit, 40) });
  } catch {
    rows = await selectSafe('materials', 'id, title, subject_id, material_type, due_at, is_delivered, is_published, created_at', { order: 'created_at', ascending: false, limit: 80 });
  }
  const filtered = (rows || []).filter((m) => {
    if (!isVisibleRow(m)) return false;
    if (m.is_delivered) return false;
    const t = String(m.material_type || '').toLowerCase();
    if (t && t !== 'assignment') return false;
    return !!m.due_at;
  });
  const visible = await filterByVisibleSubjects(filtered);
  return visible.sort((a, b) => new Date(a.due_at || 0) - new Date(b.due_at || 0)).slice(0, limit);
}
