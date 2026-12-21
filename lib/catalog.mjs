import { belongsToCategory } from './categories.mjs';
export function filterCatalog(
  catalog,
  {
    category = 'Tümü',
    query = '',
    size = 'Tümü',
    color = 'Tümü',
    min = '',
    max = '',
    sale = false,
  } = {},
) {
  const words = query.trim().toLocaleLowerCase('tr').split(/\s+/);
  return catalog.filter(
    (p) =>
      belongsToCategory(p, category) &&
      words.every((word) =>
        `${p.name} ${p.category} ${p.colors.map((c) => c.name).join(' ')}`
          .toLocaleLowerCase('tr')
          .includes(word),
      ) &&
      (size === 'Tümü' || p.sizes.includes(size)) &&
      (color === 'Tümü' ||
        p.colors.some(
          (c) => c.name === color && (size === 'Tümü' || !c.sizes || c.sizes.includes(size)),
        )) &&
      (!min || p.price >= Number(min)) &&
      (!max || p.price <= Number(max)) &&
      (!sale || (p.oldPrice && p.oldPrice > p.price)),
  );
}
