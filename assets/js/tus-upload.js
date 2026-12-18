/**
 * رفع ملفات لـ Supabase Storage عبر TUS (Resumable)
 * محسّن للملفات المتوسطة/الكبيرة (~40 ميجا) على موبايل:
 * - مقاطع أصغر + إعادة محاولة + تقدم حتى بدون lengthComputable
 */
import { SUPABASE_URL } from './supabase.js';

/** الحجم الافتراضي للمقطع — 2 ميجا أنسب لشبكات الموبايل من 6 ميجا */
export const TUS_CHUNK_BYTES = 2 * 1024 * 1024;

function chunkSizeFor(fileSize) {
  // ملفات أكبر من 25 ميجا: مقاطع 2 ميجا (ثبات أعلى)
  // أصغر: 4 ميجا لتسريع
  if (fileSize > 25 * 1024 * 1024) return 2 * 1024 * 1024;
  if (fileSize > 8 * 1024 * 1024) return 4 * 1024 * 1024;
  return 2 * 1024 * 1024;
}

function b64(value) {
  const bytes = new TextEncoder().encode(String(value));
  let binary = '';
  for (let i = 0; i < bytes.length; i += 1) binary += String.fromCharCode(bytes[i]);
  return btoa(binary);
}

function authHeaders(token, apiKey) {
  const h = { 'Tus-Resumable': '1.0.0' };
  if (token) h.Authorization = 'Bearer ' + token;
  if (apiKey) h.apikey = apiKey;
  return h;
}

async function readError(res, fallback) {
  const fallbackMsg = fallback || 'تعذر رفع الملف (HTTP ' + res.status + ')';
  let body = '';
  try {
    body = await res.text();
  } catch {
    return fallbackMsg;
  }
  try {
    const json = JSON.parse(body || '{}');
    let msg = json.error || json.message || json.msg || json.detail;
    if (!msg && Array.isArray(json.message)) msg = json.message.join(', ');
    if (!msg) msg = fallbackMsg;
    if (res.status === 413 || /payload|too large|size|maximum|exceeded/i.test(String(msg))) {
      return 'الملف أكبر من الحد المسموح على مساحة التخزين (200 ميجا). قلّل الحجم أو قسّمه.';
    }
    if (/mime type|not supported|allowed_mime/i.test(String(msg))) {
      return 'نوع الملف غير مسموح في التخزين. نفّذ SQL: supabase/allow_video_mime_materials.sql';
    }
    if (res.status === 403 || /policy|rls|permission|denied/i.test(String(msg))) {
      return 'مفيش صلاحية رفع على التخزين. تأكد إن حسابك أدمن.';
    }
    return String(msg);
  } catch {
    return body?.trim() ? body.trim().slice(0, 160) : fallbackMsg;
  }
}

async function createUpload(url, file, bucket, path, token, apiKey) {
  const metadata = [
    ['bucketName', bucket],
    ['objectName', path],
    ['contentType', file.type || 'application/octet-stream'],
    ['cacheControl', '3600']
  ]
    .map(([k, v]) => k + ' ' + b64(v))
    .join(',');

  const res = await fetch(url, {
    method: 'POST',
    headers: {
      ...authHeaders(token, apiKey),
      'Upload-Length': String(file.size),
      'Upload-Metadata': metadata,
      // true عشان إعادة الرفع لنفس المسار بعد فشل جزئي ما تتكسرش
      'x-upsert': 'true'
    }
  });
  if (res.status !== 201 && res.status !== 200) {
    throw new Error(await readError(res, 'تعذر بدء رفع الملف.'));
  }
  const location = res.headers.get('Location') || res.headers.get('location');
  if (!location) throw new Error('التخزين ما ردّش بمكان الملف. جرّب تاني.');
  return new URL(location, url).href;
}

async function serverOffset(location, token, apiKey) {
  try {
    const res = await fetch(location, { method: 'HEAD', headers: authHeaders(token, apiKey) });
    const off = Number(res.headers.get('Upload-Offset'));
    return Number.isFinite(off) ? off : null;
  } catch {
    return null;
  }
}

function sleep(ms) {
  return new Promise((r) => setTimeout(r, ms));
}

function uploadChunk(location, chunk, offset, token, apiKey, onChunkProgress) {
  return new Promise((resolve, reject) => {
    const xhr = new XMLHttpRequest();
    xhr.open('PATCH', location, true);
    xhr.responseType = 'text';
    xhr.setRequestHeader('Tus-Resumable', '1.0.0');
    xhr.setRequestHeader('Upload-Offset', String(offset));
    xhr.setRequestHeader('Content-Type', 'application/offset+octet-stream');
    if (token) xhr.setRequestHeader('Authorization', 'Bearer ' + token);
    if (apiKey) xhr.setRequestHeader('apikey', apiKey);

    xhr.upload.onprogress = (e) => {
      if (!onChunkProgress) return;
      const loaded = Number(e.loaded) || 0;
      // حتى لو lengthComputable = false
      onChunkProgress(loaded, chunk.size);
    };
    xhr.onload = () => {
      if (xhr.status >= 200 && xhr.status < 300) {
        const next = Number(xhr.getResponseHeader('Upload-Offset'));
        resolve(Number.isFinite(next) ? next : offset + chunk.size);
        return;
      }
      let msg = 'تعذر رفع مقطع من الملف.';
      try {
        const body = JSON.parse(xhr.responseText || '{}');
        msg = body.error || body.message || body.msg || msg;
        if (xhr.status === 413 || /payload|too large|size|maximum|exceeded/i.test(String(msg))) {
          msg = 'الملف أكبر من الحد المسموح على مساحة التخزين (200 ميجا).';
        } else if (xhr.status === 403 || /policy|rls|permission|denied/i.test(String(msg))) {
          msg = 'مفيش صلاحية رفع على التخزين.';
        } else if (xhr.status === 409) {
          msg = 'تعارض في نقطة الرفع — هنعيد المزامنة.';
        }
      } catch {
        /* ignore */
      }
      reject(new Error(String(msg)));
    };
    xhr.onerror = () => reject(new Error('انقطع الاتصال أثناء رفع مقطع.'));
    xhr.onabort = () => reject(new Error('اتلغى الرفع.'));
    xhr.ontimeout = () => reject(new Error('انتهت مهلة رفع المقطع. الشبكة بطيئة — هنحاول تاني.'));
    // مهلة لكل مقطع (10 دقايق) — كافية لـ 2–4 ميجا على نت ضعيف
    xhr.timeout = 10 * 60 * 1000;
    xhr.send(chunk);
  });
}

/**
 * رفع ملف كامل لـ bucket
 */
export async function tusUpload({
  path,
  file,
  token = null,
  apiKey = '',
  bucket = 'materials',
  onProgress = null
}) {
  if (!file || !Number.isFinite(file.size) || file.size <= 0) {
    throw new Error('الملف فاضي.');
  }

  const baseUrl = String(SUPABASE_URL || '').replace(/\/+$/, '');
  if (!baseUrl) throw new Error('إعدادات الاتصال ناقصة.');
  const endpoint = baseUrl + '/storage/v1/upload/resumable';
  const chunkBytes = chunkSizeFor(file.size);

  let location = await createUpload(endpoint, file, bucket, path, token, apiKey);

  let offset = 0;
  const total = file.size;
  const report = (loaded) => {
    const done = Math.min(Math.max(loaded, 0), total);
    if (onProgress) onProgress(total ? (done / total) * 100 : 0, done, total);
  };
  report(0);

  while (offset < total) {
    const end = Math.min(offset + chunkBytes, total);
    const chunk = file.slice(offset, end);

    const serverOff = await serverOffset(location, token, apiKey);
    if (Number.isFinite(serverOff) && serverOff !== offset) {
      offset = serverOff;
      report(offset);
      if (offset >= total) break;
      continue;
    }

    let attempt = 0;
    let lastError = null;
    while (attempt < 4) {
      attempt += 1;
      try {
        const next = await uploadChunk(location, chunk, offset, token, apiKey, (loaded) =>
          report(offset + loaded)
        );
        offset = next;
        report(offset);
        lastError = null;
        break;
      } catch (err) {
        lastError = err;
        const synced = await serverOffset(location, token, apiKey);
        if (Number.isFinite(synced) && synced > offset) {
          offset = synced;
          report(offset);
          lastError = null;
          break;
        }
        // 409 conflict: أعد المزامنة وكمل
        if (/تعارض|409|conflict/i.test(String(err?.message || err))) {
          const again = await serverOffset(location, token, apiKey);
          if (Number.isFinite(again)) {
            offset = again;
            report(offset);
            lastError = null;
            break;
          }
        }
        if (attempt >= 4) throw err;
        await sleep(400 * attempt);
      }
    }
    if (lastError) throw lastError;
  }

  report(total);
  return path;
}
