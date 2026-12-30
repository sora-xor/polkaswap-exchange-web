import { getBase64Icon as convertIcon, sanitizeIconSource as sanitizeIcon } from '@/util/image';

import type { Nullable } from '@/types/common';

export {
  IMAGE_EXTENSIONS,
  IMAGE_MIME_TYPES,
  buildCssUrl,
  createImageBlobByUrl,
  createSvgBlob,
  dataURItoBlob,
  svgSaveAs,
} from '@/util/image';

/** Wallet alerts accept remote icons and base64 data, excluding local app assets and inline UTF-8 SVG. */
export const sanitizeIconSource = (icon: Nullable<string>): string => sanitizeIcon(icon, 'wallet');

/** Apply the wallet source restrictions before converting an SVG to PNG. */
export const getBase64Icon = (icon: string): Promise<string> => convertIcon(icon, 'wallet');
