# mos’so yönetim paneli

Panel ve mağaza aynı sunucudan çalışır, aynı PostgreSQL verisini kullanır. Mağazadaki sipariş panele düşer, stok aynı işlemde ayrılır.

## Yerel deneme

Node.js 24 ve bağımlılıklar kurulu olmalı. Proje klasöründe:

1. `npm run office` komutunu çalıştırın.
2. Hesapları `.mosso-local/demo-accounts.txt` dosyasında bulun. Her rol için bir örnek hesap vardır.
3. [Paneli](http://127.0.0.1:3210/admin) ve [mağazayı](http://127.0.0.1:3210/) iki sekmede açın.

| Komut                               | İşi                                                                   |
| ----------------------------------- | --------------------------------------------------------------------- |
| `npm run office`                    | Örnek veriyle geliştirme sunucusu                                     |
| `npm run office:live`               | Gerçek veri şemasıyla geliştirme sunucusu. İlk açılışta kurulum ister |
| `npm run office:build`              | Panelli üretim build'i                                                |
| `npm run office:start`              | Üretim sunucusu. Gerçek veri için `-- --live` ekleyin                 |
| `npm run office:db -- tablolar`     | Tabloları kurar veya eksik migration'ları uygular                     |
| `npm run office:db -- katalog`      | Kataloğun neyi değiştireceğini gösterir. `--uygula` yedek alıp yazar  |
| `npm run office:db -- katalog-geri` | Son katalog aktarımını geri alır                                      |
| `npm run office:db -- ornek`        | Örnek veriyi yazar                                                    |
| `npm run office:db -- ornek-sil`    | Yalnızca örnek veri şemasını siler                                    |
| `npm run office:db -- yedek`        | Şifreli yedek alır. `yedekler` listeler, `yukle <dosya>` geri yükler  |
| `npm run test:office`               | Panel ve mağaza akışını geçici veriyle tarayıcıda dener               |

Normal `npm run dev`, `npm run build` ve statik yayın panel sunucusuna bağlı değildir, mağaza eskisi gibi tarayıcı verisiyle çalışır.

## Veri

- `mosso_demo` örnek verileri, `mosso_live` gerçek verileri tutar. Şemalar birbirini görmez. Örnek veri gerçek şemaya yazılmaz.
- `DATABASE_URL` yoksa `.mosso-local` içinde yerel PostgreSQL kullanılır. Varsa tablolar oraya kurulur.
- Tablolar `office/migrations` içindedir. Uygulanan dosya değiştirilmez, yeni numarayla dosya eklenir.
- Bütün tablolarda RLS açıktır ve tarayıcıya açık politika yoktur. Veriye yalnızca bu sunucu ulaşır.
- Tutarlar kuruş ve KDV dahil tam sayıdır. Stok hareketi ve işlem kaydı silinemez, değiştirilemez.
- Canlıya çıkarken `MOSSO_SECRET` değerini sunucuda tanımlayın ve saklayın. Kaybolursa yedekler ve iki adımlı doğrulama açılamaz.

## Katalog aktarımı

`lib/data/catalog.json` 400 ürünü, renklerini ve her rengin fotoğrafını tutar. Yeni kurulan mağaza bunların hepsiyle açılır. Daha önce kurulmuş bir mağazada:

1. `npm run office:db -- katalog` eksik tabloları kurar, aktarımı dener ve geri alır. Ürün, stok ve sipariş yazılmaz, yalnızca rapor verir.
2. `npm run office:db -- katalog --uygula` önce şifreli yedek alır, sonra tek transaction içinde yazar. Sayılar tutmazsa hiçbir şey yazılmaz.
3. `npm run office:db -- katalog-geri` eklenen ürünleri arşive alır ve eski ürünlerin önceki fotoğraflarını geri getirir. Kayıt silmez.

Eşleştirme ürün kodu, renk, beden ve fotoğraf sırasıyla yapılır. Mevcut ürünlerin adı, fiyatı, stoku, SKU'su ve siparişleri değişmez. Tekrar çalıştırmak kopya üretmez, panelden değiştirilen fotoğrafı da ezmez.

Yeni ürünlerin stoku 0 gelir. `--live` ile taslak olarak eklenir: fiyatı, bedeni ve stoku panelden doğrulanıp Satışta yapılana kadar mağazada görünmez. Katalogdaki fiyat, beden ve dokular örnektir.

Her rengin fotoğrafı `product_images` tablosunda ayrı durur ve ürün düzenleme ekranındaki Renk fotoğrafları bölümünden değişir. Fotoğrafı olmayan renk başka bir rengin fotoğrafını göstermez.

## Siparişten iadeye

1. **Siparişler**: yeni sipariş kendiliğinden düşer. Hazırlanacak, hazırlanıyor, kargoya hazır, kargoda, teslim edildi adımları tek tek veya toplu yürür.
2. **Yazdır**: toplama listesi raf sırasındadır. Etiket 100 × 150 mm ve diğer termal boylarda her paket için ayrı sayfadır. Yazıcıda ölçeği yüzde 100 yapın. Etiketteki barkod mağaza içidir, kargo firmasının barkodu değildir.
3. **Kargoya ver**: firma ve takip numarası girilir, stok depodan düşer.
4. **İadeler**: gelen parça satışa dönecek, hasarlı veya kayıp olarak ayrılır. Yalnızca satışa dönen parça satılabilir stoğa girer. Ücret iadesi para göndermez, ödeme kuruluşundaki işlem numarasını kaydeder.

## Dış servisler

`.env.example` dosyasındaki adresler boşken panel ilgili servisi bağlı değil diye gösterir. Mesajlar sırada bekler, fatura numarası elle girilir, kargo takibi elle yürür. Resmî bir işlem bağlantı olmadan tamamlandı sayılmaz.

| Servis         | Şu an                                      | Bağlamak için                     |
| -------------- | ------------------------------------------ | --------------------------------- |
| Ödeme          | Deneme ödemesi, kart bilgisi alınmaz       | iyzico veya PayTR üye işyeri      |
| E-posta ve SMS | Sırada bekler                              | Sağlayıcı adresi ve anahtarı      |
| İYS            | İzinler yerelde tutulur                    | İYS hesabı veya iş ortağı         |
| Kargo          | Takip no elle girilir                      | Firma sözleşmesi ve API bilgileri |
| e-Fatura       | Fatura numarası elle girilir, döküm alınır | Özel entegratör                   |

## Yetkiler

Yönetici, depo, müşteri hizmetleri, muhasebe ve pazarlama rolleri hazır gelir; yeni rol eklenebilir. Yetki sunucuda kontrol edilir. Şifreler scrypt ile saklanır, iki adımlı doğrulama hesap sayfasından açılır, her değişiklik işlem kaydına yazılır.
