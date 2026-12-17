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
  $('audit-refresh')?.addEventListener('click', () => loadLogs());
}

(async function init() {
  const ok = await protectOwnerPage();
  if (!ok) return;
  document.documentElement.classList.remove('admin-auth-pending');
  initIcons();
  bindUi();
  await loadLogs();
})();
