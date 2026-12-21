import { cartTotal, validateCart } from './cart.mjs';

export const paymentMethods = ['Kredi Kartı', 'iyzico', 'PayTR', 'GarantiPay'];
/** `fixed` carries the discount and cargo fee decided by the store server.
 * @param {{ discount?: number, fee?: number } | null} [fixed] */
export function previewTotals(rows, catalog, code = '', rate = 0, fixed = null) {
  const validRows = validateCart(rows, catalog);
  const subtotal = Math.round(cartTotal(validRows, catalog) * 100) / 100;
  const originalTotal =
    Math.round(
      validRows.reduce((sum, row) => {
        const product = catalog.find((p) => p.id === row.id);
        const originalPrice = Number.isFinite(product.oldPrice)
          ? Math.max(product.oldPrice, product.price)
          : product.price;
        return sum + originalPrice * row.quantity;
      }, 0) * 100,
    ) / 100;
  const productDiscount = Math.round((originalTotal - subtotal) * 100) / 100;
  const coupon =
    typeof code === 'string' &&
    (fixed ||
      code.trim().toUpperCase() === 'MOSSO10' ||
      (Number.isInteger(rate) && rate > 0 && rate <= 90))
      ? code.trim().toUpperCase()
      : '';
  const discount = fixed
    ? Math.min(subtotal, fixed.discount || 0)
    : coupon
      ? Math.round(subtotal * (coupon === 'MOSSO10' ? 10 : rate)) / 100
      : 0;
  const fee = fixed?.fee || 0;
  const total = Math.round((subtotal - discount + fee) * 100) / 100;
  // Demo only: catalog prices include VAT. Production rates belong to the server's tax model.
  const vatRate = 10;
  const netTotal = Math.round((total * 100) / (1 + vatRate / 100)) / 100;
  const vat = Math.round((total - netTotal) * 100) / 100;
  return {
    originalTotal,
    productDiscount,
    subtotal,
    coupon,
    discount,
    ...(fee ? { fee } : {}),
    total,
    vatRate,
    netTotal,
    vat,
  };
}
