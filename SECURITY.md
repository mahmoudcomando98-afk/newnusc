# أمان منصة COMANDO / NUSC

## ما تم تنفيذه في الكود
1. **CSP + headers أمنية** في `vercel.json` (HSTS, X-Frame-Options, nosniff, Referrer-Policy, Permissions-Policy).
2. **لا يوجد `service_role` في الفرونت** — المفتاح الظاهر publishable/anon فقط مع RLS.
3. **دوال `is_admin` / `is_admin_or_moderator` / `is_active_user`** من نوع SECURITY DEFINER.
4. **منع ترقية الصلاحيات** من الواجهة (trigger على `profiles.role` و `is_active`).
5. **حظر الحساب** عبر `profiles.is_active` + توجيه لـ `/banned.html`.
6. **سجل تدقيق** `audit_logs` + حد معدّل `check_rate_limit` / `check_rate_limit_anon`.
7. **Edge Function `send-push`**: يتطلب JWT أدمن نشط.
8. **Storage**: باكت `materials` غير عام.
9. **`code-login`**:
   - حد معدّل حسب IP للدخول والبحث.
   - بحث الاسم **لا يُرجع الكود كاملًا** (`code_hint` مقنّع فقط).
   - CORS مقيّد لنطاقات المنصة.
   - لا تسريب لتفاصيل أخطاء داخلية.
10. **CORS مقيّد** في `code-login` / `send-push` / `ai-chat` / `chat`.

## خطوة يدوية إلزامية (مرة واحدة بعد كل تحديث أمني)
في Supabase → **SQL Editor** نفّذ:

```text
supabase/security_hardening_complete.sql
supabase/security_patch_2026_12.sql
```

ثم انشر الدوال:

```bash
npx supabase functions deploy code-login --no-verify-jwt
npx supabase functions deploy send-push --no-verify-jwt
npx supabase functions deploy ai-chat
npx supabase functions deploy chat
```

ملاحظة: `--no-verify-jwt` على `code-login` و`send-push` لأن التحقق يتم داخل الكود (كود جامعي / صلاحية أدمن).

## إعدادات يُفضّل ضبطها من لوحة Supabase
- Authentication → Rate Limits: شدّ الحدود الافتراضية.
- لو ظهر مفتاح في Git قديمًا: **Rotate** الـ anon key وحدّث متغيرات Vercel.
- راجع سياسات Storage بعد أي تغيير على الباكِتات.

## ما لا يحمي المنصة وحدها
- منع F12 / DevTools من المتصفح (التخطي سهل؛ الحماية الحقيقية في RLS والـ backend).
- حماية صفحات `/admin/*` من الواجهة فقط — **الصلاحيات الفعلية من RLS + Edge Functions**.

## تقييم مخاطر معروف ومُعالَج
| خطر | الحالة |
|-----|--------|
| تسريب أكواد الطلاب عبر بحث الاسم | مُعالَج (`code_hint` مقنّع) |
| تخمين أكواد بدون حد معدّل | مُعالَج (IP rate limit) |
| CORS مفتوح `*` | مُقيّد للنطاقات المعروفة |
| ترقية `role` من العميل | trigger يمنع غير الأدمن |
| service_role في الفرونت | غير موجود |

## نظام الدخول بالكود الجامعي
- الدخول بالكود فقط؛ جلسة حقيقية عبر `verifyOtp` + magic link hash.
- `student_codes` تحت RLS: أدمن/مشرف يديرون؛ الطالب يرى سطره فقط.
