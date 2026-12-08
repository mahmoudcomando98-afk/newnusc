import { supabase } from './supabase.js';
import { protectAdminPage } from './auth.js';
import { escapeHtml, showEmpty, showError, showToast, initIcons, timeAgo } from './utils.js';

let profile = null;
const subjectNames = new Map();

const TYPE_LABELS = {
  lecture: 'محاضرات',
  section: 'سكاشن',
  assignment: 'واجبات',
  summary: 'ملخصات',
  past_exam: 'امتحانات'
};

function statusInfo(row) {
  if (!row.is_active) return { label: 'موقوف', cls: 'tl-badge-off' };
  if (row.expires_at && new Date(row.expires_at) < new Date()) return { label: 'منتهي', cls: 'tl-badge-warn' };
  if (row.max_uses != null && Number(row.use_count || 0) >= Number(row.max_uses)) {
    return { label: 'اكتمل الحد', cls: 'tl-badge-warn' };
  }
  return { label: 'نشط', cls: 'tl-badge-ok' };
}

function randomToken() {
  const a = crypto.randomUUID().replace(/-/g, '');
  const b = crypto.randomUUID().replace(/-/g, '');
  return `${a}${b}`.slice(0, 48);
}

function linkUrl(token) {
  return `${window.location.origin}/teacher-upload.html?t=${encodeURIComponent(token)}`;
}

async function init() {
  const result = await protectAdminPage();
  if (!result) return;
  profile = result.profile;
  initIcons();

  document.getElementById('add-btn')?.addEventListener('click', () => {
    document.getElementById('form-panel')?.classList.remove('hidden');
    document.getElementById('created-box')?.classList.add('hidden');
  });
  document.getElementById('cancel-btn')?.addEventListener('click', () => {
    document.getElementById('form-panel')?.classList.add('hidden');
  });
  document.getElementById('link-form')?.addEventListener('submit', onCreate);
  document.getElementById('copy-btn')?.addEventListener('click', async () => {
    const url = document.getElementById('created-url')?.value || '';
    try {
      await navigator.clipboard.writeText(url);
      showToast('تم نسخ الرابط.', 'success');
    } catch {
      showToast('انسخ الرابط يدويًا.', 'info');
    }
  });

  await loadSubjects();
  await loadLinks();
}

async function loadSubjects() {
  const { data, error } = await supabase.from('subjects').select('id, name, is_active, is_published').order('name');
  if (error) throw error;
  const select = document.getElementById('subject_id');
  (data || []).forEach((s) => {
    subjectNames.set(s.id, s.name);
    const opt = document.createElement('option');
    opt.value = s.id;
    const hidden = s.is_active === false || s.is_published === false;
    opt.textContent = hidden ? `${s.name} (مخفية)` : s.name;
    select.appendChild(opt);
  });
}

async function loadLinks() {
  const el = document.getElementById('list');
  try {
    const { data, error } = await supabase
      .from('teacher_upload_links')
      .select('*')
      .order('created_at', { ascending: false })
      .limit(50);
    if (error) throw error;
    if (!data?.length) {
      showEmpty(el, 'لسه مفيش روابط. اضغط «رابط جديد».');
      return;
    }
    el.innerHTML = data
      .map((row) => {
        const url = linkUrl(row.token);
        const st = statusInfo(row);
        const types = Array.isArray(row.allowed_types) ? row.allowed_types : [];
        const typeBadges = types
          .map((t) => `<span class="tl-badge">${escapeHtml(TYPE_LABELS[t] || t)}</span>`)
          .join('');
        const uses = `استخدام ${row.use_count || 0}${row.max_uses != null ? ' / ' + row.max_uses : ''}`;
        const when = escapeHtml(timeAgo(row.created_at) || '');
        return `<article class="tl-card">
          <div class="tl-card-top">
            <div style="min-width:0;flex:1">
              <h3 class="tl-card-title">${escapeHtml(subjectNames.get(row.subject_id) || 'مادة')}</h3>
              <p class="tl-card-sub">${row.label ? escapeHtml(row.label) + ' · ' : ''}${uses}${when ? ' · ' + when : ''}</p>
              <div class="tl-badges">
                <span class="tl-badge ${st.cls}">${st.label}</span>
                ${typeBadges}
              </div>
              <input class="tl-url" readonly dir="ltr" value="${escapeHtml(url)}" />
              <div class="tl-actions">
                <button type="button" class="btn btn-sm btn-primary" data-copy="${escapeHtml(url)}">نسخ الرابط</button>
                ${row.is_active
                  ? `<button type="button" class="btn btn-sm btn-outline" data-disable="${row.id}">إيقاف</button>`
                  : `<button type="button" class="btn btn-sm btn-outline" data-enable="${row.id}">تفعيل</button>`}
                <button type="button" class="btn btn-sm btn-danger" data-delete="${row.id}">حذف</button>
              </div>
            </div>
          </div>
        </article>`;
      })
      .join('');

    el.querySelectorAll('[data-copy]').forEach((btn) => {
      btn.addEventListener('click', async () => {
        try {
          await navigator.clipboard.writeText(btn.dataset.copy);
          showToast('تم النسخ.', 'success');
        } catch {
          showToast('انسخ يدويًا.', 'info');
        }
      });
    });
    el.querySelectorAll('[data-disable]').forEach((btn) => {
      btn.addEventListener('click', async () => {
        const { error } = await supabase
          .from('teacher_upload_links')
          .update({ is_active: false })
          .eq('id', btn.dataset.disable);
        if (error) showToast(error.message, 'error');
        else {
          showToast('الرابط اتوقف.', 'success');
          await loadLinks();
        }
      });
    });
    el.querySelectorAll('[data-enable]').forEach((btn) => {
      btn.addEventListener('click', async () => {
        const { error } = await supabase
          .from('teacher_upload_links')
          .update({ is_active: true })
          .eq('id', btn.dataset.enable);
        if (error) showToast(error.message, 'error');
        else {
          showToast('الرابط اتفعّل.', 'success');
          await loadLinks();
        }
      });
    });
    el.querySelectorAll('[data-delete]').forEach((btn) => {
      btn.addEventListener('click', async () => {
        if (!confirm('حذف الرابط؟')) return;
        const { error } = await supabase.from('teacher_upload_links').delete().eq('id', btn.dataset.delete);
        if (error) showToast(error.message, 'error');
        else {
          showToast('اتحذف.', 'success');
          await loadLinks();
        }
      });
    });
  } catch (error) {
    console.error(error);
    showError(
      el,
      'تعذر تحميل الروابط. لو الجدول مش موجود، نفّذ ملف SQL: supabase/teacher_upload_links.sql'
    );
  }
}

async function onCreate(event) {
  event.preventDefault();
  const subjectId = document.getElementById('subject_id').value;
  const label = document.getElementById('label').value.trim() || null;
  const expiresRaw = document.getElementById('expires_at').value;
  const maxUsesRaw = document.getElementById('max_uses').value;
  const types = [...document.querySelectorAll('input[name="types"]:checked')].map((el) => el.value);

  if (!subjectId) {
    showToast('اختار المادة.', 'error');
    return;
  }
  if (!types.length) {
    showToast('اختار قسم واحد على الأقل.', 'error');
    return;
  }

  const token = randomToken();
  const payload = {
    token,
    subject_id: subjectId,
    label,
    allowed_types: types,
    is_active: true,
    expires_at: expiresRaw ? new Date(expiresRaw).toISOString() : null,
    max_uses: maxUsesRaw ? Number(maxUsesRaw) : null,
    created_by: profile?.id || null
  };

  const { error } = await supabase.from('teacher_upload_links').insert(payload);
  if (error) {
    showToast(error.message || 'تعذر إنشاء الرابط. تأكد من تنفيذ SQL.', 'error');
    return;
  }

  const url = linkUrl(token);
  document.getElementById('created-url').value = url;
  document.getElementById('created-box')?.classList.remove('hidden');
  document.getElementById('form-panel')?.classList.add('hidden');
  document.getElementById('link-form')?.reset();
  showToast('الرابط اتعمل.', 'success');
  await loadLinks();
}

init().catch((err) => {
  console.error(err);
  showError(document.getElementById('list'), 'تعذر فتح الصفحة.');
});
