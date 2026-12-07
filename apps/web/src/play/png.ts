// Only browser-decoded, static PNG data reaches the renderer. Bound pixels before
// asking the native decoder to allocate, and disallow animation/trailing content.
export async function decodePng(data: ArrayBuffer): Promise<ImageBitmap> {
  const bytes = new Uint8Array(data);
  const view = new DataView(data);
  const signature = [137, 80, 78, 71, 13, 10, 26, 10];
  const invalid = () => new Error('INVALID_PNG');
  if (bytes.length < 45 || !signature.every((value, i) => bytes[i] === value) ||
      view.getUint32(8) !== 13 || view.getUint32(12) !== 0x49484452) throw invalid();
  const width = view.getUint32(16), height = view.getUint32(20);
  if (!width || !height || width * height > 4096 * 4096) throw invalid();

  let hasData = false;
  let complete = false;
  let offset = 8;
  for (let chunks = 0; chunks < 4096 && offset + 12 <= bytes.length; chunks++) {
    const length = view.getUint32(offset), type = view.getUint32(offset + 4);
    const end = offset + 12 + length;
    if (end > bytes.length || (offset !== 8 && type === 0x49484452) ||
        type === 0x6163544c || type === 0x6663544c || type === 0x66644154) throw invalid(); // APNG
    if (type === 0x49444154 && length) hasData = true; // IDAT
    if (type === 0x49454e44) { // IEND
      complete = hasData && length === 0 && end === bytes.length;
      break;
    }
    offset = end;
  }
  if (!complete) throw invalid();
  const bitmap = await createImageBitmap(new Blob([data], { type: 'image/png' }));
  if (bitmap.width !== width || bitmap.height !== height) { bitmap.close(); throw invalid(); }
  return bitmap;
}
