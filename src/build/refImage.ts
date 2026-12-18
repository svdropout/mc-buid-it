// Reference pictures for AI designs (Fill → AI). A JPG or PNG the player picks is shrunk in the
// browser before it goes anywhere: one copy for Opus (longest side up to IMAGE_LIMITS.maxEdge,
// which is as much detail as Opus uses), and a smaller one kept with the library plan.

import { IMAGE_LIMITS, isDesignImage, type DesignImage } from './designSchema';

export interface ReferenceImage {
  /** Sent to Opus. */
  send: DesignImage;
  /** Saved with the plan in the library. */
  keep: DesignImage;
  name: string;
  /** Size of the picture as picked. */
  width: number;
  height: number;
}

const TYPES: Record<string, DesignImage['mediaType']> = { jpg: 'image/jpeg', jpeg: 'image/jpeg', png: 'image/png' };

/** The picture's type from its MIME type or file extension, or null if it isn't a JPG/PNG. */
export function imageType(file: File): DesignImage['mediaType'] | null {
  if (file.type === 'image/jpeg' || file.type === 'image/png') return file.type;
  const ext = file.name.split('.').pop()?.toLowerCase() ?? '';
  return TYPES[ext] ?? null;
}

export async function loadReferenceImage(file: File): Promise<ReferenceImage> {
  const type = imageType(file);
  if (!type) throw new Error('Use a JPG or PNG picture.');
  if (file.size > 40 * 1024 * 1024) throw new Error('That picture is too big (over 40 MB).');
  let bitmap: ImageBitmap;
  try {
    bitmap = await createImageBitmap(file);
  } catch {
    throw new Error('Couldn\'t read that picture. Is it a JPG or PNG?');
  }
  try {
    if (bitmap.width < 8 || bitmap.height < 8) throw new Error('That picture is too small.');
    // PNG stays PNG (sharp edges for pixel art and diagrams) unless it comes out too large.
    const send = await encode(bitmap, IMAGE_LIMITS.maxEdge, type, IMAGE_LIMITS.maxChars, 0.9);
    const keep = await encode(bitmap, IMAGE_LIMITS.keepEdge, 'image/jpeg', IMAGE_LIMITS.keepChars, 0.85);
    return { send, keep, name: file.name, width: bitmap.width, height: bitmap.height };
  } finally {
    bitmap.close();
  }
}

/** Draws the picture at most `edge` px on its longest side and encodes it, on white. */
async function encode(bitmap: ImageBitmap, edge: number, type: DesignImage['mediaType'], maxChars: number, quality: number): Promise<DesignImage> {
  for (let scale = Math.min(1, edge / Math.max(bitmap.width, bitmap.height)); ; scale *= 0.75) {
    const w = Math.max(1, Math.round(bitmap.width * scale)), h = Math.max(1, Math.round(bitmap.height * scale));
    const canvas = document.createElement('canvas');
    canvas.width = w; canvas.height = h;
    const ctx = canvas.getContext('2d')!;
    ctx.fillStyle = '#fff';
    ctx.fillRect(0, 0, w, h);
    ctx.imageSmoothingQuality = 'high';
    ctx.drawImage(bitmap, 0, 0, w, h);
    for (const t of type === 'image/png' ? ['image/png', 'image/jpeg'] as const : ['image/jpeg'] as const) {
      const img: DesignImage = { mediaType: t, data: dataUrlBase64(canvas.toDataURL(t, quality)) };
      if (isDesignImage(img, maxChars)) return img;
    }
    if (w < 64 && h < 64) throw new Error('Couldn\'t shrink that picture enough to send it.');
  }
}

function dataUrlBase64(url: string): string {
  return url.slice(url.indexOf(',') + 1);
}

/** A data: URL for showing a reference picture in an <img>. */
export function imageUrl(img: DesignImage): string {
  return `data:${img.mediaType};base64,${img.data}`;
}
