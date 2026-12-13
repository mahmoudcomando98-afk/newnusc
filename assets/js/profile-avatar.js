import { supabase, patchProfileCache } from './supabase.js';

export const AVATAR_BUCKET = 'avatars';
const MAX_SOURCE_BYTES = 8 * 1024 * 1024;
const MAX_OUTPUT_BYTES = 2 * 1024 * 1024;
const MAX_DIMENSION = 768;

function avatarError(message) {
  const error = new Error(message);
  error.code = 'avatar-upload';
  return error;
}

async function decodeImage(file) {
  const bitmapOptionsList = [{ imageOrientation: 'from-image' }, undefined];
  for (const options of bitmapOptionsList) {
    try {
      const bitmap = options
        ? await createImageBitmap(file, options)
        : await createImageBitmap(file);
      if (bitmap?.width && bitmap?.height) return bitmap;
    } catch {
      // Fall through to HTMLImageElement decoding.
    }
  }

  const objectUrl = URL.createObjectURL(file);
  try {
    const image = await new Promise((resolve, reject) => {
      const handled = new Image();
      handled.onload = () => resolve(handled);
      handled.onerror = () => reject(avatarError('تعذر قراءة الصورة. جرّب صورة JPG أو PNG أخرى.'));
      handled.src = objectUrl;
    });
    return image;
  } finally {
    window.setTimeout(() => URL.revokeObjectURL(objectUrl), 1000);
  }
}

function canvasToBlob(canvas, quality) {
  return new Promise((resolve) => {
    canvas.toBlob((blob) => resolve(blob), 'image/jpeg', quality);
  });
}

export async function prepareAvatarImage(file) {
  if (!file) throw avatarError('اختر صورة أولًا.');
  if (file.size > MAX_SOURCE_BYTES) {
    throw avatarError('الصورة كبيرة. اختر صورة أصغر من 8 ميجا.');
  }

  const source = await decodeImage(file);
  const sourceWidth = source.naturalWidth || source.width;
  const sourceHeight = source.naturalHeight || source.height;
  if (!sourceWidth || !sourceHeight) {
    throw avatarError('تعذر قراءة الصورة. جرّب صورة JPG أو PNG أخرى.');
  }

  const scale = Math.min(1, MAX_DIMENSION / Math.max(sourceWidth, sourceHeight));
  const width = Math.max(1, Math.round(sourceWidth * scale));
  const height = Math.max(1, Math.round(sourceHeight * scale));
  const canvas = document.createElement('canvas');
  canvas.width = width;
  canvas.height = height;
  const context = canvas.getContext('2d');
  if (!context) throw avatarError('تعذر تجهيز الصورة على هذا الجهاز.');

  context.fillStyle = '#ffffff';
  context.fillRect(0, 0, width, height);
  context.drawImage(source, 0, 0, width, height);
  if (typeof source.close === 'function') source.close();

  for (const quality of [0.86, 0.76, 0.66]) {
    const blob = await canvasToBlob(canvas, quality);
    if (blob && blob.size <= MAX_OUTPUT_BYTES) return blob;
    if (blob && quality === 0.66 && blob.size > MAX_OUTPUT_BYTES) {
      throw avatarError('الصورة كبيرة بعد التجهيز. جرّب صورة أصغر.');
    }
  }
  throw avatarError('تعذر تجهيز الصورة. جرّب صورة أخرى.');
}

export async function uploadProfileAvatar(file, userId) {
  if (!userId) throw avatarError('لازم تسجيل الدخول الأول.');
  const blob = await prepareAvatarImage(file);
  const stamp = Date.now();
  const filename = `avatar-${stamp}.jpg`;
  const path = `${userId}/${filename}`;

  const { error: uploadError } = await supabase.storage
    .from(AVATAR_BUCKET)
    .upload(path, blob, {
      contentType: 'image/jpeg',
      cacheControl: '3600',
      upsert: false
    });
  if (uploadError) {
    throw avatarError(`تعذر رفع الصورة: ${uploadError.message || 'حدث خطأ في التخزين.'}`);
  }

  const { data } = supabase.storage.from(AVATAR_BUCKET).getPublicUrl(path);
  const publicUrl = `${data.publicUrl}?v=${stamp}`;

  const { error: updateError } = await supabase
    .from('profiles')
    .update({ avatar_url: publicUrl })
    .eq('id', userId);

  if (updateError) {
    await supabase.storage.from(AVATAR_BUCKET).remove([path]).catch(() => {});
    throw avatarError(`تم رفع الصورة لكن تعذر حفظها في الحساب: ${updateError.message || 'حدث خطأ.'}`);
  }

  patchProfileCache({ avatar_url: publicUrl });

  try {
    const { data: objects } = await supabase.storage
      .from(AVATAR_BUCKET)
      .list(String(userId), { limit: 100 });
    const stalePaths = (objects || [])
      .map((item) => item?.name)
      .filter((name) => name && name !== filename)
      .map((name) => `${userId}/${name}`);
    if (stalePaths.length) {
      await supabase.storage.from(AVATAR_BUCKET).remove(stalePaths);
    }
  } catch {
    // The new avatar is already saved; orphan cleanup is best effort.
  }

  return publicUrl;
}

export function avatarInitial(name) {
  const text = String(name || '').trim();
  return text ? [...text][0].toUpperCase() : '؟';
}
