import catalog from './data/catalog.json' with { type: 'json' };
export type Color = {
  name: string;
  hex: string;
  /* Photos of exactly this product in exactly this color; the first one is the cover. */
  gallery?: string[];
  /* Only set when this color is not made in every size of the product. */
  sizes?: string[];
};
export type Product = {
  id: string;
  name: string;
  category: string;
  price: number;
  oldPrice?: number;
  image: string;
  colors: Color[];
  sizes: string[];
  tag?: string;
  description: string;
  groups?: string[];
  texture?: string;
  /* Sample price and details that were not confirmed yet. A real store keeps these off sale. */
  draft?: boolean;
};
type Entry = Omit<Product, 'image' | 'colors'> & { colors: [string, string, string[]][] };
export { categories } from './categories.mjs';
/* The photo folder comes from the product itself, so a color can never show another product. */
export const products: Product[] = (catalog as unknown as Entry[]).map((entry) => {
  const colors = entry.colors.map(([name, hex, files]) => ({
    name,
    hex,
    gallery: files.map((file) => `/images/catalog/${entry.id}/${file}`),
  }));
  return { ...entry, image: colors[0].gallery[0], colors };
});
export const catalogColors = Array.from(
  new Map(products.flatMap((p) => p.colors).map((c) => [c.name, c])).values(),
);
export const catalogSizes = [
  'XS',
  'S',
  'M',
  'L',
  'XL',
  'XXL',
  '34',
  '36',
  '38',
  '40',
  '42',
  '44',
  'Standart',
];
export const money = (amount: number) =>
  new Intl.NumberFormat('tr-TR', {
    style: 'currency',
    currency: 'TRY',
    minimumFractionDigits: Number.isInteger(amount) ? 0 : 2,
    maximumFractionDigits: 2,
  }).format(amount);
