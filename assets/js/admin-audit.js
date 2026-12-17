/**
 * سجل نشاط المنصة — للمسؤول فقط
 */
import { supabase } from './supabase.js';
import { protectOwnerPage } from './auth.js';
import { escapeHtml, showToast, initIcons } from './utils.js';

const state = {
  rows: [],
  actors: {},
  filterAction: '',
  search: ''
};

const $ = (id) => document.getElementById(id);

function actionBadge(action) {
  const a = String(action || '');
  let cls = 'badge';
  if (/حذف|حظر/.test(a)) cls += ' badge-off';
  else if (/إضافة|رفع|نشر|إرسال/.test(a)) cls += ' badge-success';
  else if (/تعديل|تغيير|فك/.test(a)) cls += ' badge-admin';
  return '<span class="' + cls + '">' + escapeHtml(a) + '</span>';
}

function formatMeta(meta) {
  if (!meta || typeof meta !== 'object') return '';
  const parts = [];
  const keys = [
    'full_name',
    'code',
    'title',
    'name',
    'role',
    'old_role',
    'exam_date',
    'material_type',
    'is_active',
    'is_banned'
  ];
  for (const k of keys) {
    if (meta[k] != null && meta[k] !== '') {
      parts.push(k + ': ' + String(meta[k]));
    }
  }
  if (!parts.length) {
    try {
      const s = JSON.stringify(meta);
      return s.length > 120 ? s.slice(0, 120) + '…' : s;
    } catch {
      return '';
    }
  }
  return parts.join(' · ');
}

function actorName(actorId) {
  if (!actorId) return 'نظام / غير معروف';
  const p = state.actors[actorId];
  if (!p) return String(actorId).slice(0, 8) + '…';
  return p.full_name || p.email || String(actorId).slice(0, 8);
}

function filtered() {
  let rows = state.rows;
  if (state.filterAction) {
    rows = rows.filter((r) => String(r.action || '').includes(state.filterAction));
  }
  const q = state.search.trim().toLowerCase();
  if (q) {
    rows = rows.filter((r) => {
      const actor = actorName(r.actor_id).toLowerCase();
      const meta = formatMeta(r.meta).toLowerCase();
      return (
        actor.includes(q) ||
        String(r.action || '')
          .toLowerCase()
          .includes(q) ||
        String(r.entity_type || '')
          .toLowerCase()
          .includes(q) ||
        meta.includes(q)
      );
    });
  }
  return rows;
}

function render() {
  const el = $('audit-list');
  if (!el) return;
  const rows = filtered().slice(0, 500);
  if ($('audit-count')) $('audit-count').textContent = String(filtered().length);

  if (!rows.length) {
    el.innerHTML =
      '<p class="text-muted" style="text-align:center;padding:24px">مفيش سجلات مطابقة.</p>';
    return;
  }

  el.innerHTML = rows
    .map((r) => {
      const when = r.created_at
        ? new Date(r.created_at).toLocaleString('ar-EG', {
            dateStyle: 'medium',
            timeStyle: 'short'
          })
        : '';
      return (
        '<article class="audit-row">' +
        '<div class="audit-row-top">' +
        actionBadge(r.action) +
        '<time class="audit-time">' +
        escapeHtml(when) +
        '</time></div>' +
        '<div class="audit-actor">بواسطة: <strong>' +
        escapeHtml(actorName(r.actor_id)) +
        '</strong></div>' +
        (r.entity_type
          ? '<div class="audit-entity text-muted text-sm">الكيان: ' +
            escapeHtml(r.entity_type) +
            (r.entity_id ? ' · ' + escapeHtml(String(r.entity_id).slice(0, 36)) : '') +
            '</div>'
          : '') +
        (formatMeta(r.meta)
          ? '<div class="audit-meta text-sm">' + escapeHtml(formatMeta(r.meta)) + '</div>'
          : '') +
        '</article>'
      );
    })
    .join('');
}

function staffRoleLabel(role) {
  const r = String(role || '').toLowerCase();
  if (r === 'owner' || r === 'super_admin') return { text: 'مسؤول', cls: 'badge-owner' };
  if (r === 'admin') return { text: 'أدمن', cls: 'badge-admin' };
  if (r === 'moderator') return { text: 'مشرف', cls: 'badge-admin' };
  return { text: role || '—', cls: 'badge' };
}

function renderAdmins(list) {
  const el = $('admins-list');
  if (!el) return;
  if ($('admins-count')) $('admins-count').textContent = String(list.length);
  if (!list.length) {
    el.innerHTML = '<p class="text-muted" style="padding:8px;margin:0">مفيش أدمنز ظاهرين.</p>';
    return;
  }
  el.innerHTML = list
    .map((p) => {
      const role = staffRoleLabel(p.role);
      const status =
        p.is_active === false || p.is_banned
          ? '<span class="badge badge-off">موقوف</span>'
          : '<span class="badge badge-success">نشط</span>';
      const code = p.code ? '<span class="admin-person-meta">كود: ' + escapeHtml(p.code) + '</span>' : '';
      return (
        '<div class="admin-person">' +
        '<div><div class="admin-person-name">' +
        escapeHtml(p.full_name || p.email || 'بدون اسم') +
        '</div>' +
        code +
        (p.email ? '<div class="admin-person-meta">' + escapeHtml(p.email) + '</div>' : '') +
        '</div><div style="display:flex;gap:6px;align-items:center;flex-wrap:wrap">' +
        '<span class="badge ' +
        role.cls +
        '">' +
        role.text +
        '</span>' +
        status +
        '</div></div>'
      );
    })
    .join('');
}

async function loadAdmins() {
  const el = $('admins-list');
  if (el) el.innerHTML = '<div class="skeleton skeleton-title"></div>';

  // من profiles
  const { data: profiles, error: pErr } = await supabase
    .from('profiles')
    .select('id, full_name, email, role, is_active, is_banned')
    .in('role', ['admin', 'super_admin', 'owner', 'moderator'])
    .order('full_name', { ascending: true })
    .limit(200);

  // من student_codes (لو الدور هناك ومش متزامن)
  const { data: codes } = await supabase
    .from('student_codes')
    .select('id, code, full_name, role, is_active, linked_user_id')
    .in('role', ['admin', 'super_admin', 'owner', 'moderator'])
    .order('full_name', { ascending: true })
    .limit(200);

  const byKey = new Map();

  for (const p of profiles || []) {
    byKey.set(p.id, {
      id: p.id,
      full_name: p.full_name,
      email: p.email,
      role: p.role,
      is_active: p.is_active,
      is_banned: p.is_banned,
      code: null
    });
  }

  for (const c of codes || []) {
    const key = c.linked_user_id || 'code:' + c.id;
    const existing = byKey.get(key);
    if (existing) {
      existing.code = c.code;
      if (!existing.full_name) existing.full_name = c.full_name;
      // لو profiles طالب والكود مسؤول — اعتبر دور الكود
      const cr = String(c.role || '').toLowerCase();
      const pr = String(existing.role || '').toLowerCase();
      if ((cr === 'owner' || cr === 'super_admin') && pr !== 'owner' && pr !== 'super_admin') {
        existing.role = c.role;
      }
    } else {
      byKey.set(key, {
        id: key,
        full_name: c.full_name,
        email: null,
        role: c.role,
        is_active: c.is_active !== false,
        is_banned: false,
        code: c.code
      });
    }
  }

  if (pErr) {
    console.warn('[audit] loadAdmins profiles', pErr);
  }

  const list = [...byKey.values()].sort((a, b) => {
    const rank = (r) => {
      r = String(r || '').toLowerCase();
      if (r === 'owner' || r === 'super_admin') return 0;
      if (r === 'admin') return 1;
      if (r === 'moderator') return 2;
      return 3;
    };
    const d = rank(a.role) - rank(b.role);
    if (d !== 0) return d;
    return String(a.full_name || '').localeCompare(String(b.full_name || ''), 'ar');
  });

  renderAdmins(list);
}

async function loadLogs() {
  const el = $('audit-list');
  if (el) el.innerHTML = '<div class="skeleton-card"><div class="skeleton skeleton-title"></div></div>';

  const { data, error } = await supabase
    .from('audit_logs')
    .select('id, actor_id, action, entity_type, entity_id, meta, created_at')
    .order('created_at', { ascending: false })
    .limit(800);

  if (error) {
    console.error(error);
    if (el)
      el.innerHTML =
        '<p class="text-muted" style="padding:16px;text-align:center">تعذر تحميل السجل. تأكد من تنفيذ supabase/audit_activity_log.sql وأن حسابك مسؤول.<br><small>' +
        escapeHtml(error.message) +
        '</small></p>';
    showToast('تعذر تحميل سجل النشاط', 'error');
    return;
  }

  state.rows = data || [];
  const ids = [...new Set(state.rows.map((r) => r.actor_id).filter(Boolean))];
  if (ids.length) {
    const { data: profiles } = await supabase
      .from('profiles')
      .select('id, full_name, email, role')
      .in('id', ids);
    state.actors = Object.fromEntries((profiles || []).map((p) => [p.id, p]));
  } else {
    state.actors = {};
  }
  render();
}

function bindUi() {
  $('audit-search')?.addEventListener('input', (e) => {
    state.search = e.target.value || '';
    render();
  });
  $('audit-filter')?.addEventListener('change', (e) => {
    state.filterAction = e.target.value || '';
    render();
  });
  $('audit-refresh')?.addEventListener('click', () => Promise.all([loadAdmins(), loadLogs()]));
}

(async function init() {
  const ok = await protectOwnerPage();
  if (!ok) return;
  document.documentElement.classList.remove('admin-auth-pending');
  initIcons();
  bindUi();
  await Promise.all([loadAdmins(), loadLogs()]);
})();
