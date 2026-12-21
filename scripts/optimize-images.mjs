// Re-encode only: no retouching or changes to the original designs.
import sharp from 'sharp';
import { readdir, stat } from 'node:fs/promises';
const directory = new URL('../public/images/', import.meta.url);
const sources = new URL('../.mosso-local/source-images/', import.meta.url);
for (const name of await readdir(sources).catch((e) => {
  if (e.code === 'ENOENT') return [];
  throw e;
})) {
  if (!name.endsWith('.png') || name.startsWith('ms-favicon-') || name.startsWith('mosso-ms-'))
    continue;
  const input = new URL(name, sources);
  const output = new URL(name.replace('.png', '.webp'), directory);
  await sharp(input.pathname.replace(/^\/([A-Za-z]:)/, '$1'))
    .resize({
      width: name.includes('editorial') ? 1672 : name.includes('logo') ? 800 : 800,
      withoutEnlargement: true,
    })
    .webp({ quality: 85 })
    .toFile(output.pathname.replace(/^\/([A-Za-z]:)/, '$1'));
  console.log(`${name}: ${(await stat(input)).size} → ${(await stat(output)).size} bytes`);
}
