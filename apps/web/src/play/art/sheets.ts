import deck from './lunar-deck.webp?inline';
import salvage from './salvage.webp?inline';
import harbor from './harbor.webp?inline';
import rail from './rail.webp?inline';
import archive from './archive.webp?inline';
import sailSea from './sail-sea.webp?inline';
import railBridge from './rail-bridge.webp?inline';
import deskWood from './desk-wood.webp?inline';

export type Sheet = { bitmap: ImageBitmap; tile: number; columns: number; backdrop?: ImageBitmap; close: () => void };
export type RogueArt = { units: Sheet; deck?: ImageBitmap; close: () => void };
const prefix = 'data:image/webp;base64,';

// Vite bakes only these reviewed assets into the hashed runner script. Decode
// bytes directly: the sandbox gets no fetch, image URLs, or new CSP exception.
async function decode(data: string, width: number, height: number): Promise<ImageBitmap> {
  if (!data.startsWith(prefix) || data.length > 160_000) throw new Error('BUILTIN_ART_FORMAT');
  const decoded = atob(data.slice(prefix.length));
  const bytes = Uint8Array.from(decoded, char => char.charCodeAt(0));
  const image = await createImageBitmap(new Blob([bytes], { type: 'image/webp' }));
  if (image.width !== width || image.height !== height) { image.close(); throw new Error('BUILTIN_ART_DIMENSIONS'); }
  return image;
}
async function sheet(data: string, tile: number, columns: number, rows: number, backdropSpec?: readonly [string, number, number]): Promise<Sheet> {
  const bitmap = await decode(data, tile * columns, tile * rows);
  let backdrop: ImageBitmap | undefined;
  if (backdropSpec) {
    try { backdrop = await decode(backdropSpec[0], backdropSpec[1], backdropSpec[2]); }
    catch (error) { bitmap.close(); throw error; }
  }
  return { bitmap, tile, columns, ...(backdrop ? { backdrop } : {}), close: () => { bitmap.close(); backdrop?.close(); } };
}
export async function loadRogueArt(lunar: boolean): Promise<RogueArt> {
  const units = await sheet(salvage, 96, 4, 3);
  try {
    const background = lunar ? await decode(deck, 960, 560) : undefined;
    return { units, ...(background ? { deck: background } : {}), close: () => { units.close(); background?.close(); } };
  } catch (error) { units.close(); throw error; }
}
export function loadCampaignArt(family: 'adventure' | 'defense' | 'mystery'): Promise<Sheet> {
  if (family === 'adventure') return sheet(harbor, 104, 2, 2, [sailSea, 768, 448]);
  if (family === 'defense') return sheet(rail, 104, 3, 2, [railBridge, 960, 420]);
  return sheet(archive, 128, 2, 2, [deskWood, 960, 540]);
}
export function artCell(ctx: CanvasRenderingContext2D, art: Sheet, index: number, x: number, y: number, size: number) {
  const { bitmap, tile, columns } = art;
  ctx.drawImage(bitmap, (index % columns) * tile, Math.floor(index / columns) * tile, tile, tile, x - size / 2, y - size / 2, size, size);
}
