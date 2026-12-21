import { addCatalogue } from './catalogue.mjs';
import { json } from './kit.mjs';
import { ensureRoles } from './staff.mjs';

/* What every store needs before its first order. Running it again adds only what is missing, so
   changes made in the panel are never overwritten. */
const settings = {
  shipping: { fee: 0, free_over: 0 },
  orders: { unpaid_hours: 72 },
  returns: { days: 14 },
  tax: { default_vat: 10, shipping_vat: 20, commission: 0 },
  retention: { events_days: 180, messages_days: 730, orders_years: 10 },
  company: {},
};
const templates = [
  [
    'siparis-alindi',
    'Sipariş alındı',
    'email',
    'order_placed',
    'Siparişini aldık · {siparis}',
    'Merhaba {ad},\n\n{siparis} numaralı siparişini aldık. Toplam tutar {tutar}. Hazırlamaya başladığımızda sana haber vereceğiz.',
  ],
  [
    'odeme-alindi',
    'Ödeme alındı',
    'email',
    'payment_received',
    'Ödemen ulaştı · {siparis}',
    'Merhaba {ad},\n\n{siparis} numaralı siparişinin {tutar} tutarındaki ödemesi ulaştı.',
  ],
  [
    'hazirlaniyor',
    'Sipariş hazırlanıyor',
    'email',
    'order_preparing',
    'Siparişin hazırlanıyor · {siparis}',
    'Merhaba {ad},\n\n{siparis} numaralı siparişin özenle hazırlanıyor.',
  ],
  [
    'kargoda',
    'Kargoya verildi',
    'email',
    'order_shipped',
    'Siparişin yolda · {siparis}',
    'Merhaba {ad},\n\n{siparis} numaralı siparişin {kargo} ile yola çıktı. Takip numarası: {takip}\n{baglanti}',
  ],
  [
    'kargoda-sms',
    'Kargoya verildi (SMS)',
    'sms',
    'order_shipped',
    '',
    'MOSSO: {siparis} numaralı siparişin {kargo} ile yola çıktı. Takip: {takip}',
  ],
  [
    'teslim',
    'Teslim edildi',
    'email',
    'order_delivered',
    'Siparişin teslim edildi · {siparis}',
    'Merhaba {ad},\n\n{siparis} numaralı siparişin teslim edildi. Güle güle kullan.',
  ],
  [
    'iptal',
    'Sipariş iptali',
    'email',
    'order_cancelled',
    'İptal işlemin yapıldı · {siparis}',
    'Merhaba {ad},\n\n{siparis} numaralı siparişindeki iptal işlemi yapıldı. Ödeme alındıysa iadesi başlatıldı.',
  ],
  [
    'iade-alindi',
    'İade talebi alındı',
    'email',
    'return_requested',
    'İade talebini aldık · {siparis}',
    'Merhaba {ad},\n\n{siparis} numaralı siparişin için iade talebini aldık. Ürün bize ulaşınca inceleyip sana döneceğiz.',
  ],
  [
    'iade-durumu',
    'İade durumu',
    'email',
    'return_updated',
    'İade durumun değişti · {siparis}',
    'Merhaba {ad},\n\n{siparis} numaralı siparişinin iade durumu: {durum}.',
  ],
  [
    'ucret-iadesi',
    'Ücret iadesi yapıldı',
    'email',
    'refund_done',
    'Ücret iaden yapıldı · {siparis}',
    'Merhaba {ad},\n\n{siparis} numaralı siparişinin ücret iadesi yapıldı. Bankana göre hesabına geçmesi birkaç gün sürebilir.',
  ],
];
const draft = (title, parts) =>
  `TASLAK METİN. Yayımlanmadan önce hukuk uzmanı kontrolünden geçmelidir.\n\n${title}\n\n${parts.map((part, i) => `${i + 1}. ${part}`).join('\n')}`;
const texts = [
  [
    'notice',
    'KVKK aydınlatma metni',
    [
      'Veri sorumlusunun kimliği ve iletişim bilgileri: [şirket bilgileri eklenecek]',
      'İşlenen veriler: kimlik, iletişim, teslimat, sipariş, ödeme durumu ve izin verildiyse site içi hareketler',
      'İşleme amaçları ve hukuki sebepleri: sözleşmenin kurulması ve ifası, yasal yükümlülükler, izin verilen analizler',
      'Aktarım yapılan taraflar: kargo, ödeme, barındırma ve mesaj sağlayıcıları [liste tamamlanacak]',
      'Yurt dışına aktarım: veritabanı sunucusunun konumu ve dayanağı [uzman kontrolü]',
      'Saklama süreleri ve ilgili kişinin 11. maddedeki hakları',
      'Başvuru yolu: [adres ve e-posta eklenecek]',
    ],
  ],
  [
    'consent',
    'Analiz için açık rıza metni',
    [
      'Tıklama, favori ve sepet hareketlerinin sipariş bilgileriyle birlikte analiz edilmesi',
      'Rızanın isteğe bağlı olduğu ve alışverişi etkilemediği',
      'Rızanın istendiği an mağazadaki izin ekranından geri alınabildiği',
    ],
  ],
  [
    'marketing',
    'Ticari elektronik ileti izni',
    [
      'E-posta ve SMS için ayrı ayrı izin',
      'İletilerin konusu: kampanya ve yeni ürün duyuruları',
      'Ret hakkı ve İYS üzerinden ret imkânı',
    ],
  ],
  [
    'preinfo',
    'Ön bilgilendirme formu',
    [
      'Satıcı bilgileri',
      'Ürünün temel nitelikleri ve vergiler dahil toplam fiyatı',
      'Teslimat ve ödeme bilgileri',
      'Cayma hakkının süresi, kullanımı ve iade kargosu',
      'Şikâyet ve başvuru yolları',
    ],
  ],
  [
    'contract',
    'Mesafeli satış sözleşmesi',
    [
      'Taraflar ve konu',
      'Ürün, bedel ve ödeme',
      'Teslimat',
      'Cayma hakkı ve istisnaları',
      'Temerrüt ve uyuşmazlık çözümü',
    ],
  ],
  [
    'cookies',
    'Çerez politikası',
    [
      'Zorunlu çerezler: oturum',
      'Tarayıcı deposu: sepet ve izin tercihi',
      'İzinle çalışan ölçüm kayıtları ve geri alma yolu',
    ],
  ],
  [
    'returns',
    'İade ve cayma koşulları',
    [
      '14 günlük cayma süresi',
      'İade kargosu [güncel yönetmeliğe göre uzman kontrolü]',
      'Hijyen nedeniyle iade edilemeyen ürünler',
      'Ücret iadesinin süresi ve yöntemi',
    ],
  ],
];
const year = new Date().getFullYear();
const obligations = [
  [
    'KVKK',
    'Aydınlatma metnini tamamla ve yayımla',
    'Şirket bilgileri ve aktarım listesi eksik. Taslak Uyum sayfasında.',
    'https://www.kvkk.gov.tr',
    null,
    '',
    'expert',
  ],
  [
    'KVKK',
    'VERBİS kayıt yükümlülüğünü doğrula',
    'Çalışan sayısı ve yıllık bilanço toplamına göre istisna uygulanabilir. Diğer KVKK yükümlülükleri istisnada da sürer.',
    'https://www.kvkk.gov.tr/Icerik/8752/2025-yili-mali-bilanco-toplami-bakimindan-sicile-kayit-yukumlulugu-dogan-kurumlar-vergisi-mukellefi-tuzel-kisi-veri-sorumlularinin-verbis-kayit-suresi-hakkinda-kamuoyu-duyurusu',
    null,
    '',
    'expert',
  ],
  [
    'KVKK',
    'Yurt dışı veri aktarımını değerlendir',
    'Veritabanı yurt dışındaki bir bölgede barındırılıyorsa aktarım dayanağı gerekir.',
    'https://www.kvkk.gov.tr',
    null,
    '',
    'expert',
  ],
  [
    'ETBİS',
    'ETBİS kaydını yap',
    'e-Devlet üzerinden faaliyete başlamadan önce yapılır. Bilgi değişiklikleri 30 gün içinde bildirilir.',
    'https://ticaret.gov.tr/duyurular/elektronik-ticaret-bilgi-sistemine-etbis-kayit-ve-bildirim-esaslari',
    null,
    '',
    'expert',
  ],
  [
    'ETBİS',
    'Yıllık ETBİS istatistik bildirimi',
    'Önceki yılın bilgileri mart sonuna kadar bildirilir.',
    'https://ticaret.gov.tr/duyurular/elektronik-ticaret-bilgi-sistemine-etbis-kayit-ve-bildirim-esaslari',
    `${year + 1}-03-31`,
    'yearly',
    'expert',
  ],
  [
    'İYS',
    'İYS marka kaydı ve izin aktarımı',
    'Onay ve retler üç iş günü içinde İYS’ye işlenir. Kayıt tamamlanmadan kampanya mesajı gönderilmez.',
    'https://ticaret.gov.tr/ic-ticaret/ticari-elektronik-iletiler/ileti-yonetim-sistemi-iys',
    null,
    '',
    'integration',
  ],
  [
    'Mesafeli satış',
    'Sözleşme, ön bilgilendirme ve iade kargosu kuralını onaylat',
    'İade kargosunun kime ait olduğu konusunda 2025 ve 2026 değişiklikleri kontrol edilmeli.',
    'https://www.alomaliye.com/2025/05/24/mesafeli-sozlesmeler-yonetmeliginde-degisiklik-24-05-2025/',
    null,
    '',
    'expert',
  ],
  [
    'Vergi',
    'e-Fatura ve e-Arşiv geçişini mali müşavirle netleştir',
    'E-ticarette brüt satış sınırı ve geçiş tarihi kontrol edilmeli. Panel fatura kesmez.',
    'https://ebelge.gib.gov.tr',
    null,
    '',
    'integration',
  ],
  [
    'Vergi',
    'Ürünlerin KDV oranını doğrula',
    'Giyimde varsayılan oran yüzde 10 olarak ayarlı. Oran üründen ürüne değiştirilebilir.',
    'https://www.gib.gov.tr',
    null,
    '',
    'expert',
  ],
];

export async function ensureBase(db) {
  await ensureRoles(db);
  await db.tx(async (q) => {
    await q("select pg_advisory_xact_lock(hashtext('mosso-base'))");
    await q(
      `insert into warehouses (id, name) values ('merkez', 'Merkez depo') on conflict do nothing`,
    );
    for (const [key, value] of Object.entries({ ...settings, main_warehouse: { id: 'merkez' } }))
      await q('insert into settings (key, value) values ($1, $2::jsonb) on conflict do nothing', [
        key,
        json(value),
      ]);
    for (const [id, name, channel, event, subject, body] of templates)
      await q(
        `insert into message_templates (id, name, channel, kind, event, subject, body) values ($1, $2, $3, 'transactional', $4, $5, $6) on conflict do nothing`,
        [id, name, channel, event, subject, body],
      );
    for (const [kind, title, parts] of texts)
      await q(
        `insert into legal_texts (kind, version, title, body) select $1, 'taslak-1', $2, $3 where not exists (select 1 from legal_texts where kind = $1)`,
        [kind, title, draft(title, parts)],
      );
    if (!(await q('select 1 from obligations limit 1')).length)
      for (const row of obligations)
        await q(
          `insert into obligations (area, title, detail, source_url, due_on, repeats, needs) values ($1, $2, $3, $4, $5, $6, $7)`,
          row,
        );
    if ((await q('select 1 from products limit 1')).length) return;

    await addCatalogue(q, db.mode);
  });
}
