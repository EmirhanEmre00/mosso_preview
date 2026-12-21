import { check, one } from './kit.mjs';

/* The only place that changes stock. Every change locks the row, writes the ledger and relies on
   database constraints to refuse negative or oversold quantities. */
export async function moveStock(q, change) {
  const { variant, warehouse, kind, onHand = 0, reserved = 0, damaged = 0 } = change;
  await q(`insert into stock (variant_id, warehouse_id) values ($1, $2) on conflict do nothing`, [
    variant,
    warehouse,
  ]);
  const row = await one(
    q,
    `select s.on_hand, s.reserved, s.damaged, v.sku, p.name, v.color, v.size, v.cost
       from stock s join variants v on v.id = s.variant_id join products p on p.id = v.product_id
      where s.variant_id = $1 and s.warehouse_id = $2 for update of s`,
    [variant, warehouse],
  );
  const next = {
    onHand: row.on_hand + onHand,
    reserved: row.reserved + reserved,
    damaged: row.damaged + damaged,
  };
  const label = `${row.name} · ${row.color} · ${row.size}`;
  check(next.reserved >= 0 && next.damaged >= 0, `Stok kaydı uyuşmuyor: ${label}`);
  check(
    next.onHand >= next.reserved && next.onHand >= 0,
    `Yeterli stok yok: ${label}. Satılabilir ${row.on_hand - row.reserved}.`,
    409,
  );
  await q(
    `update stock set on_hand = $3, reserved = $4, damaged = $5
      where variant_id = $1 and warehouse_id = $2`,
    [variant, warehouse, next.onHand, next.reserved, next.damaged],
  );
  await q(
    `insert into stock_moves (variant_id, warehouse_id, kind, on_hand_delta, reserved_delta,
       damaged_delta, on_hand_after, reserved_after, unit_cost, ref, note, staff_id)
     values ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12)`,
    [
      variant,
      warehouse,
      kind,
      onHand,
      reserved,
      damaged,
      next.onHand,
      next.reserved,
      change.cost ?? row.cost,
      change.ref || null,
      change.note || null,
      change.staff || null,
    ],
  );
  return next;
}

/* Locking rows in one fixed order keeps two orders for the same items from blocking each other. */
export const inOrder = (rows, key) => [...rows].sort((a, b) => a[key] - b[key]);
