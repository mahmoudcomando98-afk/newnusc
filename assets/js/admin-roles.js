/**
 * إدارة الصلاحيات — للمسؤول فقط
 */
import { supabase } from './supabase.js';
import { protectOwnerPage } from './auth.js';
import { escapeHtml, showToast, initIcons } from './utils.js';

const state = {
  rows: [],
  search: '',
  filter: '',
  me: { userId: null, isOwner: false }
};

const $ = (id) => document.getElementById(id);
const normalizeCode = (v) => String(v || '').trim().replace(/\s+/g, ' ').toUpperCase();

function isOwnerRole(role) {
  const r = String(role || '').toLowerCase();
  return r === 'owner' || r === 'super_admin';
}

function roleMeta(role) {
  const r = String(role || '').toLowerCase();
  if (r === 'owner' || r === 'super_admin') return { text: 'مسؤول', cls: 'badge-owner', key: 'owner' };
  if (r === 'admin') return { text: 'أدمن', cls: 'badge-admin', key: 'admin' };
  if (r === 'moderator') return { text: 'مشرف', cls: 'badge-mod', key: 'moderator' };
  return { text: 'طالب', cls: 'badge', key: 'student' };
}

function profileRoleFromCodeRole(role) {
  const r = String(role || '').toLowerCase();
  if (r === 'owner' || r === 'super_admin') return 'super_admin';
  if (r === 'admin') return 'admin';
  if (r === 'moderator') return 'moderator';
  return 'student';
}

function initialOf(name) {
  const s = String(name || '?').trim();
  return [...s][0]?.toUpperCase() || '?';
}

function renderStats() {
  const el = $('roles-stats');
  if (!el) return;
  let o = 0,
    a = 0,
    m = 0;
  for (const r of state.rows) {
    const k = roleMeta(r.role).key;
    if (k === 'owner') o++;
    else if (k === 'admin') a++;
    else if (k === 'moderator') m++;
  }
  el.innerHTML =
    '<div class="roles-stat"><div class="roles-stat-n" style="color:#7c3aed">' +
    o +
    '</div><div class="roles-stat-l">مسؤول</div></div>' +
    '<div class="roles-stat"><div class="roles-stat-n" style="color:#b04a12">' +
    a +
    '</div><div class="roles-stat-l">أدمن</div></div>' +
    '<div class="roles-stat"><div class="roles-stat-n" style="color:#1e4fa8">' +
    m +
    '</div><div class="roles-stat-l">مشرف</div></div>' +
    '<div class="roles-stat"><div class="roles-stat-n">' +
    state.rows.length +
    '</div><div class="roles-stat-l">الإجمالي</div></div>';
}

function filtered() {
  let rows = state.rows;
  if (state.filter) {
    rows = rows.filter((r) => roleMeta(r.role).key === state.filter);
  }
  const q = state.search.trim().toLowerCase();
  if (q) {
    rows = rows.filter((r) => {
      return (
        String(r.full_name || '')
          .toLowerCase()
          .includes(q) ||
        String(r.code || '')
          .toLowerCase()
          .includes(q) ||
        String(r.email || '')
          .toLowerCase()
          .includes(q)
      );
    });
  }
  return rows;
}

function renderList() {
  const el = $('roles-list');
  if (!el) return;
  renderStats();
  const rows = filtered();
  if (!rows.length) {
    el.innerHTML =
      '<p class="text-muted" style="text-align:center;padding:20px">مفيش نتائج.</p>';
    return;
  }
  el.innerHTML = rows
    .map((r) => {
      const role = roleMeta(r.role);
      const isOwner = role.key === 'owner';
      const avatarCls =
        'role-avatar' +
        (role.key === 'owner'
          ? ' role-avatar--owner'
          : role.key === 'admin'
            ? ' role-avatar--admin'
            : role.key === 'moderator'
              ? ' role-avatar--mod'
              : '');
      const status =
        r.is_active === false
          ? '<span class="badge badge-off">موقوف</span>'
          : '<span class="badge badge-success">نشط</span>';
      const meta = [r.code ? 'كود: ' + r.code : null, r.email || null].filter(Boolean).join(' · ');
      const locked = isOwner && !state.me.isOwner;
      const selectDisabled = locked ? ' disabled' : '';
      const current = role.key === 'owner' ? 'owner' : role.key;
      return (
        '<article class="role-card' +
        (isOwner ? ' role-card--owner' : '') +
        '" data-id="' +
        escapeHtml(r.id) +
        '">' +
        '<div class="' +
        avatarCls +
        '" aria-hidden="true">' +
        escapeHtml(initialOf(r.full_name)) +
        '</div>' +
        '<div class="role-body">' +
        '<div class="role-name">' +
        escapeHtml(r.full_name || 'بدون اسم') +
        '</div>' +
        (meta ? '<div class="role-meta">' + escapeHtml(meta) + '</div>' : '') +
        '<div class="role-actions">' +
        '<span class="badge ' +
        role.cls +
        '">' +
        role.text +
        '</span>' +
        status +
        '<select class="form-select role-select" data-id="' +
        escapeHtml(r.id) +
        '"' +
        selectDisabled +
        '>' +
        '<option value="owner"' +
        (current === 'owner' ? ' selected' : '') +
        '>مسؤول</option>' +
        '<option value="admin"' +
        (current === 'admin' ? ' selected' : '') +
        '>أدمن</option>' +
        '<option value="moderator"' +
        (current === 'moderator' ? ' selected' : '') +
        '>مشرف</option>' +
        '<option value="student"' +
        (current === 'student' ? ' selected' : '') +
        '>طالب</option>' +
        '</select>' +
        '<button type="button" class="btn btn-sm btn-primary save-role-btn" data-id="' +
        escapeHtml(r.id) +
        '"' +
        (locked ? ' disabled' : '') +
        '>حفظ</button>' +
        '</div></div></article>'
      );
    })
    .join('');
}

async function loadStaff() {
  const el = $('roles-list');
  if (el) el.innerHTML = '<div class="skeleton-card"><div class="skeleton skeleton-title"></div></div>';

  const { data: codes, error } = await supabase
    .from('student_codes')
    .select('id, code, full_name, role, is_active, linked_user_id')
    .in('role', ['admin', 'super_admin', 'owner', 'moderator'])
    .order('full_name', { ascending: true })
    .limit(300);

  if (error) {
    showToast('تعذر تحميل الفريق: ' + error.message, 'error');
    if (el) el.innerHTML = '<p class="text-muted" style="padding:16px;text-align:center">تعذر التحميل.</p>';
    return;
  }

  const linkedIds = [...new Set((codes || []).map((c) => c.linked_user_id).filter(Boolean))];
  let profiles = {};
  if (linkedIds.length) {
    const { data: ps } = await supabase
      .from('profiles')
      .select('id, email, role, is_active, is_banned, full_name')
      .in('id', linkedIds);
    profiles = Object.fromEntries((ps || []).map((p) => [p.id, p]));
  }

  state.rows = (codes || []).map((c) => {
    const p = c.linked_user_id ? profiles[c.linked_user_id] : null;
    return {
      id: c.id,
      code: c.code,
      full_name: c.full_name || p?.full_name || '',
      role: c.role,
      is_active: c.is_active !== false && p?.is_active !== false && !p?.is_banned,
      linked_user_id: c.linked_user_id || null,
      email: p?.email || null
    };
  });

  state.rows.sort((a, b) => {
    const rank = (r) => {
      const k = roleMeta(r).key;
      return k === 'owner' ? 0 : k === 'admin' ? 1 : k === 'moderator' ? 2 : 3;
    };
    const d = rank(a.role) - rank(b.role);
    if (d) return d;
    return String(a.full_name).localeCompare(String(b.full_name), 'ar');
  });

  renderList();
}

async function applyRole(codeRowId, newRole) {
  const row = state.rows.find((r) => String(r.id) === String(codeRowId));
  if (!row) return;
  if (isOwnerRole(row.role) && !state.me.isOwner) {
    showToast('حساب المسؤول محمي.', 'error');
    return;
  }
  if (isOwnerRole(newRole) && !state.me.isOwner) {
    const hasOwner = state.rows.some((r) => isOwnerRole(r.role));
    if (hasOwner) {
      showToast('تعيين مسؤول متاح للمسؤول فقط.', 'error');
      return;
    }
  }

  const role = String(newRole || 'student').toLowerCase() === 'super_admin' ? 'owner' : String(newRole || 'student').toLowerCase();

  const { error } = await supabase
    .from('student_codes')
    .update({ role, updated_at: new Date().toISOString() })
    .eq('id', codeRowId);

  if (error) {
    showToast('تعذر التحديث: ' + error.message, 'error');
    return;
  }

  if (row.linked_user_id) {
    try {
      await supabase
        .from('profiles')
        .update({
          role: profileRoleFromCodeRole(role),
          full_name: row.full_name || undefined
        })
        .eq('id', row.linked_user_id);
    } catch (e) {
      console.warn('[roles] profile sync', e);
    }
  }

  try {
    await supabase.rpc('write_audit_log', {
      p_action: 'تغيير صلاحية',
      p_entity_type: 'student_codes',
      p_entity_id: String(codeRowId),
      p_meta: { code: row.code, full_name: row.full_name, old_role: row.role, new_role: role }
    });
  } catch {
    /* optional */
  }

  showToast('تم تحديث الصلاحية.', 'success');
  await loadStaff();
}

async function promoteByCode() {
  const code = normalizeCode($('promote-code')?.value);
  let role = String($('promote-role')?.value || 'admin').toLowerCase();
  if (!code) {
    showToast('اكتب الكود الجامعي.', 'error');
    return;
  }
  if (role === 'owner' && !state.me.isOwner) {
    const hasOwner = state.rows.some((r) => isOwnerRole(r.role));
    if (hasOwner) {
      showToast('تعيين مسؤول متاح للمسؤول فقط.', 'error');
      return;
    }
  }

  const btn = $('promote-btn');
  if (btn) btn.disabled = true;
  try {
    const { data: row, error: findErr } = await supabase
      .from('student_codes')
      .select('id, code, full_name, role, linked_user_id')
      .eq('code_norm', code)
      .maybeSingle();

    // fallback without code_norm
    let found = row;
    if (findErr || !found) {
      const { data: list } = await supabase
        .from('student_codes')
        .select('id, code, full_name, role, linked_user_id')
        .ilike('code', code)
        .limit(5);
      found = (list || []).find((r) => normalizeCode(r.code) === code) || (list || [])[0];
    }
    if (!found) {
      showToast('الكود غير موجود.', 'error');
      return;
    }
    if (isOwnerRole(found.role) && !state.me.isOwner) {
      showToast('حساب المسؤول محمي.', 'error');
      return;
    }

    const { error } = await supabase
      .from('student_codes')
      .update({ role, updated_at: new Date().toISOString() })
      .eq('id', found.id);
    if (error) {
      showToast('تعذر التحديث: ' + error.message, 'error');
      return;
    }
    if (found.linked_user_id) {
      await supabase
        .from('profiles')
        .update({ role: profileRoleFromCodeRole(role) })
        .eq('id', found.linked_user_id);
    }
    showToast('تم تطبيق الصلاحية على «' + (found.full_name || code) + '».', 'success');
    if ($('promote-code')) $('promote-code').value = '';
    await loadStaff();
  } finally {
    if (btn) btn.disabled = false;
  }
}

function bindUi() {
  $('roles-search')?.addEventListener('input', (e) => {
    state.search = e.target.value || '';
    renderList();
  });
  $('roles-filter')?.addEventListener('change', (e) => {
    state.filter = e.target.value || '';
    renderList();
  });
  $('roles-refresh')?.addEventListener('click', () => loadStaff());
  $('promote-btn')?.addEventListener('click', () => promoteByCode());

  $('roles-list')?.addEventListener('click', async (e) => {
    const btn = e.target.closest('.save-role-btn');
    if (!btn) return;
    const id = btn.getAttribute('data-id');
    const select = $('roles-list')?.querySelector('select.role-select[data-id="' + id + '"]');
    const role = select?.value || 'student';
    btn.disabled = true;
    try {
      await applyRole(id, role);
    } finally {
      btn.disabled = false;
    }
  });
}

(async function init() {
  const ok = await protectOwnerPage();
  if (!ok) return;
  document.documentElement.classList.remove('admin-auth-pending');
  state.me = {
    userId: ok.user?.id || null,
    isOwner: true
  };
  initIcons();
  bindUi();
  await loadStaff();
})();
