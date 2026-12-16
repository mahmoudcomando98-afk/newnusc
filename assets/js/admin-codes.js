import { supabase } from './supabase.js';
import { protectAdminPage } from './auth.js';
import { escapeHtml, showToast, initIcons } from './utils.js';

const state = {
  rows: [],
  parsedRows: [],
  codeCol: -1,
  nameCol: -1,
  genderCol: -1,
  linkedOnly: false,
  me: { userId: null, role: 'student', isOwner: false }
};

const OWNER_ROLES = new Set(['owner', 'super_admin']);
const ADMIN_ROLES = new Set(['owner', 'super_admin', 'admin', 'moderator']);

function isOwnerRole(role) {
  return OWNER_ROLES.has(String(role || '').toLowerCase());
}

function canAssignOwner() {
  if (state.me.isOwner) return true;
  // أول مرة: لو مفيش مسؤول في النظام، الأدمن يقدر يعيّن نفسه مسؤول
  return !(state.rows || []).some((r) => isOwnerRole(r.role));
}

function canManageRow(row) {
  if (!row) return false;
  // المسؤول محمي: الأدمن العادي مش بيقدر يمسحه أو يعدّل صلاحياته الحساسة
  if (isOwnerRole(row.role) && !state.me.isOwner) return false;
  return true;
}


const $ = (id) => document.getElementById(id);
const normalizeCode = (v) => String(v || '').trim().replace(/\s+/g, ' ').toUpperCase();
const normKey = (v) => normalizeCode(v);

function roleLabel(role) {
  const r = String(role || '').toLowerCase();
  if (r === 'owner' || r === 'super_admin') return { text: 'مسؤول', cls: 'badge-owner' };
  if (r === 'admin') return { text: 'أدمن', cls: 'badge-admin' };
  if (r === 'moderator') return { text: 'مشرف', cls: 'badge-mod' };
  return { text: 'طالب', cls: '' };
}

function statusBadge(row) {
  if (row.is_active === false) return '<span class="badge badge-off">موقوف</span>';
  if (row.linked_user_id) return '<span class="badge badge-success">نشط</span>';
  return '<span class="badge">لم يدخل بعد</span>';
}

function studentAvatarHtml(r) {
  const name = String(r.full_name || r.code || '?').trim();
  const initial = [...name][0]?.toUpperCase() || '?';
  const image = r.avatar_url
    ? '<img class="code-student-avatar-img" src="' + escapeHtml(r.avatar_url) + '" alt="" loading="lazy" />'
    : '';
  return (
    '<span class="code-student-avatar" aria-hidden="true"><span>' +
    escapeHtml(initial) +
    '</span>' +
    image +
    '</span>'
  );
}

function studentNameCellHtml(r) {
  return (
    '<span class="code-student-cell">' +
    studentAvatarHtml(r) +
    '<span class="code-student-name">' +
    escapeHtml(r.full_name || '') +
    '</span></span>'
  );
}

function bindStudentAvatarFallbacks(root) {
  root?.querySelectorAll('.code-student-avatar-img').forEach((img) => {
    img.addEventListener('error', () => img.remove(), { once: true });
  });
}

function genderPill(g) {
  if (g === 'male') return '<span class="badge badge-m">شاب</span>';
  if (g === 'female') return '<span class="badge badge-f">شابة</span>';
  return '<span class="text-muted text-xs">تلقائي</span>';
}

function normGender(v) {
  const s = String(v || '').trim().toLowerCase().replace(/[\u064b-\u065f]/g, '');
  if (/^(m|male|boy|man|ذكر|ذكور|شب|شاب|ولد)/.test(s)) return 'male';
  if (/^(f|female|girl|woman|انثى|أنثى|شابة|بنت)/.test(s)) return 'female';
  return null;
}

function genderButtonHtml(r) {
  const label = r.gender === 'male' ? 'شاب' : r.gender === 'female' ? 'شابة' : 'تلقائي';
  const cls = r.gender === 'male' ? 'badge-m' : r.gender === 'female' ? 'badge-f' : 'badge';
  return (
    '<div class="gender-menu-wrap" data-id="' + escapeHtml(r.id) + '">' +
      '<button type="button" class="btn btn-sm gender-btn ' + cls + '" aria-haspopup="true">الجنس: ' + label + '</button>' +
      '<div class="gender-menu hidden" role="menu">' +
        '<button type="button" class="gender-option" data-value="male" role="menuitem">شب (ذكر)</button>' +
        '<button type="button" class="gender-option" data-value="female" role="menuitem">شابة (أنثى)</button>' +
        '<button type="button" class="gender-option" data-value="" role="menuitem">تلقائي (من الاسم)</button>' +
      '</div>' +
    '</div>'
  );
}

function closeGenderMenus() {
  document.querySelectorAll('.gender-menu').forEach((m) => m.classList.add('hidden'));
}

async function setCodeGender(id, gender) {
  const valid = gender === 'male' || gender === 'female' ? gender : null;
  const { error } = await supabase.rpc('admin_set_code_gender', {
    p_code_id: id,
    p_gender: valid
  });
  if (error) {
    showToast('تعذر تحديث الجنس: ' + error.message, 'error');
    return false;
  }
  const row = state.rows.find((r) => r.id === id);
  if (row) row.gender = valid;
  showToast(
    valid === 'male' ? 'اتظبط: شب' : valid === 'female' ? 'اتظبطت: شابة' : 'اترجع تلقائي (من الاسم)',
    'success'
  );
  return true;
}

function filteredRows() {
  const q = ($('search')?.value || '').trim().toLowerCase();
  let rows = state.rows;
  if (state.linkedOnly) rows = rows.filter((r) => !!r.linked_user_id);
  if (!q) return rows;
  return rows.filter(
    (r) =>
      String(r.full_name || '').toLowerCase().includes(q) ||
      String(r.code || '').toLowerCase().includes(q)
  );
}

function updateCounts() {
  const total = state.rows.length;
  const inactive = state.rows.filter((r) => r.is_active === false).length;
  const linked = state.rows.filter((r) => r.linked_user_id).length;
  if ($('count-total')) $('count-total').textContent = String(total);
  if ($('count-active')) $('count-active').textContent = String(total - inactive);
  if ($('count-inactive')) $('count-inactive').textContent = String(inactive);
  if ($('count-linked')) $('count-linked').textContent = String(linked);
}

function rowActionsHtml(r) {
  const protectedOwner = isOwnerRole(r.role) && !state.me.isOwner;
  const parts = [
    '<div class="row-actions">',
    '<button type="button" class="btn btn-sm btn-primary edit-btn">تعديل</button>'
  ];
  if (!protectedOwner) {
    parts.push(
      '<button type="button" class="btn btn-sm btn-outline toggle-btn">' +
        (r.is_active === false ? 'تفعيل' : 'إيقاف') +
        '</button>'
    );
  }
  if (r.device_id || (Array.isArray(r.device_ids) && r.device_ids.length > 0)) {
    parts.push(
      '<button type="button" class="btn btn-sm btn-outline reset-device-btn">إعادة ضبط الأجهزة</button>'
    );
  }
  if (r.linked_user_id && !protectedOwner) {
    parts.push('<button type="button" class="btn btn-sm btn-outline unlink-btn">فك الربط</button>');
  }
  if (!protectedOwner) {
    parts.push('<button type="button" class="btn btn-sm btn-danger delete-btn">حذف</button>');
  } else {
    parts.push('<span class="badge badge-owner" title="محمي">محمي</span>');
  }
  parts.push('</div>');
  return parts.join('');
}

function resetAddForm() {
  const form = $('add-form');
  if (form) form.reset();
  if ($('edit-id')) $('edit-id').value = '';
  if ($('role')) $('role').value = 'student';
  if ($('gender')) $('gender').value = '';
  if ($('max_devices')) $('max_devices').value = '2';
  if ($('add-btn')) {
    $('add-btn').textContent = 'حفظ الكود';
    $('add-btn').dataset.mode = 'create';
  }
  if ($('add-form-title')) $('add-form-title').textContent = 'إضافة كود يدوي';
  if ($('cancel-edit-btn')) $('cancel-edit-btn').classList.add('hidden');
  // خيارات الصلاحية: غير المسؤول مش بيشوف تعيين مسؤول
  syncRoleOptions();
}

function syncRoleOptions() {
  const sel = $('role');
  if (!sel) return;
  const ownerOpt = sel.querySelector('option[value="owner"]');
  if (ownerOpt) {
    const allow = canAssignOwner();
    ownerOpt.disabled = !allow;
    ownerOpt.hidden = !allow;
  }
}

function fillEditForm(row) {
  if (!row) return;
  if ($('edit-id')) $('edit-id').value = row.id;
  if ($('code')) $('code').value = row.code || '';
  if ($('full_name')) $('full_name').value = row.full_name || '';
  if ($('role')) {
    const r = String(row.role || 'student').toLowerCase();
    $('role').value = r === 'super_admin' ? 'owner' : r;
  }
  if ($('gender')) $('gender').value = row.gender === 'male' || row.gender === 'female' ? row.gender : '';
  if ($('max_devices')) $('max_devices').value = String(row.max_devices != null ? row.max_devices : 2);
  if ($('add-btn')) {
    $('add-btn').textContent = 'حفظ التعديلات';
    $('add-btn').dataset.mode = 'edit';
  }
  if ($('add-form-title')) $('add-form-title').textContent = 'تعديل بيانات الطالب';
  if ($('cancel-edit-btn')) $('cancel-edit-btn').classList.remove('hidden');
  syncRoleOptions();
  $('code')?.scrollIntoView({ behavior: 'smooth', block: 'center' });
  $('full_name')?.focus();
}


function renderList() {
  const tbody = $('codes-list');
  const mobile = $('codes-mobile');
  if (!tbody) return;
  const rows = filteredRows().slice(0, 500);
  if (!rows.length) {
    tbody.innerHTML =
      '<tr><td colspan="6" class="text-muted" style="text-align:center;padding:16px">مفيش نتائج.</td></tr>';
    if (mobile)
      mobile.innerHTML =
        '<p class="text-muted" style="text-align:center;padding:16px;margin:0">مفيش نتائج.</p>';
    return;
  }
  tbody.innerHTML = rows
    .map((r) => {
      const role = roleLabel(r.role);
      return (
        '<tr data-id="' +
        escapeHtml(r.id) +
        '"><td>' +
        studentNameCellHtml(r) +
        '</td><td><span class="code-pill">' +
        escapeHtml(r.code || '') +
        '</span></td><td><span class="badge ' +
        role.cls +
        '">' +
        role.text +
        '</span></td><td>' +
        genderButtonHtml(r) +
        '</td><td>' +
        statusBadge(r) +
        '</td><td>' +
        rowActionsHtml(r) +
        '</td></tr>'
      );
    })
    .join('');
  if (mobile) {
    mobile.innerHTML = rows
      .map((r) => {
        const role = roleLabel(r.role);
        return (
          '<article class="code-card" data-id="' +
          escapeHtml(r.id) +
          '">' +
          '<div class="code-card-top"><div class="code-card-name">' +
          studentAvatarHtml(r) +
          '<span>' +
          escapeHtml(r.full_name || '') +
          '</span></div><span class="badge ' +
          role.cls +
          '">' +
          role.text +
          '</span></div>' +
          '<div class="code-card-meta"><span class="code-pill">' +
          escapeHtml(r.code || '') +
          '</span>' +
          statusBadge(r) +
          '</div>' +
          '<div style="margin-bottom:10px">' +
          genderButtonHtml(r) +
          '</div>' +
          rowActionsHtml(r) +
          '</article>'
        );
      })
      .join('');
  }
  bindStudentAvatarFallbacks(tbody);
  bindStudentAvatarFallbacks(mobile);
}

async function loadCodes() {
  const tbody = $('codes-list');
  try {
    const { data, error } = await supabase
      .from('student_codes')
      .select('id, code, full_name, role, gender, is_active, linked_user_id, device_id, device_ids, max_devices, created_at')
      .order('full_name', { ascending: true })
      .limit(10000);
    if (error) throw error;
    const codeRows = data || [];
    const linkedIds = [...new Set(codeRows.map((r) => r.linked_user_id).filter(Boolean))];
    const avatarByUserId = {};
    if (linkedIds.length) {
      try {
        const { data: profiles, error: profilesError } = await supabase
          .from('profiles')
          .select('id, avatar_url')
          .in('id', linkedIds);
        if (profilesError) {
          console.warn('[codes] avatar load skipped:', profilesError.message);
        } else {
          (profiles || []).forEach((profile) => {
            if (profile?.id) avatarByUserId[profile.id] = profile.avatar_url || null;
          });
        }
      } catch (avatarErr) {
        console.warn('[codes] avatar load skipped:', avatarErr?.message || avatarErr);
      }
    }
    state.rows = codeRows.map((r) => ({
      ...r,
      avatar_url: r.linked_user_id ? avatarByUserId[r.linked_user_id] || null : null
    }));
    updateCounts();
    renderList();
  } catch (err) {
    console.error('[codes] load failed:', err);
    if (tbody)
      tbody.innerHTML =
        '<tr><td colspan="6" class="text-muted" style="text-align:center;padding:16px">تعذر تحميل الكودات. نفّذ SETUP_NEW_DB.sql</td></tr>';
    const mob = $('codes-mobile');
    if (mob)
      mob.innerHTML =
        '<p class="text-muted" style="text-align:center;padding:16px">تعذر تحميل الكودات.</p>';
    showToast('تعذر تحميل الكودات.', 'error');
  }
}

function bindUi() {
  const addForm = $('add-form');
  if (addForm) {
    addForm.addEventListener('submit', async (e) => {
      e.preventDefault();
      const editId = String($('edit-id')?.value || '').trim();
      const code = normalizeCode($('code').value);
      const fullName = String($('full_name').value || '').trim();
      let role = String($('role').value || 'student').toLowerCase();
      if (role === 'super_admin') role = 'owner';
      const genderRaw = String($('gender')?.value || '');
      const gender = genderRaw === 'male' || genderRaw === 'female' ? genderRaw : null;
      if (!code || !fullName) {
        showToast('اكتب الكود والاسم.', 'error');
        return;
      }
      // غير المسؤول مينفعش يعيّن مسؤول
      if (isOwnerRole(role) && !canAssignOwner()) {
        showToast('تعيين «مسؤول» متاح للمسؤول فقط (أو عند عدم وجود مسؤول بعد).', 'error');
        return;
      }
      if (editId) {
        const existing = state.rows.find((r) => String(r.id) === editId);
        if (existing && isOwnerRole(existing.role) && !state.me.isOwner) {
          showToast('لا يمكن تعديل حساب المسؤول.', 'error');
          return;
        }
      }
      const btn = $('add-btn');
      if (btn) btn.disabled = true;
      try {
        const payload = {
          code,
          full_name: fullName,
          role,
          gender,
          updated_at: new Date().toISOString()
        };
        const maxRaw = Number($('max_devices')?.value);
        if (Number.isFinite(maxRaw) && maxRaw >= 1) {
          payload.max_devices = Math.min(Math.floor(maxRaw), 2000000);
        }
        let error;
        if (editId) {
          ({ error } = await supabase.from('student_codes').update(payload).eq('id', editId));
        } else {
          ({ error } = await supabase.from('student_codes').insert(payload));
        }
        if (error) {
          const msg = String(error.message || '');
          if (/duplicate|unique|already/i.test(msg)) showToast('الكود موجود بالفعل.', 'error');
          else if (/row-level security|rls/i.test(msg))
            showToast('تعذر الحفظ: صلاحيات RLS. نفّذ fix_student_codes_rls.sql', 'error');
          else showToast('تعذر الحفظ: ' + msg, 'error');
          return;
        }
        // مزامنة role في profiles لو الحساب مربوط
        try {
          const target = editId
            ? state.rows.find((r) => String(r.id) === editId)
            : null;
          const linked =
            (target && target.linked_user_id) ||
            (editId
              ? null
              : (
                  await supabase
                    .from('student_codes')
                    .select('linked_user_id')
                    .eq('code_norm', code)
                    .maybeSingle()
                ).data?.linked_user_id);
          // بعد الإضافة/التعديل: لو في linked_user_id نحدّث profiles
          let linkedId = target?.linked_user_id || null;
          if (editId) {
            const { data: refreshed } = await supabase
              .from('student_codes')
              .select('linked_user_id')
              .eq('id', editId)
              .maybeSingle();
            linkedId = refreshed?.linked_user_id || linkedId;
          }
          if (linkedId) {
            const profileRole =
              role === 'owner' ? 'super_admin' : role === 'admin' ? 'admin' : role === 'moderator' ? 'moderator' : 'student';
            await supabase
              .from('profiles')
              .update({ role: profileRole, full_name: fullName, gender: gender || undefined })
              .eq('id', linkedId);
          }
        } catch (syncErr) {
          console.warn('[codes] profile sync', syncErr);
        }
        resetAddForm();
        showToast(editId ? 'تم تحديث بيانات الطالب.' : 'تم حفظ الكود.', 'success');
        await loadCodes();
      } catch (err) {
        showToast('تعذر الحفظ: ' + String(err?.message || err), 'error');
      } finally {
        if (btn) btn.disabled = false;
      }
    });
  }

  $('cancel-edit-btn')?.addEventListener('click', () => resetAddForm());


  async function onCodesActionClick(e) {
    const btn = e.target.closest('button');
    if (!btn) {
      closeGenderMenus();
      return;
    }

    // زر تغيير الجنس (فتح/قفل القائمة)
    const gBtn = e.target.closest('.gender-btn');
    if (gBtn) {
      const wrap = gBtn.closest('.gender-menu-wrap');
      const menu = wrap?.querySelector('.gender-menu');
      if (menu) {
        const willOpen = menu.classList.contains('hidden');
        closeGenderMenus();
        if (willOpen) menu.classList.remove('hidden');
      }
      return;
    }
    // زرار اختيار الجنس داخل القائمة
    const gOption = e.target.closest('.gender-option');
    if (gOption) {
      const wrap = gOption.closest('.gender-menu-wrap');
      const id = wrap?.dataset?.id;
      const value = gOption.dataset.value;
      closeGenderMenus();
      if (id) {
        const ok = await setCodeGender(id, value === 'male' || value === 'female' ? value : null);
        if (ok) renderList();
      }
      return;
    }
    closeGenderMenus();

    const host = btn.closest('tr, article.code-card');
    const id = host?.dataset?.id;
    if (!id) return;

    if (btn.classList.contains('edit-btn')) {
      const row = state.rows.find((r) => r.id === id);
      if (!row) return;
      if (isOwnerRole(row.role) && !state.me.isOwner) {
        showToast('حساب المسؤول محمي — التعديل للمسؤول فقط.', 'error');
        return;
      }
      fillEditForm(row);
      return;
    }

    if (btn.classList.contains('toggle-btn')) {
      const row = state.rows.find((r) => r.id === id);
      const next = !(row && row.is_active === false);
      btn.disabled = true;
      const { error } = await supabase
        .from('student_codes')
        .update({ is_active: next, updated_at: new Date().toISOString() })
        .eq('id', id);
      btn.disabled = false;
      if (error) {
        showToast('تعذر التحديث: ' + error.message, 'error');
        return;
      }
      showToast(next ? 'تم تفعيل الكود.' : 'تم إيقاف الكود.', 'success');
      await loadCodes();
      return;
    }

    if (btn.classList.contains('reset-device-btn')) {
      const row = state.rows.find((r) => r.id === id);
      if (!confirm('مسح ربط الأجهزة بتاع «' + (row?.full_name || row?.code || '') + '»؟')) return;
      btn.disabled = true;
      const { error } = await supabase
        .from('student_codes')
        .update({ device_ids: [], device_id: null, updated_at: new Date().toISOString() })
        .eq('id', id);
      btn.disabled = false;
      if (error) {
        showToast('تعذر مسح ربط الجهاز: ' + error.message, 'error');
        return;
      }
      showToast('تم مسح ربط الجهاز.', 'success');
      await loadCodes();
      return;
    }

    if (btn.classList.contains('unlink-btn')) {
      const row = state.rows.find((r) => r.id === id);
      if (!confirm('فك ربط «' + (row?.full_name || row?.code || '') + '»؟')) return;
      btn.disabled = true;
      const { error } = await supabase
        .from('student_codes')
        .update({ linked_user_id: null, device_ids: [], device_id: null, updated_at: new Date().toISOString() })
        .eq('id', id);
      btn.disabled = false;
      if (error) {
        showToast('تعذر فك الربط: ' + error.message, 'error');
        return;
      }
      showToast('تم فك الربط.', 'success');
      await loadCodes();
      return;
    }

    if (btn.classList.contains('delete-btn')) {
      const row = state.rows.find((r) => r.id === id);
      if (isOwnerRole(row?.role) && !state.me.isOwner) {
        showToast('لا يمكن حذف حساب المسؤول.', 'error');
        return;
      }
      if (isOwnerRole(row?.role) && state.me.isOwner) {
        if (!confirm('هذا حساب مسؤول. متأكد من الحذف؟')) return;
      } else if (!confirm('حذف كود «' + (row?.full_name || '') + '»؟')) return;
      btn.disabled = true;
      const { error } = await supabase.from('student_codes').delete().eq('id', id);
      btn.disabled = false;
      if (error) {
        showToast('تعذر الحذف: ' + error.message, 'error');
        return;
      }
      showToast('تم حذف الكود.', 'success');
      await loadCodes();
    }
  }

  $('codes-list')?.addEventListener('click', onCodesActionClick);
  $('codes-mobile')?.addEventListener('click', onCodesActionClick);
  $('search')?.addEventListener('input', renderList);

  $('filter-linked-btn')?.addEventListener('click', () => {
    state.linkedOnly = !state.linkedOnly;
    const b = $('filter-linked-btn');
    b.setAttribute('aria-pressed', String(state.linkedOnly));
    b.textContent = state.linkedOnly ? 'عرض الكل' : 'عرض المسجلين فقط';
    renderList();
  });

  $('export-btn')?.addEventListener('click', () => {
    const rows = filteredRows();
    const lines = ['code,full_name,role,gender,is_active,linked'];
    for (const r of rows) {
      lines.push(
        [r.code, r.full_name, r.role, r.gender || '', r.is_active !== false ? '1' : '0', r.linked_user_id ? '1' : '0']
          .map((v) => '"' + String(v || '').replace(/"/g, '""') + '"')
          .join(',')
      );
    }
    const blob = new Blob([lines.join('\n')], { type: 'text/csv;charset=utf-8' });
    const a = document.createElement('a');
    a.href = URL.createObjectURL(blob);
    a.download = 'student-codes.csv';
    a.click();
    URL.revokeObjectURL(a.href);
  });

  function guessCol(headers, patterns) {
    const lower = headers.map((h) => String(h || '').toLowerCase());
    for (let i = 0; i < lower.length; i++) {
      if (patterns.some((p) => lower[i].includes(p))) return i;
    }
    return 0;
  }

  function findColByPattern(headers, patterns) {
    const lower = headers.map((h) => String(h || '').toLowerCase());
    for (let i = 0; i < lower.length; i++) {
      if (patterns.some((p) => lower[i].includes(p))) return i;
    }
    return -1;
  }

  let sheetMatrix = [];

  function applyImportPreview() {
    const ci = Number($('code-col').value) || 0;
    const ni = Number($('name-col').value) || 0;
    const gi = $('gender-col') ? Number($('gender-col').value) : -1;
    const rows = [];
    for (let i = 1; i < sheetMatrix.length; i++) {
      const row = sheetMatrix[i] || [];
      const code = normalizeCode(row[ci]);
      const name = String(row[ni] || '').trim();
      if (!code && !name) continue;
      const gender = gi >= 0 ? normGender(row[gi]) : null;
      rows.push({ code, full_name: name, gender });
    }
    state.parsedRows = rows;
    if ($('import-total')) $('import-total').textContent = String(rows.length);
    if ($('import-preview')) {
      $('import-preview').innerHTML = rows
        .slice(0, 8)
        .map(
          (r, i) =>
            '<tr><td>' +
            (i + 1) +
            '</td><td><span class="code-pill">' +
            escapeHtml(r.code) +
            '</span></td><td>' +
            escapeHtml(r.full_name) +
            '</td><td>' +
            genderPill(r.gender) +
            '</td></tr>'
        )
        .join('');
    }
    const wrap = $('import-preview-wrap');
    if (wrap) wrap.style.display = 'block';
  }

  $('xlsx-file')?.addEventListener('change', async (e) => {
    const file = e.target.files?.[0];
    if (!file) return;
    try {
      const buf = await file.arrayBuffer();
      const wb = window.XLSX.read(buf, { type: 'array' });
      const sheet = wb.Sheets[wb.SheetNames[0]];
      sheetMatrix = window.XLSX.utils.sheet_to_json(sheet, { header: 1, defval: '' });
      if (!sheetMatrix.length) {
        showToast('الملف فاضي.', 'error');
        return;
      }
      const headers = sheetMatrix[0].map((h) => String(h || ''));
      const codeSel = $('code-col');
      const nameSel = $('name-col');
      const genderSel = $('gender-col');
      codeSel.innerHTML = '';
      nameSel.innerHTML = '';
      genderSel.innerHTML = '';
      headers.forEach((h, i) => {
        const o1 = document.createElement('option');
        o1.value = String(i);
        o1.textContent = h || 'عمود ' + (i + 1);
        codeSel.appendChild(o1);
        nameSel.appendChild(o1.cloneNode(true));
        genderSel.appendChild(o1.cloneNode(true));
      });
      const empty = document.createElement('option');
      empty.value = '-1';
      empty.textContent = '— اتركها تلقائي (من الاسم) —';
      genderSel.insertBefore(empty, genderSel.firstChild);
      codeSel.value = String(guessCol(headers, ['code', 'كود', 'id', 'رقم']));
      nameSel.value = String(guessCol(headers, ['name', 'اسم', 'full']));
      genderSel.value = '-1';
      const foundGenderCol = findColByPattern(headers, ['gender', 'جنس', 'النوع', 'sex']);
      if (foundGenderCol !== -1 && String(foundGenderCol) !== codeSel.value && String(foundGenderCol) !== nameSel.value) {
        genderSel.value = String(foundGenderCol);
      }
      $('import-pickers').style.display = 'block';
      applyImportPreview();
    } catch (err) {
      showToast('تعذر قراءة الملف: ' + String(err?.message || err), 'error');
    }
  });

  $('apply-cols-btn')?.addEventListener('click', applyImportPreview);

  $('import-btn')?.addEventListener('click', async () => {
    const rows = state.parsedRows || [];
    if (!rows.length) {
      showToast('مفيش صفوف للاستيراد.', 'error');
      return;
    }
    if (!confirm('استيراد ' + rows.length + ' صف؟')) return;
    const btn = $('import-btn');
    const summary = $('import-summary');
    btn.disabled = true;
    btn.textContent = '...';
    const existing = new Set(state.rows.map((r) => normKey(r.code)));
    let inserted = 0,
      skippedExisting = 0,
      skippedDup = 0,
      skippedInvalid = 0,
      failed = 0;
    const seen = new Set();
    const toInsert = [];
    for (const r of rows) {
      if (!r.code || !r.full_name) {
        skippedInvalid++;
        continue;
      }
      const k = normKey(r.code);
      if (seen.has(k)) {
        skippedDup++;
        continue;
      }
      seen.add(k);
      if (existing.has(k)) {
        skippedExisting++;
        continue;
      }
      toInsert.push({ code: r.code, full_name: r.full_name, role: 'student', ...(r.gender ? { gender: r.gender } : {}) });
    }
    try {
      for (let i = 0; i < toInsert.length; i += 100) {
        const chunk = toInsert.slice(i, i + 100);
        const { error } = await supabase.from('student_codes').insert(chunk);
        if (error) {
          failed += chunk.length;
          console.error(error);
        } else inserted += chunk.length;
      }
      await loadCodes();
      summary.textContent =
        'تم استيراد ' +
        inserted +
        (skippedExisting ? ' · اتخطى ' + skippedExisting + ' موجود' : '') +
        (skippedDup ? ' · ' + skippedDup + ' مكرر' : '') +
        (skippedInvalid ? ' · ' + skippedInvalid + ' فاضي' : '') +
        (failed ? ' · فشل ' + failed : '');
      summary.className = 'import-summary' + (failed ? ' error' : '');
      summary.style.display = 'block';
      showToast('انتهى الاستيراد: ' + inserted, failed ? 'error' : 'success');
    } catch (err) {
      summary.textContent = 'فشل الاستيراد: ' + String(err?.message || err);
      summary.className = 'import-summary error';
      summary.style.display = 'block';
    } finally {
      btn.disabled = false;
      btn.textContent = 'استيراد الكل';
    }
  });
}

(async function init() {
  const ok = await protectAdminPage();
  if (!ok) return;
  document.documentElement.classList.remove('admin-auth-pending');
  try {
    const profile = ok.profile || null;
    const userId = ok.user?.id || ok.session?.user?.id || null;
    const role = String(profile?.role || '').toLowerCase();
    state.me = {
      userId,
      role,
      isOwner: role === 'owner' || role === 'super_admin'
    };
  } catch {
    state.me = { userId: null, role: 'admin', isOwner: false };
  }
  initIcons();
  bindUi();
  resetAddForm();
  await loadCodes();
  // لو كود المسؤول مربوط بنفس الحساب — اعتبره مسؤول حتى لو profiles لسه admin
  try {
    if (!state.me.isOwner && state.me.userId) {
      const mine = state.rows.find(
        (r) => r.linked_user_id && String(r.linked_user_id) === String(state.me.userId)
      );
      if (mine && isOwnerRole(mine.role)) {
        state.me.isOwner = true;
        state.me.role = 'owner';
        syncRoleOptions();
        renderList();
      }
    }
  } catch {
    /* ignore */
  }
})();
