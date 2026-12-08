/**
 * تسجيل مشاكل المنصة بهدوء (فشل دخول، أخطاء تحميل، إلخ)
 */
import { supabase } from './supabase.js';

let lastKey = '';
let lastAt = 0;

export async function reportPlatformIssue({
  type = 'general',
  title,
  details = '',
  pagePath = '',
  user = null
} = {}) {
  const t = String(title || '').trim().slice(0, 200);
  if (!t) return;
  const key = type + '|' + t + '|' + String(pagePath || '');
  const now = Date.now();
  if (key === lastKey && now - lastAt < 15000) return;
  lastKey = key;
  lastAt = now;

  try {
    const row = {
      issue_type: String(type || 'general').slice(0, 40),
      title: t,
      details: String(details || '').slice(0, 2000) || null,
      page_path: String(pagePath || (typeof location !== 'undefined' ? location.pathname : '')).slice(0, 300) || null,
      user_agent: typeof navigator !== 'undefined' ? String(navigator.userAgent || '').slice(0, 400) : null,
      user_id: user?.id || null,
      user_email: user?.email || null,
      user_name: user?.full_name || user?.name || null
    };
    await supabase.from('platform_issues').insert(row);
  } catch {
    /* لا نكسر تجربة المستخدم */
  }
}
