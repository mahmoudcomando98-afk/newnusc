/** Shared material download with soft re-download reminder */
import { supabase } from './supabase.js';
import { showToast } from './utils.js';
import { getSignedMaterialUrl } from './signed-url-cache.js';
import { downloadFileComplete } from './download-file.js';
import { remindIfAlreadyDownloaded } from './download-guard.js';

/**
 * يدعم استدعاءين:
 * downloadMaterialFile(id, path, button)
 * downloadMaterialFile({ id, path, button })
 */
export async function downloadMaterialFile(idOrOpts, path, button) {
  let id = idOrOpts;
  let filePath = path;
  let btn = button;
  if (idOrOpts && typeof idOrOpts === 'object' && !Array.isArray(idOrOpts)) {
    id = idOrOpts.id;
    filePath = idOrOpts.path;
    btn = idOrOpts.button;
  }

  if (!filePath) {
    showToast('مسار الملف غير متوفر.', 'error');
    return;
  }
  try {
    if (id) {
      try {
        await remindIfAlreadyDownloaded(id);
      } catch {
        /* ignore reminder errors */
      }
    }
    const url = await getSignedMaterialUrl(filePath, 900);
    try {
      if (id) await supabase.rpc('increment_download_count', { p_material_id: id });
    } catch (countError) {
      console.warn('Could not count file download:', countError);
    }
    const nameGuess =
      (btn?.dataset?.name || String(filePath).split('/').pop() || 'file').split('?')[0];
    const fileSize = Number(btn?.dataset?.size) || 0;
    await downloadFileComplete({ url, filename: nameGuess, button: btn, fileSize });
    showToast('تم تنزيل الملف.', 'success');
  } catch (error) {
    console.error(error);
    showToast('تعذر تنزيل الملف.', 'error');
  }
}
