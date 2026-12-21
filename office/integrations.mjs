import { check } from './kit.mjs';

/* External services. Each one is either connected through environment variables or reported as not
   connected. Nothing here pretends to have sent, charged or declared anything. */
async function post(url, key, body) {
  const response = await fetch(url, {
    method: 'POST',
    headers: {
      'content-type': 'application/json',
      ...(key ? { authorization: `Bearer ${key}` } : {}),
    },
    body: JSON.stringify(body),
    signal: AbortSignal.timeout(15_000),
    redirect: 'error',
  });
  check(response.ok, `Sağlayıcı ${response.status} döndürdü.`);
  return response.json();
}
const endpoint = (env, name) => {
  const url = env[name];
  if (!url) return '';
  if (!/^https:\/\//.test(url)) throw new Error(`${name} https ile başlamalı.`);
  return url;
};

export function connect(env = process.env) {
  const mail = endpoint(env, 'EMAIL_ENDPOINT'),
    sms = endpoint(env, 'SMS_ENDPOINT'),
    iys = endpoint(env, 'IYS_ENDPOINT'),
    cargo = endpoint(env, 'CARRIER_ENDPOINT');
  return {
    channels: [mail && 'email', sms && 'sms'].filter(Boolean),
    /* Expects { reference } back. */
    send:
      mail || sms
        ? (message) => {
            const url = message.channel === 'sms' ? sms : mail;
            check(
              url,
              message.channel === 'sms'
                ? 'SMS sağlayıcısı bağlı değil.'
                : 'E-posta sağlayıcısı bağlı değil.',
            );
            return post(url, message.channel === 'sms' ? env.SMS_KEY : env.EMAIL_KEY, {
              id: message.id,
              to: message.target,
              subject: message.subject,
              body: message.body,
              kind: message.kind,
            });
          }
        : null,
    /* Expects { allowed } back. */
    iys: iys
      ? async (message) =>
          (await post(iys, env.IYS_KEY, { recipient: message.target, channel: message.channel }))
            .allowed === true
      : null,
    /* Expects { events: [{ status, at, place, note }] } back. */
    track: cargo
      ? (shipment) =>
          post(cargo, env.CARRIER_KEY, {
            carrier: shipment.carrier_id,
            tracking: shipment.tracking,
          })
      : null,
  };
}

export function integrationList(env = process.env) {
  const on = (name) => !!env[name];
  return [
    {
      id: 'payment',
      name: 'Ödeme (sanal POS)',
      connected: false,
      effect: 'Gerçek sipariş "Ödeme bekliyor" durumunda kalır. Havale elle kaydedilebilir.',
      need: 'iyzico, PayTR veya banka sanal POS sözleşmesi ve API anahtarları',
    },
    {
      id: 'invoice',
      name: 'e-Arşiv / e-Fatura',
      connected: false,
      effect: 'Panel fatura kesmez. Dışarıda kesilen faturanın numarası kaydedilir.',
      need: 'Özel entegratör hesabı, mali mühür veya e-imza',
    },
    {
      id: 'email',
      name: 'E-posta gönderimi',
      connected: on('EMAIL_ENDPOINT'),
      effect: 'Mesajlar kuyrukta bekler, gönderilmiş görünmez.',
      need: 'Sağlayıcı hesabı ve alan adı doğrulaması (EMAIL_ENDPOINT, EMAIL_KEY)',
    },
    {
      id: 'sms',
      name: 'SMS gönderimi',
      connected: on('SMS_ENDPOINT'),
      effect: 'Mesajlar kuyrukta bekler.',
      need: 'SMS sağlayıcısı ve onaylı başlık (SMS_ENDPOINT, SMS_KEY)',
    },
    {
      id: 'iys',
      name: 'İYS izin sorgusu',
      connected: on('IYS_ENDPOINT'),
      effect: 'Bağlanana kadar hiçbir kampanya mesajı gönderilmez.',
      need: 'İYS marka kaydı veya entegratör (IYS_ENDPOINT, IYS_KEY)',
    },
    {
      id: 'cargo',
      name: 'Kargo takibi',
      connected: on('CARRIER_ENDPOINT'),
      effect:
        'Takip numarası ve durum elle girilir. Etikette taşıyıcı barkodu yalnızca taşıyıcıdan gelirse basılır.',
      need: 'Kargo sözleşmesi ve API bilgileri (CARRIER_ENDPOINT, CARRIER_KEY)',
    },
    {
      id: 'accounting',
      name: 'Muhasebe programı',
      connected: false,
      effect: 'Satış, ödeme ve gider dökümü Excel veya CSV olarak alınır.',
      need: 'Kullanılan programın adı ve aktarım biçimi',
    },
  ];
}
