import { listBackups, restoreBackup, writeBackup } from './backup.mjs';
import { openDatabase } from './db.mjs';
import { importCatalogue, undoImport } from './catalogue.mjs';
import { seedDemo } from './seed.mjs';
import { demoAccounts, folder, openStore, readOptions } from './setup.mjs';
import { join } from 'node:path';

/* npm run office:db -- tablolar | katalog [--uygula] | katalog-geri | ornek | ornek-sil | yedek | yedekler | yukle <dosya>   (--live: gerçek veri) */
const [command = 'tablolar', file] = process.argv.slice(2).filter((arg) => !arg.startsWith('--'));
const options = readOptions();
const raw = () =>
  openDatabase({
    mode: options.mode,
    url: options.url,
    folder: join(folder, 'pg-' + options.mode),
  });
const tasks = {
  async tablolar() {
    const db = await openStore(options);
    console.log(`${db.schema}: tablolar hazır (${db.kind === 'server' ? 'sunucu' : 'yerel'})`);
    return db;
  },
  async ornek() {
    const db = await openStore(options);
    const made = await seedDemo(db);
    console.log(made ? `${made.orders} örnek sipariş yazıldı` : 'Örnek veri zaten var');
    console.log('Hesaplar: ' + (await demoAccounts(db)));
    return db;
  },
  async 'ornek-sil'() {
    if (options.mode === 'live') throw new Error('Gerçek veri bu komutla silinemez.');
    const db = await raw();
    await db.exec(`drop schema ${db.schema} cascade`);
    console.log(`${db.schema} silindi`);
    return db;
  },
  /* Shows what the catalogue would change. --uygula takes a backup first and then writes it. */
  async katalog() {
    const apply = process.argv.includes('--uygula');
    const db = await openStore(options);
    if (apply) console.log('Yedek: ' + (await writeBackup(db, options)).note);
    const out = await importCatalogue(db, { apply });
    console.log(
      `${db.schema}: ${out.products} yeni ürün, ${out.variants} yeni varyant, ${out.photos} renk fotoğrafı, ${out.updated} mevcut ürünün fotoğrafı güncellendi`,
    );
    for (const item of out.skipped)
      console.log('Bu renk mağazada yok, fotoğrafı eklenmedi: ' + item);
    console.log('Son durum:', out.state);
    console.log(
      out.applied ? 'Yazıldı.' : 'Deneme: ürünlere dokunulmadı. Yazmak için --uygula ekle.',
    );
    return db;
  },
  async 'katalog-geri'() {
    const db = await raw();
    const out = await undoImport(db);
    console.log(
      `${out.archived} ürün arşive alındı, ${out.restored} ürünün önceki fotoğrafı geri geldi`,
    );
    return db;
  },
  async yedek() {
    const db = await openStore(options);
    const out = await writeBackup(db, options);
    console.log(`${out.file}: ${out.note}`);
    return db;
  },
  async yedekler() {
    const db = await raw();
    for (const row of listBackups(options.backupFolder, db.schema)) console.log(row.file, row.size);
    return db;
  },
  async yukle() {
    if (!file) throw new Error('Yedek dosyasının yolunu yaz.');
    const db = await raw();
    const out = await restoreBackup(db, file, options.seal);
    console.log(`${out.count} kayıt yüklendi (${out.at})`);
    return db;
  },
};
if (!Object.hasOwn(tasks, command))
  throw new Error('Bilinmeyen komut: ' + Object.keys(tasks).join(', '));
const db = await tasks[command]();
await db.close();
