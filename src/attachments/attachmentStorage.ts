import type { ImageMediaType } from '@/agents/types';
import { IMAGE_EXTENSIONS } from '@/context/ChatAttachment';
import { lineCount } from '@/shared/lineCount';

/** Claude 4.7 and later take this long edge natively and downscale anything larger, so more only costs upload time. */
export const MAX_IMAGE_EDGE = 2576;
/** Under the API's 10 MB per image once base64 adds a third. */
export const MAX_IMAGE_BYTES = 5 * 1024 * 1024;

export function imagePath(dir: string, chatId: string, hash: string, mediaType: ImageMediaType): string {
  return `${dir}/${chatId}/${hash}.${IMAGE_EXTENSIONS[mediaType]}`;
}

export const PASTE_FILE_MIN_CHARS = 2000;

export function pasteName(text: string): string {
  const lines = lineCount(text);
  return `Pasted text · ${lines} ${lines === 1 ? 'line' : 'lines'}`;
}

export function pastePath(dir: string, chatId: string, hash: string): string {
  return `${dir}/${chatId}/${hash}.txt`;
}

export function storagePlan(width: number, height: number, bytes: number, mediaType: ImageMediaType): { width: number; height: number; mediaType: ImageMediaType } | null {
  const scale = Math.min(1, MAX_IMAGE_EDGE / Math.max(width, height));
  if (scale === 1 && bytes <= MAX_IMAGE_BYTES) return null;
  const lossy = mediaType === 'image/jpeg' || bytes > MAX_IMAGE_BYTES;
  return { width: Math.max(1, Math.round(width * scale)), height: Math.max(1, Math.round(height * scale)), mediaType: lossy ? 'image/jpeg' : 'image/png' };
}
