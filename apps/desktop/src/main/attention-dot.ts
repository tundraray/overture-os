import { nativeImage, nativeTheme, type NativeImage } from 'electron';

const SIZE = 32;
/** The colour of "Waiting for you" on a light and on a dark system, in the bitmap's order: blue, green, red. */
const LIGHT = [183, 71, 119];
const DARK = [234, 162, 187];

/** The attention dot over the taskbar icon: a filled circle with a smooth edge. */
export function attentionDot(): NativeImage {
  const color = nativeTheme.shouldUseDarkColors ? DARK : LIGHT;
  const radius = SIZE / 2;
  const pixels = Buffer.alloc(SIZE * SIZE * 4);

  for (let y = 0; y < SIZE; y += 1) {
    for (let x = 0; x < SIZE; x += 1) {
      const distance = Math.hypot(x + 0.5 - radius, y + 0.5 - radius);
      const opacity = Math.min(1, Math.max(0, radius - distance));
      // The bitmap holds colours already multiplied by their opacity.
      const pixel = [...color, 255].map((part) => Math.round(part * opacity));
      pixels.set(pixel, (y * SIZE + x) * 4);
    }
  }

  return nativeImage.createFromBitmap(pixels, {
    width: SIZE,
    height: SIZE,
    scaleFactor: 2,
  });
}
