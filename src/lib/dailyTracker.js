// Daily loading/return tracker.
//
// The cart carries raw momo pieces, sells them as plates across several prepared
// categories, and returns what is left. Every non-steam category's plate count is
// derived from the day's punched orders (staff punch everything), which leaves the
// steam count as the residual:
//
//   sold pieces      = loaded − returned
//   steam pieces     = sold pieces − pieces used by every other category
//   steam half-plates = steam pieces ÷ pieces-per-half-plate
//
// Anything sold but never punched therefore lands in steam and shows up as a
// revenue gap, which is exactly the leakage the tracker exists to surface.
// Prices and pieces-per-plate are read from the live menu, never hardcoded.

export const RESIDUAL_CAT = 'Steamed';

const num = (v) => { const n = Number(v); return Number.isFinite(n) ? n : 0; };

// Index the menu's momo items by id, and collect the category/type grid.
export function menuIndex(menu) {
  const byId = new Map(); const cats = new Map(); const types = new Set();
  for (const it of menu?.items || []) {
    if (!it?.id || !it?.cat) continue;
    const pcsHalf = num(it.pcsHalf);
    if (pcsHalf <= 0) continue;              // snacks and non-piece items sit out
    // Group by the stock item the dish draws from, NOT the display type: the
    // menu calls it "cheese" while the stock item is "corn".
    const type = it.type || '';
    const sk = it.stockKey || type;
    if (!sk) continue;
    byId.set(it.id, { cat: it.cat, sk, type, pcsHalf, pcsFull: num(it.pcsFull) || pcsHalf * 2, half: num(it.half), full: num(it.full) });
    if (!cats.has(it.cat)) cats.set(it.cat, new Map());
    cats.get(it.cat).set(sk, { pcsHalf, half: num(it.half), type });
    types.add(sk);
  }
  return { byId, cats, types: [...types] };
}

// Half-plate equivalents and pieces per category/type, from punched orders.
// A full plate counts as two half-plates and consumes pcsFull pieces.
export function platesFromOrders(orders, idx) {
  const out = {};
  for (const o of orders || []) {
    for (const line of o?.items || []) {
      const m = idx.byId.get(line?.id);
      if (!m) continue;
      const qty = num(line.qty) || 1;
      const isHalf = line.type === 'half';
      const plates = qty * (isHalf ? 1 : 2);
      const pieces = qty * (isHalf ? m.pcsHalf : m.pcsFull);
      out[m.cat] ||= {};
      out[m.cat][m.sk] ||= { plates: 0, pieces: 0 };
      out[m.cat][m.sk].plates += plates;
      out[m.cat][m.sk].pieces += pieces;
    }
  }
  return out;
}

// Build the day's reconciliation.
//   loading / returns : { stockKey: pieces }   — stockKey maps to a menu type
//   overrides         : { cat: { type: halfPlates } } — manual correction
export function buildDailyTracker({ menu, loading = {}, returns = {}, orders = [], overrides = {}, collected = null, residualCat = RESIDUAL_CAT }) {
  const idx = menuIndex(menu);
  const fromOrders = platesFromOrders(orders, idx);
  const rows = []; let revenue = 0; let platesTotal = 0;
  const unexplained = {};

  // Pieces sold per stock type = loaded − returned.
  const soldPieces = {};
  for (const key of new Set([...Object.keys(loading), ...Object.keys(returns)])) {
    if (key === 'consumables') continue;
    soldPieces[key] = num(loading[key]) - num(returns[key]);
  }

  const catNames = [...idx.cats.keys()];
  const residual = idx.cats.has(residualCat) ? residualCat : catNames[0];

  // Non-residual categories first — counted, not derived.
  for (const cat of catNames) {
    if (cat === residual) continue;
    for (const [sk, def] of idx.cats.get(cat)) {
      const manual = overrides?.[cat]?.[sk];
      const plates = manual === undefined || manual === null || manual === ''
        ? num(fromOrders[cat]?.[sk]?.plates)
        : num(manual);
      if (plates <= 0) continue;
      const pieces = plates * def.pcsHalf;
      const rev = plates * def.half;
      rows.push({ cat, sk, type: def.type, plates, pieces, revenue: rev, source: manual == null || manual === '' ? 'orders' : 'manual' });
      revenue += rev; platesTotal += plates;
      unexplained[sk] = num(unexplained[sk]) + pieces;
    }
  }

  // Residual category — whatever pieces are left over.
  for (const [sk, def] of idx.cats.get(residual) || []) {
    const left = num(soldPieces[sk]) - num(unexplained[sk]);
    if (left === 0 && !(sk in soldPieces)) continue;
    const plates = def.pcsHalf ? left / def.pcsHalf : 0;
    const rev = plates * def.half;
    rows.push({ cat: residual, sk, type: def.type, plates, pieces: left, revenue: rev, source: 'residual', negative: left < 0 });
    revenue += rev; platesTotal += plates;
  }

  rows.sort((a, b) => a.cat === b.cat ? a.sk.localeCompare(b.sk) : catNames.indexOf(a.cat) - catNames.indexOf(b.cat));

  // Average realised price per type, and overall.
  const byType = {};
  for (const r of rows) {
    byType[r.sk] ||= { plates: 0, revenue: 0 };
    byType[r.sk].plates += r.plates; byType[r.sk].revenue += r.revenue;
  }

  const gap = collected == null ? null : revenue - num(collected);
  return {
    rows, revenue, plates: platesTotal, soldPieces, byType, residual,
    collected: collected == null ? null : num(collected),
    gap,
    status: gap == null ? 'none' : gap <= 0 ? 'ok' : gap <= 200 ? 'warn' : 'bad',
    // A negative residual means more was punched than the stock movement allows —
    // usually a miscounted return or a load recorded after selling started.
    inconsistent: rows.some((r) => r.negative),
  };
}

// Cash + UPI actually taken for a day's paid orders (aggregator payouts excluded).
export function collectedFromOrders(orders) {
  let total = 0;
  for (const o of orders || []) {
    if (o?.payment === 'cash' || o?.payment === 'upi') total += num(o.total);
    else if (o?.payment === 'split') total += num(o.split?.cash) + num(o.split?.upi);
  }
  return total;
}
