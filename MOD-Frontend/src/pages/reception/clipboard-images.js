// Pictures on the clipboard (a screenshot, "Copy image" from a chat or a browser) as Files, for pasting
// into "Create from image". Each gets its own name so several pastes do not look alike.

const EXT = { 'image/png': 'png', 'image/jpeg': 'jpg', 'image/webp': 'webp', 'image/gif': 'gif' };
let seq = 0;

export function imagesFromClipboard(data) {
  if (!data) return [];
  const found = [];
  for (const f of Array.from(data.files ?? [])) if (f.type in EXT) found.push(f);
  if (!found.length) {
    for (const item of Array.from(data.items ?? [])) {
      if (item.kind === 'file' && item.type in EXT) {
        const f = item.getAsFile?.();
        if (f) found.push(f);
      }
    }
  }
  return found.map((f) => new File([f], `pasted-${Date.now()}-${++seq}.${EXT[f.type]}`, { type: f.type }));
}
