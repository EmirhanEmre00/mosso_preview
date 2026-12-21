export const missingPhoto = '/images/renk-fotografi-yok.svg';
/* The photos of one color. Another color is never shown in its place: a color without a photo gets a
   neutral picture, and only products without any color photos fall back to their general one. */
/** @param {import('./products').Product} product @param {string} [color] @returns {string[]} */
export function colorPhotos(product, color) {
  const own = color
    ? product.colors.find((item) => item.name === color)
    : product.colors.find((item) => item.gallery?.includes(product.image)) || product.colors[0];
  if (own?.gallery?.length) return own.gallery;
  if (product.colors.some((item) => item.gallery?.length)) return [missingPhoto];
  return [product.image || missingPhoto];
}
/** @param {import('./products').Product} product @param {string} [color] @returns {string} */
export const colorPhoto = (product, color) => colorPhotos(product, color)[0];
/** Sizes made in this color.
    @param {import('./products').Product} product @param {string} [color] @returns {string[]} */
export const colorSizes = (product, color) =>
  product.colors.find((item) => item.name === color)?.sizes || product.sizes;
