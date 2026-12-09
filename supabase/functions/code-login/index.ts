// Deploy:
//   supabase functions deploy code-login --no-verify-jwt
//
// نظام الدخول بالكود الجامعي فقط (لا بريد/كلمة مرور).
// - login: يتحقق من الكود → ينشئ/يربط مستخدم Supabase → يرجع hashed token + email يتحقق منهما العميل محليًا.
// - lookup: بحث بالاسم (للذين نسوا كودهم) — محصور بحد 6 نتائج مع حد معدّل معدل الطلبات.
// SECURITY: لا يُرجع أي بيانات إلا بعد التحقق؛ الحسابات تُنشأ ببريد اصطناعي مشتق من الكود.

import { createClient } from 'https://esm.sh/@supabase/supabase-js@2';

const cors = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Headers': 'authorization, x-client-info, apikey, content-type'
};

const SYNTHETIC_DOMAIN = 'codes.comando.local';
const MAX_NAME_RESULTS = 6;
const MAX_NAME_LEN = 120;
const MIN_QUERY_LEN = 3;
const LOOKUP_WINDOW_KEY = 'code-lookup-global';
const LOOKUP_MAX_PER_MINUTE = 60;

function normCode(input: string): string {
  return String(input || '')
    .trim()
    .replace(/\s+/g, ' ')
    .toUpperCase();
}

function normArabic(input: string): string {
  return String(input || '')
    .replace(/[\u0610-\u061A\u064B-\u065F\u0670\u06D6-\u06DC\u06DF-\u06E8\u06EA-\u06ED]/g, '')
    .replace(/\u0640/g, '')
    .replace(/[أإآا]/g, 'ا')
    .replace(/[ىئ]/g, 'ي')
    .replace(/\s+/g, ' ')
    .trim()
    .toLowerCase();
}

function jsonResponse(body: unknown, status = 200) {
  return new Response(JSON.stringify(body), {
    status,
    headers: { ...cors, 'Content-Type': 'application/json' }
  });
}

function syntheticEmail(codeNorm: string): string {
  return 'sc-' + codeNormToHex(codeNorm).slice(0, 32) + '@' + SYNTHETIC_DOMAIN;
}

function codeNormToHex(s: string): string {
  const bytes = new TextEncoder().encode(s);
  return Array.from(bytes)
    .map((b) => b.toString(16).padStart(2, '0'))
    .join('');
}

Deno.serve(async (req) => {
  if (req.method === 'OPTIONS') {
    return new Response('ok', { headers: cors });
  }

  try {
    const supabaseUrl = Deno.env.get('SUPABASE_URL') || '';
    const serviceKey = Deno.env.get('SUPABASE_SERVICE_ROLE_KEY') || '';
    if (!supabaseUrl || !serviceKey) {
      return jsonResponse({ error: 'Server misconfigured: SUPABASE_URL/SUPABASE_SERVICE_ROLE_KEY missing' }, 500);
    }

    const admin = createClient(supabaseUrl, serviceKey, {
      auth: { autoRefreshToken: false, persistSession: false }
    });

    let body: Record<string, unknown> = {};
    try {
      body = await req.json();
    } catch {
      return jsonResponse({ error: 'طلب غير صالح' }, 400);
    }

    const action = String(body?.action || 'login');

    if (action === 'lookup') {
      const raw = String(body?.query || body?.name || '').trim();
      if (raw.length < MIN_QUERY_LEN) {
        return jsonResponse({ ok: false, error: 'اكتب 3 أحرف على الأقل من اسمك' });
      }
      if (raw.length > MAX_NAME_LEN) {
        return jsonResponse({ ok: false, error: 'الاسم طويل جدًا' });
      }

      try {
        const { data: allowed } = await admin.rpc('check_rate_limit', {
          p_key: LOOKUP_WINDOW_KEY,
          p_max_per_minute: LOOKUP_MAX_PER_MINUTE
        });
        if (allowed === false) {
          return jsonResponse({ ok: false, error: 'محاولات كتير خلال دقيقة. استنى شوية وحاول تاني.' });
        }
      } catch {
        /* الدالة غير موجودة — نتابع بدون حد */
      }

      const { data: rows, error } = await admin
        .from('student_codes')
        .select('full_name, code, is_active')
        .ilike('full_name', `%${raw}%`)
        .limit(50);

      if (error) {
        return jsonResponse({ ok: false, error: 'تعذر البحث الآن. حاول مرة أخرى.' });
      }

      const q = normArabic(raw);
      const matches = (rows || [])
        .filter((r: { full_name: string }) => normArabic(r.full_name).includes(q))
        .slice(0, MAX_NAME_RESULTS)
        .map((r: { full_name: string; code: string }) => ({
          full_name: r.full_name,
          code: String(r.code).trim()
        }));

      return jsonResponse({ ok: true, results: matches });
    }

    // login
    const code = normCode(String(body?.code || ''));
    if (!code) {
      return jsonResponse({ ok: false, error: 'اكتب الكود الجامعي أولًا' });
    }
    if (code.length > 40) {
      return jsonResponse({ ok: false, error: 'الكود غير صحيح' });
    }

    const { data: row, error: codeErr } = await admin
      .from('student_codes')
      .select('id, full_name, role, linked_user_id, is_active, device_id, device_ids, gender, max_devices')
      .eq('code_norm', code)
      .maybeSingle();

    if (codeErr) {
      return jsonResponse({ ok: false, error: 'تعذر التحقق من الكود الآن. حاول مرة أخرى.' });
    }
    if (!row) {
      return jsonResponse({ ok: false, error: 'الكود غير صحيح. تأكد من الكود وحاول مرة أخرى.' });
    }
    if (row.is_active === false) {
      return jsonResponse({ ok: false, error: 'هذا الكود موقّف. تواصل مع الإدارة.' });
    }

    const fullName = String(row.full_name || '').trim() || 'طالب';
    const role = String(row.role || 'student').toLowerCase() === 'admin' ? 'admin' : 'student';
    const codeGender = row.gender ? String(row.gender) : null;
    const email = syntheticEmail(code);
    const deviceId = String(body?.device_id || '').trim().slice(0, 120);

    // أجهزة مربوطة
    let bound: string[] = [];
    try {
      if (Array.isArray(row.device_ids)) bound = row.device_ids.map(String).filter(Boolean);
      else if (row.device_id) bound = [String(row.device_id)];
    } catch {
      bound = row.device_id ? [String(row.device_id)] : [];
    }

    // حد الأجهزة: من عمود max_devices (الأدمن يحدده)، حتى 2 مليون
    let maxDevices = 2;
    const rawMax = Number((row as { max_devices?: number | null }).max_devices);
    if (Number.isFinite(rawMax) && rawMax >= 1) {
      maxDevices = Math.min(2000000, Math.floor(rawMax));
    } else if (role === 'admin') {
      maxDevices = 1;
    }
    const alreadyBound = !!(deviceId && bound.includes(deviceId));
    if (deviceId && !alreadyBound && bound.length >= maxDevices) {
      return jsonResponse({
        ok: false,
        error:
          maxDevices <= 1
            ? 'هذا الحساب مربوط بجهاز آخر. اطلب إعادة ضبط الأجهزة من الإدارة.'
            : ('وصلت للحد الأقصى للأجهزة (' + maxDevices + '). اطلب إعادة ضبط الأجهزة من الإدارة.')
      });
    }

    const newBound = alreadyBound
      ? bound
      : deviceId
        ? [...bound, deviceId].slice(-maxDevices)
        : bound;

    let userId: string | null = row.linked_user_id || null;

    if (!userId) {
      const randomPassword =
        crypto.randomUUID().replace(/-/g, '') + crypto.randomUUID().replace(/-/g, '');
      const { data: created, error: createErr } = await admin.auth.admin.createUser({
        email,
        password: randomPassword,
        email_confirm: true,
        user_metadata: { full_name: fullName, student_code: code }
      });
      if (createErr || !created?.user) {
        const msg = String(createErr?.message || '');
        if (!/already|exists|registered/i.test(msg)) {
          return jsonResponse({ error: 'تعذر إنشاء الحساب. حاول مرة أخرى أو تواصل مع الإدارة.' }, 500);
        }
        const { data: link, error: linkErr } = await admin.auth.admin.generateLink({
          type: 'magiclink',
          email
        });
        if (linkErr || !link?.user?.id) {
          return jsonResponse({ error: 'تعذر ربط الحساب. تواصل مع الإدارة.' }, 500);
        }
        userId = link.user.id;
      } else {
        userId = created.user.id;
      }

      await admin
        .from('student_codes')
        .update({
          linked_user_id: userId,
          device_ids: newBound,
          device_id: deviceId || null,
          updated_at: new Date().toISOString()
        })
        .eq('id', row.id);
    } else if (!alreadyBound && deviceId) {
      await admin
        .from('student_codes')
        .update({ device_ids: newBound, device_id: deviceId, updated_at: new Date().toISOString() })
        .eq('id', row.id);
    }

    const { data: profile } = await admin
      .from('profiles')
      .select('id, full_name, role, gender')
      .eq('id', userId)
      .maybeSingle();

    if (!profile) {
      await admin.from('profiles').insert({
        id: userId,
        full_name: fullName,
        email,
        role,
        is_active: true,
        ...(codeGender ? { gender: codeGender } : {})
      });
    } else {
      const patch: Record<string, unknown> = {};
      if (profile.full_name !== fullName) patch.full_name = fullName;
      if (profile.role !== role) patch.role = role;
      if (codeGender && profile.gender !== codeGender) patch.gender = codeGender;
      if (Object.keys(patch).length) {
        await admin.from('profiles').update(patch).eq('id', userId);
      }
    }

    const { data: link, error: linkErr } = await admin.auth.admin.generateLink({
      type: 'magiclink',
      email
    });
    const hashedToken = link?.properties?.hashed_token || null;
    if (linkErr || !hashedToken) {
      return jsonResponse({ error: 'تعذر إنشاء جلسة الدخول. حاول مرة أخرى.' }, 500);
    }

    // مهم: العميل محتاج email + token_hash مع بعض عشان verifyOtp
    return jsonResponse({
      ok: true,
      token_hash: hashedToken,
      email,
      type: 'magiclink',
      full_name: fullName,
      role
    });
  } catch (err) {
    return jsonResponse({ error: 'خطأ غير متوقع: ' + String((err as Error)?.message || err) }, 500);
  }
});
