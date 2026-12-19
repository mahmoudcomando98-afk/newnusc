// Deploy:
//   supabase functions deploy code-login --no-verify-jwt
//
// نظام الدخول بالكود الجامعي فقط (لا بريد/كلمة مرور).
// - login: يتحقق من الكود → ينشئ/يربط مستخدم Supabase → يرجع hashed token + email.
// - lookup: بحث بالاسم — لا يُرجع الكود كاملًا (مقنّع) + حد معدّل صارم.
// SECURITY: rate limit بالـ IP، إخفاء الأكواد، CORS محدود، بدون تسريب أخطاء داخلية.

import { createClient } from 'https://esm.sh/@supabase/supabase-js@2';

const ALLOWED_ORIGINS = [
  'https://comando-files.vercel.app',
  'https://www.comando-files.vercel.app',
  'http://localhost:5173',
  'http://127.0.0.1:5173',
  'http://localhost:4173',
  'http://127.0.0.1:4173'
];

function isAllowedOrigin(origin: string): boolean {
  if (!origin) return true;
  if (ALLOWED_ORIGINS.includes(origin)) return true;
  try {
    const host = new URL(origin).hostname;
    if (host.endsWith('.vercel.app')) return true;
    if (host === 'localhost' || host === '127.0.0.1') return true;
  } catch { /* ignore */ }
  return false;
}

const SYNTHETIC_DOMAIN = 'codes.comando.local';
const MAX_NAME_RESULTS = 5;
const MAX_NAME_LEN = 80;
const MIN_QUERY_LEN = 3;
const LOGIN_MAX_PER_MINUTE = 12;
const LOOKUP_MAX_PER_MINUTE = 8;
const LOGIN_FAIL_MAX_PER_MINUTE = 8;

function corsHeaders(req: Request): Record<string, string> {
  const origin = req.headers.get('Origin') || '';
  // اسمح بأي origin صالح — منع CORS من منع دخول بعض الطلاب (PWA / دومين فرعي)
  let value = '*';
  if (origin) {
    try {
      const u = new URL(origin);
      if (u.protocol === 'http:' || u.protocol === 'https:') value = origin;
    } catch {
      value = '*';
    }
  }
  return {
    'Access-Control-Allow-Origin': value,
    'Access-Control-Allow-Headers':
      'authorization, x-client-info, apikey, content-type, x-supabase-api-version',
    'Access-Control-Allow-Methods': 'POST, OPTIONS',
    Vary: 'Origin'
  };
}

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

function jsonResponse(body: unknown, status: number, req: Request) {
  return new Response(JSON.stringify(body), {
    status,
    headers: { ...corsHeaders(req), 'Content-Type': 'application/json' }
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

/** قنّع الكود: يظهر أول حرفين وآخر حرفين فقط */
function maskCode(code: string): string {
  const c = String(code || '').trim();
  if (c.length <= 4) return '****';
  return c.slice(0, 2) + '*'.repeat(Math.min(c.length - 4, 8)) + c.slice(-2);
}

function clientIp(req: Request): string {
  const xf = req.headers.get('x-forwarded-for') || req.headers.get('cf-connecting-ip') || '';
  const first = xf.split(',')[0]?.trim();
  if (first) return first.slice(0, 64);
  return 'unknown';
}

async function hashActor(seed: string): Promise<string> {
  const data = new TextEncoder().encode('nusc-rl:' + seed);
  const dig = await crypto.subtle.digest('SHA-256', data);
  return Array.from(new Uint8Array(dig))
    .map((b) => b.toString(16).padStart(2, '0'))
    .join('')
    .slice(0, 32);
}

/**
 * حد معدّل عبر service role (شغال بدون auth.uid).
 * يرجع true لو مسموح، false لو تجاوز.
 */
async function enforceRateLimit(
  admin: ReturnType<typeof createClient>,
  bucket: string,
  actorKey: string,
  maxPerMinute: number
): Promise<boolean> {
  try {
    const { data, error } = await admin.rpc('check_rate_limit_anon', {
      p_bucket: bucket,
      p_actor: actorKey,
      p_max_per_minute: maxPerMinute
    });
    if (!error && typeof data === 'boolean') return data;
  } catch {
    /* fallback below */
  }

  // fallback محلي في الذاكرة (لكل instance) لو الدالة مش موجودة بعد
  const g = globalThis as unknown as { __nuscRl?: Map<string, { t: number; n: number }> };
  if (!g.__nuscRl) g.__nuscRl = new Map();
  const windowStart = Math.floor(Date.now() / 60000);
  const key = bucket + '|' + actorKey + '|' + windowStart;
  const cur = g.__nuscRl.get(key) || { t: windowStart, n: 0 };
  cur.n += 1;
  g.__nuscRl.set(key, cur);
  // تنظيف خفيف
  if (g.__nuscRl.size > 5000) {
    for (const [k, v] of g.__nuscRl) {
      if (v.t < windowStart - 2) g.__nuscRl.delete(k);
    }
  }
  return cur.n <= maxPerMinute;
}

Deno.serve(async (req) => {
  if (req.method === 'OPTIONS') {
    return new Response('ok', { headers: corsHeaders(req) });
  }
  if (req.method !== 'POST') {
    return jsonResponse({ error: 'Method not allowed' }, 405, req);
  }

  try {
    const supabaseUrl = Deno.env.get('SUPABASE_URL') || '';
    const serviceKey = Deno.env.get('SUPABASE_SERVICE_ROLE_KEY') || '';
    if (!supabaseUrl || !serviceKey) {
      return jsonResponse({ ok: false, error: 'الخدمة غير جاهزة حاليًا. تواصل مع الإدارة.' }, 200, req);
    }

    const admin = createClient(supabaseUrl, serviceKey, {
      auth: { autoRefreshToken: false, persistSession: false }
    });

    let body: Record<string, unknown> = {};
    try {
      body = await req.json();
    } catch {
      return jsonResponse({ error: 'طلب غير صالح' }, 400, req);
    }

    const ip = clientIp(req);
    const actor = await hashActor(ip);
    const action = String(body?.action || 'login');

    if (action === 'lookup') {
      const allowed = await enforceRateLimit(admin, 'code-lookup', actor, LOOKUP_MAX_PER_MINUTE);
      if (!allowed) {
        return jsonResponse(
          { ok: false, error: 'محاولات كتير خلال دقيقة. استنى شوية وحاول تاني.' },
          429,
          req
        );
      }

      const raw = String(body?.query || body?.name || '').trim();
      if (raw.length < MIN_QUERY_LEN) {
        return jsonResponse({ ok: false, error: 'اكتب 3 أحرف على الأقل من اسمك' }, 200, req);
      }
      if (raw.length > MAX_NAME_LEN) {
        return jsonResponse({ ok: false, error: 'الاسم طويل جدًا' }, 200, req);
      }
      // منع wildcards الخبيثة
      if (/[%_]/.test(raw)) {
        return jsonResponse({ ok: false, error: 'الاسم غير صالح' }, 200, req);
      }

      const { data: rows, error } = await admin
        .from('student_codes')
        .select('full_name, code, is_active')
        .eq('is_active', true)
        .ilike('full_name', `%${raw.replace(/,/g, '')}%`)
        .limit(40);

      if (error) {
        return jsonResponse({ ok: false, error: 'تعذر البحث الآن. حاول مرة أخرى.' }, 200, req);
      }

      const q = normArabic(raw);
      const matches = (rows || [])
        .filter((r: { full_name: string }) => normArabic(r.full_name).includes(q))
        .slice(0, MAX_NAME_RESULTS)
        .map((r: { full_name: string; code: string }) => ({
          full_name: r.full_name,
          // لا نرجّع الكود الكامل أبدًا — يمنع حصاد أكواد الطلاب
          code_hint: maskCode(r.code)
        }));

      return jsonResponse({ ok: true, results: matches }, 200, req);
    }

    // login
    const loginAllowed = await enforceRateLimit(admin, 'code-login', actor, LOGIN_MAX_PER_MINUTE);
    if (!loginAllowed) {
      return jsonResponse(
        { ok: false, error: 'محاولات كتير. استنى دقيقة وحاول تاني.' },
        429,
        req
      );
    }

    const code = normCode(String(body?.code || ''));
    if (!code) {
      return jsonResponse({ ok: false, error: 'اكتب الكود الجامعي أولًا' }, 200, req);
    }
    if (code.length > 40 || code.length < 3) {
      return jsonResponse({ ok: false, error: 'الكود غير صحيح' }, 200, req);
    }

    let row: any = null;
    let codeErr: any = null;
    {
      const r1 = await admin
        .from('student_codes')
        .select('id, full_name, role, linked_user_id, is_active, device_id, device_ids, gender, max_devices')
        .eq('code_norm', code)
        .maybeSingle();
      row = r1.data;
      codeErr = r1.error;
    }
    // fallback: بعض القواعد ما فيهاش code_norm أو فيه اختلاف تطبيع
    if (!row && (!codeErr || /code_norm|column/i.test(String(codeErr?.message || '')))) {
      const r2 = await admin
        .from('student_codes')
        .select('id, full_name, role, linked_user_id, is_active, device_id, device_ids, gender, max_devices, code')
        .ilike('code', code)
        .limit(5);
      if (!r2.error && r2.data?.length) {
        row =
          r2.data.find(
            (x: { code?: string }) =>
              String(x.code || '')
                .trim()
                .replace(/\s+/g, ' ')
                .toUpperCase() === code
          ) || r2.data[0];
        codeErr = null;
      } else if (r2.error && !codeErr) {
        codeErr = r2.error;
      }
    }

    if (codeErr && !row) {
      return jsonResponse({ ok: false, error: 'تعذر التحقق من الكود الآن. حاول مرة أخرى.' }, 200, req);
    }
    if (!row) {
      await enforceRateLimit(admin, 'code-login-fail', actor, LOGIN_FAIL_MAX_PER_MINUTE);
      return jsonResponse({ ok: false, error: 'الكود غير صحيح. تأكد من الكود وحاول مرة أخرى.' }, 200, req);
    }
    if (row.is_active === false) {
      return jsonResponse({ ok: false, error: 'هذا الكود موقّف. تواصل مع الإدارة.' }, 200, req);
    }

    const fullName = String(row.full_name || '').trim() || 'طالب';
    const role = String(row.role || 'student').toLowerCase();
    let safeRole = 'student';
    if (role === 'owner' || role === 'super_admin') safeRole = 'super_admin';
    else if (role === 'admin') safeRole = 'admin';
    else if (role === 'moderator') safeRole = 'moderator';
    else safeRole = 'student';
    const codeGender = row.gender ? String(row.gender) : null;
    const email = syntheticEmail(code);

    const deviceId = String(body?.device_id || '').trim().slice(0, 120);
    let bound: string[] = [];
    try {
      if (Array.isArray(row.device_ids)) bound = row.device_ids.map(String).filter(Boolean);
      else if (row.device_id) bound = [String(row.device_id)];
    } catch {
      bound = row.device_id ? [String(row.device_id)] : [];
    }

    const rawMax = Number((row as { max_devices?: number | null }).max_devices);
    const maxDevices = Number.isFinite(rawMax) && rawMax > 0 ? Math.min(Math.floor(rawMax), 2000000) : 2;
    const alreadyBound = !!(deviceId && bound.includes(deviceId));
    if (deviceId && !alreadyBound && bound.length >= maxDevices) {
      return jsonResponse(
        {
          ok: false,
          error:
            maxDevices <= 1
              ? 'هذا الحساب مربوط بجهاز آخر. اطلب إعادة ضبط الأجهزة من الإدارة.'
              : 'وصلت للحد الأقصى للأجهزة (' + maxDevices + '). اطلب إعادة ضبط الأجهزة من الإدارة.'
        },
        200,
        req
      );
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
          return jsonResponse(
            { ok: false, error: 'تعذر إنشاء الحساب. حاول مرة أخرى أو تواصل مع الإدارة.' },
            200,
            req
          );
        }
        const { data: link, error: linkErr } = await admin.auth.admin.generateLink({
          type: 'magiclink',
          email
        });
        if (linkErr || !link?.user?.id) {
          return jsonResponse({ ok: false, error: 'تعذر ربط الحساب. تواصل مع الإدارة.' }, 200, req);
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

    // لو الحساب متسجل وموقوف من profiles
    const { data: existingProfile } = await admin
      .from('profiles')
      .select('id, full_name, role, gender, is_active')
      .eq('id', userId)
      .maybeSingle();

    if (existingProfile && existingProfile.is_active === false) {
      return jsonResponse({ ok: false, error: 'هذا الحساب موقّف. تواصل مع الإدارة.' }, 200, req);
    }

    if (!existingProfile) {
      await admin.from('profiles').insert({
        id: userId,
        full_name: fullName,
        email,
        role: safeRole,
        is_active: true,
        ...(codeGender ? { gender: codeGender } : {})
      });
    } else {
      const patch: Record<string, unknown> = {};
      if (existingProfile.full_name !== fullName) patch.full_name = fullName;
      if (existingProfile.role !== safeRole) patch.role = safeRole;
      if (codeGender && existingProfile.gender !== codeGender) patch.gender = codeGender;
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
      return jsonResponse({ ok: false, error: 'تعذر إنشاء جلسة الدخول. حاول مرة أخرى.' }, 200, req);
    }

    return jsonResponse(
      {
        ok: true,
        token_hash: hashedToken,
        email,
        type: 'magiclink',
        full_name: fullName,
        role: safeRole
      },
      200,
      req
    );
  } catch (_err) {
    return jsonResponse({ ok: false, error: 'حدث خطأ غير متوقع. حاول مرة أخرى.' }, 200, req);
  }
});
