import {
  check,
  filters,
  kurus,
  like,
  list,
  need,
  one,
  oneOf,
  paging,
  text,
  today,
  whole,
} from './kit.mjs';
import { inOrder, moveStock } from './stock.mjs';

export const moveKinds = {
  opening: 'Açılış',
  purchase: 'Mal kabul',
  manual_in: 'Elle giriş',
  manual_out: 'Elle çıkış',
  reserve: 'Siparişe ayrıldı',
  release: 'Ayırma kaldırıldı',
  ship: 'Kargoya çıktı',
  return: 'İade girişi',
  return_damaged: 'Hasarlı iade',
  damaged: 'Hasarlı',
  lost: 'Kayıp',
  count: 'Sayım farkı',
  transfer_in: 'Transfer girişi',
  transfer_out: 'Transfer çıkışı',
};

/* Weighted pace: the last week reacts quickly, the last quarter keeps it steady. */
export function forecast(row, coverDays = 30) {
  const rate = (row.sold7 / 7) * 0.3 + (row.sold30 / 30) * 0.5 + (row.sold90 / 90) * 0.2;
  const available = row.on_hand - row.reserved;
  const daysLeft = rate > 0 ? Math.floor(available / rate) : null;
  const reorderAt = Math.ceil(rate * row.lead_days) + row.min_stock;
  const target = Math.ceil(rate * (row.lead_days + coverDays)) + row.min_stock;
  const coming = available + row.incoming;
  const suggest = coming < reorderAt ? Math.max(0, target - coming) : 0;
  let level = 'ok';
  if (available <= 0) level = 'out';
  else if (available <= row.min_stock) level = 'critical';
  else if (daysLeft !== null && daysLeft <= row.lead_days) level = 'low';
  else if (rate === 0 && available > 20) level = 'idle';
  return {
    available,
    rate: Math.round(rate * 100) / 100,
    days_left: daysLeft,
    runs_out: daysLeft !== null && daysLeft < 730 ? today(daysLeft) : null,
    suggest,
    level,
  };
}

export async function stockRows(q, warehouse = '') {
  const rows = await q(
    `with sold as (
       select variant_id,
         coalesce(sum(sold) filter (where placed_at > now() - interval '7 days'), 0)::int as sold7,
         coalesce(sum(sold) filter (where placed_at > now() - interval '30 days'), 0)::int as sold30,
         sum(sold)::int as sold90
       from sales_lines where placed_at > now() - interval '90 days' group by 1
     ), coming as (
       select l.variant_id, sum(l.qty - l.received - l.rejected)::int as incoming, min(o.due_on) as due
       from purchase_lines l join purchase_orders o on o.id = l.purchase_id
       where o.status in ('sent', 'partial') and ($1::text = '' or o.warehouse_id = $1) group by 1
     ), source as (
       select distinct on (x.product_id) x.product_id, s.lead_days, s.id as supplier_id, s.name as supplier
       from supplier_prices x join suppliers s on s.id = x.supplier_id
       where s.active order by x.product_id, x.at desc
     ), held as (
       select variant_id, sum(on_hand) as on_hand, sum(reserved) as reserved, sum(damaged) as damaged,
         string_agg(nullif(bin, ''), ', ') as bin
       from stock where $1::text = '' or warehouse_id = $1 group by 1
     )
     select v.id, v.product_id, p.name, p.category, coalesce(i.url, p.image) as image, p.price, v.color, v.color_hex, v.size,
       v.sku, v.barcode, v.min_stock, v.cost, v.desi, v.active,
       coalesce(held.on_hand, 0)::int as on_hand, coalesce(held.reserved, 0)::int as reserved,
       coalesce(held.damaged, 0)::int as damaged, coalesce(held.bin, '') as bin,
       coalesce(sold7, 0) as sold7, coalesce(sold30, 0) as sold30, coalesce(sold90, 0) as sold90,
       coalesce(incoming, 0) as incoming, coming.due,
       coalesce(source.lead_days, 14) as lead_days, source.supplier_id, source.supplier
     from variants v join products p on p.id = v.product_id
     left join product_images i on i.product_id = v.product_id and i.color = v.color and i.position = 1
     left join held on held.variant_id = v.id left join sold on sold.variant_id = v.id
     left join coming on coming.variant_id = v.id left join source on source.product_id = p.id
     where p.status <> 'archived' order by p.sort, p.name, v.color, v.id`,
    [warehouse],
  );
  return rows.map((row) => ({ ...row, ...forecast(row), value: row.on_hand * row.cost }));
}

/* kind: [label, sign on the shelf, sign on the damaged shelf] */
const manual = {
  manual_in: [1, 0],
  manual_out: [-1, 0],
  damaged: [-1, 1],
  lost: [-1, 0],
};

export const actions = {
  'stock.table': {
    need: 'stock.view',
    async run({ q, body }) {
      const rows = await stockRows(q, text(body.warehouse, 40));
      const warehouses = await q(
        'select * from warehouses order by active desc, sellable desc, name',
      );
      return { rows, warehouses };
    },
  },
  'stock.moves': {
    need: 'stock.view',
    async run({ q, body }) {
      const f = filters();
      if (body.variant) f.add('m.variant_id = ?', whole(body.variant, 'Ürün', 1));
      if (body.kind) f.add('m.kind = ?', body.kind);
      if (body.warehouse) f.add('m.warehouse_id = ?', body.warehouse);
      if (body.from) f.add('m.at >= ?::date', body.from);
      if (body.to) f.add('m.at < ?::date + 1', body.to);
      if (text(body.search))
        f.add(
          '(p.name ilike ? or v.sku ilike ? or m.ref ilike ? or m.note ilike ?)',
          ...Array(4).fill(like(body.search)),
        );
      const page = paging(body, { at: 'm.id' }, 'at');
      const rows = await q(
        `select m.*, p.name, v.color, v.size, v.sku, w.name as warehouse, s.name as staff,
           count(*) over ()::int as full_count
         from stock_moves m join variants v on v.id = m.variant_id
         join products p on p.id = v.product_id join warehouses w on w.id = m.warehouse_id
         left join staff s on s.id = m.staff_id ${f.sql} ${page.sql}`,
        f.params,
      );
      return { rows, total: rows[0]?.full_count || 0, kinds: moveKinds };
    },
  },
  'stock.adjust': {
    need: 'stock.edit',
    writes: true,
    async run({ q, body, staff, audit }) {
      const kind = oneOf(body.kind, [...Object.keys(manual), 'count', 'transfer'], 'İşlem');
      const items = list(body.items, 500);
      check(items.length, 'Ürün seç.');
      const note = need(body.note, 'Açıklama', 300);
      const warehouse = need(body.warehouse, 'Depo', 40);
      const target = kind === 'transfer' ? need(body.target, 'Hedef depo', 40) : '';
      check(target !== warehouse, 'Hedef depo farklı olmalı.');
      for (const item of inOrder(items, 'variant')) {
        const variant = whole(item.variant, 'Ürün', 1);
        const qty = whole(item.qty, 'Adet', kind === 'count' ? 0 : 1, 100000);
        const base = { variant, warehouse, note, staff: staff.id, ref: text(body.ref, 60) };
        if (kind === 'count') {
          const row = await one(
            q,
            'select on_hand from stock where variant_id = $1 and warehouse_id = $2 for update',
            [variant, warehouse],
          );
          const diff = qty - (row?.on_hand || 0);
          if (diff) await moveStock(q, { ...base, kind, onHand: diff });
        } else if (kind === 'transfer') {
          await moveStock(q, { ...base, kind: 'transfer_out', onHand: -qty });
          await moveStock(q, { ...base, warehouse: target, kind: 'transfer_in', onHand: qty });
        } else {
          const [shelf, damaged] = manual[kind];
          await moveStock(q, { ...base, kind, onHand: shelf * qty, damaged: damaged * qty });
        }
      }
      await audit('Stok hareketi', 'stock', kind, { count: items.length, note });
      return { count: items.length };
    },
  },
  'stock.card': {
    need: 'stock.edit',
    writes: true,
    async run({ q, body, audit }) {
      const ids = list(body.variants, 1000).map((id) => whole(id, 'Ürün', 1));
      check(ids.length, 'Ürün seç.');
      const given = (key) => body[key] !== undefined && body[key] !== '';
      const set = [],
        params = [ids];
      const add = (column, value) => {
        params.push(value);
        set.push(`${column} = $${params.length}`);
      };
      if (given('min_stock')) add('min_stock', whole(body.min_stock, 'Alt sınır', 0, 100000));
      if (given('cost')) add('cost', kurus(body.cost, 'Maliyet'));
      if (given('desi')) {
        const desi = Number(String(body.desi).replace(',', '.'));
        check(desi > 0 && desi < 1000, 'Desi geçerli değil.');
        add('desi', desi);
      }
      if (body.barcode !== undefined && ids.length === 1) {
        const barcode = text(body.barcode, 60) || null;
        const taken =
          barcode &&
          (await one(q, 'select 1 from variants where barcode = $1 and id <> $2', [
            barcode,
            ids[0],
          ]));
        check(!taken, 'Bu barkod başka bir üründe.');
        add('barcode', barcode);
      }
      if (set.length)
        await q(`update variants set ${set.join(', ')} where id = any($1::bigint[])`, params);
      if (given('bin'))
        await q(
          `insert into stock (variant_id, warehouse_id, bin)
           select x, $2, $3 from unnest($1::bigint[]) x
           on conflict (variant_id, warehouse_id) do update set bin = excluded.bin`,
          [ids, need(body.warehouse, 'Depo', 40), text(body.bin, 40)],
        );
      await audit('Stok kartı güncellendi', 'stock', String(ids[0]), {
        count: ids.length,
        fields: ['min_stock', 'cost', 'desi', 'barcode', 'bin'].filter(given),
      });
      return {};
    },
  },
  'stock.saveWarehouse': {
    need: 'stock.edit',
    writes: true,
    async run({ q, body, audit }) {
      const id = text(body.id, 40) || 'depo-' + Date.now().toString(36);
      const active = body.active !== false;
      if (!active)
        check(
          !(await one(
            q,
            'select 1 from stock where warehouse_id = $1 and (on_hand > 0 or damaged > 0) limit 1',
            [id],
          )),
          'İçinde stok olan depo kapatılamaz.',
        );
      await q(
        `insert into warehouses (id, name, sellable, active) values ($1, $2, $3, $4)
         on conflict (id) do update set name = $2, sellable = $3, active = $4`,
        [id, need(body.name, 'Depo adı', 80), body.sellable !== false, active],
      );
      await audit('Depo kaydedildi', 'warehouse', id);
      return { id };
    },
  },
  'stock.counts': {
    need: 'stock.view',
    run: async ({ q }) => ({
      rows: await q(
        `select c.*, w.name as warehouse, s.name as staff, count(l.variant_id)::int as lines,
           count(l.counted)::int as counted,
           coalesce(sum(abs(l.counted - l.expected)), 0)::int as difference
         from stock_counts c join warehouses w on w.id = c.warehouse_id
         left join staff s on s.id = c.staff_id left join stock_count_lines l on l.count_id = c.id
         group by c.id, w.name, s.name order by c.id desc limit 100`,
      ),
    }),
  },
  'stock.count': {
    need: 'stock.view',
    async run({ q, body }) {
      const id = whole(body.id, 'Sayım', 1);
      const head = await one(q, 'select * from stock_counts where id = $1', [id]);
      check(head, 'Sayım bulunamadı.', 404);
      const rows = await q(
        `select l.*, p.name, v.color, v.size, v.sku, v.barcode, coalesce(s.bin, '') as bin
         from stock_count_lines l join variants v on v.id = l.variant_id
         join products p on p.id = v.product_id
         left join stock s on s.variant_id = v.id and s.warehouse_id = $2
         where l.count_id = $1 order by s.bin, p.name, v.color, v.id`,
        [id, head.warehouse_id],
      );
      return { head, rows };
    },
  },
  'stock.startCount': {
    need: 'stock.edit',
    writes: true,
    async run({ q, body, staff, audit }) {
      const warehouse = need(body.warehouse, 'Depo', 40);
      const head = await one(
        q,
        `insert into stock_counts (warehouse_id, title, staff_id) values ($1, $2, $3) returning id`,
        [warehouse, need(body.title, 'Sayım adı', 120), staff.id],
      );
      const rows = await q(
        `insert into stock_count_lines (count_id, variant_id, expected)
         select $1, v.id, coalesce(s.on_hand, 0) from variants v join products p on p.id = v.product_id
         left join stock s on s.variant_id = v.id and s.warehouse_id = $2
         where p.status <> 'archived' and v.active and ($3::text = '' or p.category = $3)
         returning variant_id`,
        [head.id, warehouse, text(body.category, 80)],
      );
      check(rows.length, 'Bu seçimde sayılacak ürün yok.');
      await audit('Sayım başlatıldı', 'count', String(head.id), { count: rows.length });
      return { id: head.id };
    },
  },
  'stock.saveCount': {
    need: 'stock.edit',
    writes: true,
    async run({ q, body, audit, staff }) {
      const id = whole(body.id, 'Sayım', 1);
      const head = await one(q, 'select * from stock_counts where id = $1 for update', [id]);
      check(head?.status === 'open', 'Bu sayım kapanmış.', 409);
      for (const line of list(body.lines, 3000))
        await q(
          'update stock_count_lines set counted = $3 where count_id = $1 and variant_id = $2',
          [
            id,
            whole(line.variant, 'Ürün', 1),
            line.counted === null || line.counted === ''
              ? null
              : whole(line.counted, 'Sayılan', 0, 100000),
          ],
        );
      if (body.cancel) {
        await q(`update stock_counts set status = 'cancelled' where id = $1`, [id]);
        await audit('Sayım iptal edildi', 'count', String(id));
      } else if (body.apply) {
        // Sales continue during a count, so the difference is added to the quantity held right now.
        const rows = await q(
          `select variant_id, counted - expected as diff from stock_count_lines
           where count_id = $1 and counted <> expected order by variant_id`,
          [id],
        );
        for (const row of rows)
          await moveStock(q, {
            variant: row.variant_id,
            warehouse: head.warehouse_id,
            kind: 'count',
            onHand: row.diff,
            ref: `SAYIM-${id}`,
            note: head.title,
            staff: staff.id,
          });
        await q(`update stock_counts set status = 'applied', applied_at = now() where id = $1`, [
          id,
        ]);
        await audit('Sayım uygulandı', 'count', String(id), { changed: rows.length });
        return { changed: rows.length };
      }
      return {};
    },
  },
};
