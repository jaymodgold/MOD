// Phone photos are large; the reading service takes images up to 5 MB. A big picture is shrunk in the
// browser (longest side 2400 px, JPEG) before it is sent, which also keeps the upload fast. Small
// pictures, PDFs and anything the browser cannot draw go unchanged.

const MAX_SIDE = 2400;
const SHRINK_ABOVE = 1.5 * 1024 * 1024;

export async function shrink(file) {
  const isImage = /^image\/(jpeg|png|webp)$/.test(file.type);
  if (!isImage || file.size <= SHRINK_ABOVE || typeof createImageBitmap !== 'function' || typeof document === 'undefined') return file;
  try {
    const bmp = await createImageBitmap(file);
    const scale = Math.min(1, MAX_SIDE / Math.max(bmp.width, bmp.height));
    const canvas = document.createElement('canvas');
    canvas.width = Math.round(bmp.width * scale);
    canvas.height = Math.round(bmp.height * scale);
    canvas.getContext('2d').drawImage(bmp, 0, 0, canvas.width, canvas.height);
    bmp.close?.();
    const blob = await new Promise((res) => canvas.toBlob(res, 'image/jpeg', 0.88));
    if (!blob || blob.size >= file.size) return file;
    return new File([blob], file.name.replace(/\.[^.]+$/, '') + '.jpg', { type: 'image/jpeg' });
  } catch {
    return file;
  }
}
