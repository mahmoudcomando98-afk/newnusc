/**
 * قبل تحميل صفحة المادة: لو مخفية أو مش موجودة → الرئيسية
 */
import { supabase } from './supabase.js';

const params = new URLSearchParams(window.location.search);
const subjectId = params.get('id');

if (!subjectId) {
  window.location.replace('/home.html');
} else {
  try {
    let { data, error } = await supabase
      .from('subjects')
      .select('id, is_published, is_active')
      .eq('id', subjectId)
      .maybeSingle();
    if (error) {
      ({ data, error } = await supabase.from('subjects').select('*').eq('id', subjectId).maybeSingle());
    }
    const hidden =
      error ||
      !data ||
      data.is_published === false ||
      data.is_published === 'false' ||
      data.is_published === 0 ||
      data.is_active === false ||
      data.is_active === 'false' ||
      data.is_active === 0;
    if (hidden) {
      window.location.replace('/home.html');
    }
  } catch {
    window.location.replace('/home.html');
  }
}
