import { supabase, SUPABASE_URL, SUPABASE_ANON_KEY } from './supabase.js';
import { tusUpload } from './tus-upload.js';

export const MAX_UPLOAD_BYTES = 200 * 1024 * 1024;

export function formatBytes(n) {
  const v = Number(n) || 0;
  if (v < 1024) return v + ' B';
  if (v < 1024 * 1024) return (v / 1024).toFixed(1) + ' KB';
  return (v / (1024 * 1024)).toFixed(1) + ' MB';
}

export function setUploadProgress(pct, label) {
  const wrap = document.getElementById('upload-progress');
  const fill = document.getElementById('upload-progress-fill');
  const text = document.getElementById('upload-progress-text');
  if (!wrap || !fill || !text) return;
  wrap.classList.remove('hidden');
  wrap.setAttribute('aria-busy', 'true');
  const safe = Math.max(0, Math.min(100, Math.round(Number(pct) || 0)));
  fill.style.transition = 'width 0.12s linear';
  fill.style.width = safe + '%';
  text.textContent = label || safe + '%';
}

export function hideUploadProgress() {
  const wrap = document.getElementById('upload-progress');
  if (wrap) {
    wrap.classList.add('hidden');
    wrap.removeAttribute('aria-busy');
  }
  const fill = document.getElementById('upload-progress-fill');
  if (fill) fill.style.width = '0%';
}

function progressLabel(prefix, pct, loaded, total) {
  const p = Math.round(pct);
  if (p >= 95) {
    return prefix + ' ' + p + '% · جاري إنهاء الرفع على السيرفر...';
  }
  return prefix + ' ' + p + '% · ' + formatBytes(loaded) + ' / ' + formatBytes(total);
}

function xhrPutUpload({ path, file, token, apiKey, bucket, onProgress }) {
  return new Promise((resolve, reject) => {
    const base = String(SUPABASE_URL || '').replace(/\/+$/, '');
    const url =
      base +
      '/storage/v1/object/' +
      encodeURIComponent(bucket) +
      '/' +
      path
        .split('/')
        .map((p) => encodeURIComponent(p))
        .join('/');

    const xhr = new XMLHttpRequest();
    xhr.open('POST', url, true);
    xhr.responseType = 'text';
    if (token) xhr.setRequestHeader('Authorization', 'Bearer ' + token);
    if (apiKey) xhr.setRequestHeader('apikey', apiKey);
    xhr.setRequestHeader('x-upsert', 'true');
    xhr.setRequestHeader('cache-control', '3600');
    xhr.setRequestHeader('Content-Type', file.type || 'application/octet-stream');

    xhr.upload.onprogress = (e) => {
      if (!onProgress) return;
      const total = e.lengthComputable && e.total > 0 ? e.total : file.size;
      const loaded = Math.min(Number(e.loaded) || 0, total);
      if (total > 0) onProgress((loaded / total) * 100, loaded, total);
    };
    xhr.upload.onloadstart = () => {
      if (onProgress) onProgress(1, 0, file.size);
    };

    xhr.onload = () => {
      if (xhr.status >= 200 && xhr.status < 300) {
        if (onProgress) onProgress(100, file.size, file.size);
        resolve(path);
        return;
      }
      let msg = 'تعذر رفع الملف.';
      try {
        const body = JSON.parse(xhr.responseText || '{}');
        msg = body.error || body.message || body.msg || msg;
      } catch {
        if (xhr.responseText) msg = String(xhr.responseText).slice(0, 160);
      }
      if (xhr.status === 413 || /payload|too large|size|maximum|exceeded/i.test(String(msg))) {
        msg = 'الملف أكبر من حد التخزين على السيرفر.';
      } else if (xhr.status === 403 || /policy|rls|permission|denied/i.test(String(msg))) {
        msg = 'مفيش صلاحية رفع. تأكد إن حسابك أدمن.';
      } else if (xhr.status === 401) {
        msg = 'انتهت الجلسة. سجّل دخول تاني.';
      }
      reject(new Error(String(msg)));
    };
    xhr.onerror = () => reject(new Error('انقطع الاتصال أثناء الرفع. تأكد من النت وحاول تاني.'));
    xhr.onabort = () => reject(new Error('اتلغى الرفع.'));
    xhr.ontimeout = () =>
      reject(new Error('انتهت مهلة الرفع. الملف كبير أو النت بطيء — حاول تاني.'));
    xhr.timeout = 30 * 60 * 1000;
    xhr.send(file);
  });
}

/** رفع عبر supabase-js مع مهلة زمنية (ملفات صغيرة فقط) */
async function libraryUploadWithTimeout(path, file, timeoutMs) {
  let timer = null;
  const timeoutPromise = new Promise((_, reject) => {
    timer = setTimeout(() => {
      reject(
        new Error(
          'الرفع علّق على السيرفر ولم يكتمل. جرّب ملف أصغر أو شبكة أفضل، أو ارفع مرة تانية.'
        )
      );
    }, timeoutMs);
  });
  try {
    const uploadPromise = supabase.storage.from('materials').upload(path, file, {
      upsert: true,
      contentType: file.type || 'application/octet-stream',
      cacheControl: '3600'
    });
    const { error } = await Promise.race([uploadPromise, timeoutPromise]);
    if (error) {
      const m = String(error.message || error);
      if (/maximum|payload|too large|413|size/i.test(m)) {
        throw new Error(
          'الملف أكبر من حد التخزين على Supabase. نفّذ ملف SQL: supabase/raise_storage_limit.sql'
        );
      }
      if (/policy|permission|rls|denied/i.test(m)) {
        throw new Error('مفيش صلاحية رفع. تأكد إن حسابك أدمن.');
      }
      throw new Error(m || 'تعذر رفع الملف.');
    }
  } finally {
    if (timer) clearTimeout(timer);
  }
}

/**
 * رفع مع شريط تقدم:
 * - الملفات > 512KB → TUS (تقدم حقيقي حتى 100%)
 * - الملفات الصغيرة → XHR ثم TUS
 * - المكتبة فقط كحل أخير للملفات الصغيرة جدًا ومع timeout
 */
export async function uploadWithProgress(path, file, labelPrefix = 'جاري الرفع') {
  setUploadProgress(0, labelPrefix + ' — تجهيز...');

  const { data: sessionData, error: sessionError } = await supabase.auth.getSession();
  if (sessionError) throw sessionError;
  const session = sessionData?.session;
  if (!session?.access_token) throw new Error('انتهت الجلسة. سجّل دخول تاني.');
  if (!SUPABASE_URL) throw new Error('إعدادات الاتصال ناقصة.');
  if (!file || !file.size) throw new Error('اختَر ملف صالح.');

  if (file.size > MAX_UPLOAD_BYTES) {
    throw new Error(
      'الملف كبير أوي (' +
        formatBytes(file.size) +
        ') — الحد الأقصى في المنصة ' +
        formatBytes(MAX_UPLOAD_BYTES) +
        '.'
    );
  }

  const token = session.access_token;
  const apiKey = SUPABASE_ANON_KEY || '';
  const onProgress = (pct, loaded, total) => {
    setUploadProgress(pct, progressLabel(labelPrefix, pct, loaded, total || file.size));
  };

  const errors = [];

  // 1) TUS أولًا لأي ملف أكبر من 512KB — تقدم حقيقي لحد 100%
  if (file.size > 512 * 1024) {
    try {
      setUploadProgress(1, labelPrefix + ' 1% · رفع مجزّأ...');
      await tusUpload({
        path,
        file,
        token,
        apiKey,
        bucket: 'materials',
        onProgress: (pct, loaded, total) => onProgress(pct, loaded, total)
      });
      setUploadProgress(100, 'اكتمل الرفع 100%');
      return path;
    } catch (err) {
      errors.push('TUS: ' + String(err?.message || err));
      console.warn('[upload] tus failed', err);
      setUploadProgress(3, labelPrefix + ' — إعادة المحاولة...');
    }
  }

  // 2) XHR (مناسب للصغير والمتوسط)
  try {
    setUploadProgress(1, labelPrefix + ' 1% · بدء الرفع...');
    await xhrPutUpload({
      path,
      file,
      token,
      apiKey,
      bucket: 'materials',
      onProgress
    });
    setUploadProgress(100, 'اكتمل الرفع 100%');
    return path;
  } catch (err) {
    errors.push('XHR: ' + String(err?.message || err));
    console.warn('[upload] xhr failed', err);
    // صلاحيات/جلسة — متكملش
    if (/صلاحية|جلسة|401|403|policy|denied/i.test(String(err?.message || err))) {
      throw err;
    }
  }

  // 3) TUS مرة تانية لو الملف كان صغير ومعدّاش من الأول
  if (file.size <= 512 * 1024) {
    try {
      setUploadProgress(5, labelPrefix + ' — رفع مجزّأ...');
      await tusUpload({
        path,
        file,
        token,
        apiKey,
        bucket: 'materials',
        onProgress: (pct, loaded, total) => onProgress(pct, loaded, total)
      });
      setUploadProgress(100, 'اكتمل الرفع 100%');
      return path;
    } catch (err) {
      errors.push('TUS2: ' + String(err?.message || err));
      console.warn('[upload] tus2 failed', err);
    }
  }

  // 4) المكتبة — ملفات صغيرة فقط + مهلة 2 دقيقة (عشان ما يقفش على 92%)
  if (file.size <= 2 * 1024 * 1024) {
    setUploadProgress(10, labelPrefix + ' — محاولة أخيرة...');
    try {
      // أنيميشن بسيطة أثناء الانتظار
      let fake = 10;
      const tick = setInterval(() => {
        fake = Math.min(85, fake + 3);
        setUploadProgress(
          fake,
          progressLabel(labelPrefix, fake, (fake / 100) * file.size, file.size)
        );
      }, 400);
      try {
        await libraryUploadWithTimeout(path, file, 120000);
      } finally {
        clearInterval(tick);
      }
      setUploadProgress(100, 'اكتمل الرفع 100%');
      return path;
    } catch (err) {
      errors.push('LIB: ' + String(err?.message || err));
      throw err;
    }
  }

  throw new Error(
    'تعذر إكمال الرفع (توقف قبل النهاية). ' +
      (errors[0] || '') +
      ' — جرّب شبكة أقوى أو ملف أصغر، أو ارفع مرة تانية.'
  );
}
