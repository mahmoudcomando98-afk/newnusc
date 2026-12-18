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
  // إجبار إعادة الرسم عشان الموبايل ما يلزقش على 0%
  fill.style.transition = 'width 0.15s linear';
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
  return (
    prefix +
    ' ' +
    Math.round(pct) +
    '% · ' +
    formatBytes(loaded) +
    ' / ' +
    formatBytes(total)
  );
}

/**
 * تقدّم وهمي سلس أثناء رفع بدون أحداث progress (مسار المكتبة).
 * يوصل لحد maxPct ويتوقف لحد ما العملية تخلص.
 */
function startFakeProgress(labelPrefix, fileSize, maxPct = 90) {
  const started = Date.now();
  // تقدير زمن تقريبي حسب الحجم (حد أدنى 4ث، أقصى 90ث للأنيميشن)
  const expectedMs = Math.min(90000, Math.max(4000, (fileSize / (400 * 1024)) * 1000));
  let current = 0;
  const timer = setInterval(() => {
    const elapsed = Date.now() - started;
    const target = Math.min(maxPct, (elapsed / expectedMs) * maxPct);
    // اقترب تدريجيًا
    current = current + (target - current) * 0.25;
    if (current > maxPct - 0.5) current = maxPct;
    const loaded = Math.round((current / 100) * fileSize);
    setUploadProgress(current, progressLabel(labelPrefix, current, loaded, fileSize));
  }, 200);
  return () => clearInterval(timer);
}

/** رفع مباشر عبر XHR مع نسبة تقدم حقيقية */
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

    // بعض المتصفحات/البروكسي ما بتبعتش lengthComputable — نستخدم file.size
    xhr.upload.onprogress = (e) => {
      if (!onProgress) return;
      const total = e.lengthComputable && e.total > 0 ? e.total : file.size;
      const loaded = Math.min(e.loaded || 0, total);
      if (total > 0) {
        onProgress((loaded / total) * 100, loaded, total);
      }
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

/**
 * رفع لـ Supabase Storage مع شريط تقدم ظاهر من أول ثانية.
 * 1) XHR مباشر (تقدم حقيقي)
 * 2) TUS مقاطع (تقدم حقيقي)
 * 3) supabase-js — مع أنيميشن تقدّم لحد ما يخلص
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

  // ملفات أكبر من 4 ميجا: ابدأ بـ TUS (أكثر ثباتًا + تقدم مقطعي)
  const preferTus = file.size > 4 * 1024 * 1024;

  if (preferTus) {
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
    } catch (tusFirstErr) {
      console.warn('[upload] tus first failed, try xhr', tusFirstErr);
      setUploadProgress(2, labelPrefix + ' — تجربة مسار بديل...');
    }
  }

  // مسار XHR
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
  } catch (xhrErr) {
    const msg = String(xhrErr?.message || xhrErr || '');
    console.warn('[upload] xhr failed', msg);
    // لو مش صلاحية/جلسة — جرّب TUS
    if (/صلاحية|جلسة|401|403|policy|denied/i.test(msg) && file.size <= 4 * 1024 * 1024) {
      throw xhrErr;
    }
    setUploadProgress(2, labelPrefix + ' — تحويل لرفع مجزّأ...');
  }

  // TUS (لو مفضلناهش في الأول أو فشل XHR)
  try {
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
  } catch (tusErr) {
    console.warn('[upload] tus failed', tusErr);
    setUploadProgress(5, labelPrefix + ' — رفع عبر المكتبة...');
  }

  // مسار المكتبة: أنيميشن تقدّم لحد 90% أثناء الانتظار
  const stopFake = startFakeProgress(labelPrefix + ' (مكتبة)', file.size, 92);
  try {
    const { error } = await supabase.storage.from('materials').upload(path, file, {
      upsert: true,
      contentType: file.type || 'application/octet-stream',
      cacheControl: '3600'
    });
    stopFake();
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
    setUploadProgress(100, 'اكتمل الرفع 100%');
    return path;
  } catch (err) {
    stopFake();
    throw err;
  }
}
