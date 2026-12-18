import test from 'node:test';
import assert from 'node:assert/strict';
import { buildDailyTracker, collectedFromOrders } from '../src/lib/dailyTracker.js';

// Mirrors Momo Wala's live menu shape: display type "cheese" draws on stock "corn".
const menu = { items: [
  { id:'vs', cat:'Steamed', type:'veg',    stockKey:'veg',    pcsHalf:5, pcsFull:10, half:35, full:70 },
  { id:'ps', cat:'Steamed', type:'paneer', stockKey:'paneer', pcsHalf:5, pcsFull:10, half:45, full:90 },
  { id:'cs', cat:'Steamed', type:'cheese', stockKey:'corn',   pcsHalf:5, pcsFull:10, half:50, full:90 },
  { id:'vk', cat:'Kurkure', type:'veg',    stockKey:'veg',    pcsHalf:4, pcsFull:8,  half:50, full:90 },
  { id:'pk', cat:'Kurkure', type:'paneer', stockKey:'paneer', pcsHalf:4, pcsFull:8,  half:65, full:110 },
  { id:'va', cat:'Afghani', type:'veg',    stockKey:'veg',    pcsHalf:4, pcsFull:8,  half:60, full:110 },
  { id:'pa', cat:'Afghani', type:'paneer', stockKey:'paneer', pcsHalf:4, pcsFull:8,  half:70, full:120 },
  { id:'sn', cat:'Snacks',  type:'',       stockKey:null,     pcsHalf:1, pcsFull:1,  half:30, full:30 },
]};

const order = (items, payment='cash', total=0) => ({ items, payment, total });

test('matches the Momo Stall Daily Tracker arithmetic', () => {
  // Artifact example: veg 400→50, paneer 275→100; kurkure v20/p10, afghani v8/p5.
  const r = buildDailyTracker({
    menu,
    loading: { veg: 400, paneer: 275 },
    returns: { veg: 50,  paneer: 100 },
    orders: [order([
      { id:'vk', type:'half', qty:20 }, { id:'pk', type:'half', qty:10 },
      { id:'va', type:'half', qty:8  }, { id:'pa', type:'half', qty:5  },
    ])],
  });
  const steamVeg = r.rows.find(x => x.cat==='Steamed' && x.sk==='veg');
  const steamPan = r.rows.find(x => x.cat==='Steamed' && x.sk==='paneer');
  assert.equal(steamVeg.pieces, 238);               // 350 − 80 − 32
  assert.equal(steamVeg.plates.toFixed(1), '47.6'); // 238 / 5
  assert.equal(steamPan.pieces, 115);               // 175 − 40 − 20
  assert.equal(steamPan.plates, 23);
  assert.equal(r.revenue, 5181);                    // 1666+1035+1000+650+480+350
  assert.equal(r.plates.toFixed(1), '113.6');
});

test('a full plate counts as two half plates and double the pieces', () => {
  const r = buildDailyTracker({ menu, loading:{veg:100}, returns:{veg:100},
    orders:[order([{ id:'vk', type:'full', qty:1 }])] });
  const k = r.rows.find(x => x.cat==='Kurkure');
  assert.equal(k.plates, 2);
  assert.equal(k.pieces, 8);
  assert.equal(k.revenue, 100); // 2 half-plates × ₹50
});

test('cheese dishes reconcile against the corn stock item', () => {
  const r = buildDailyTracker({ menu, loading:{corn:100}, returns:{corn:20},
    orders:[order([{ id:'ck', type:'half', qty:1 }])] });  // unknown id ignored
  const steamCorn = r.rows.find(x => x.cat==='Steamed' && x.sk==='corn');
  assert.equal(steamCorn.pieces, 80);
  assert.equal(steamCorn.plates, 16);
  assert.equal(steamCorn.type, 'cheese');  // display name preserved
});

test('manual override replaces the order-derived count', () => {
  const r = buildDailyTracker({ menu, loading:{veg:200}, returns:{veg:0},
    orders:[order([{ id:'vk', type:'half', qty:5 }])],
    overrides:{ Kurkure:{ veg: 10 } } });
  const k = r.rows.find(x => x.cat==='Kurkure');
  assert.equal(k.plates, 10);
  assert.equal(k.source, 'manual');
  assert.equal(r.rows.find(x => x.cat==='Steamed').pieces, 160); // 200 − 40
});

test('non-piece snacks never consume momo stock', () => {
  const r = buildDailyTracker({ menu, loading:{veg:50}, returns:{veg:0},
    orders:[order([{ id:'sn', type:'half', qty:3 }])] });
  assert.equal(r.rows.find(x => x.cat==='Steamed').pieces, 50);
  assert.ok(!r.rows.some(x => x.cat==='Snacks'));
});

test('punching more than the stock allows is flagged, not hidden', () => {
  const r = buildDailyTracker({ menu, loading:{veg:40}, returns:{veg:0},
    orders:[order([{ id:'vk', type:'half', qty:20 }])] }); // 80 pcs from 40 loaded
  assert.ok(r.inconsistent);
  assert.ok(r.rows.find(x => x.cat==='Steamed').pieces < 0);
});

test('gap compares takings with expected revenue', () => {
  const base = { menu, loading:{veg:100}, returns:{veg:0}, orders:[] };
  assert.equal(buildDailyTracker({ ...base, collected: 700 }).status, 'ok');   // 20×35=700
  assert.equal(buildDailyTracker({ ...base, collected: 600 }).status, 'warn'); // gap 100
  assert.equal(buildDailyTracker({ ...base, collected: 100 }).status, 'bad');  // gap 600
  assert.equal(buildDailyTracker(base).gap, null);
});

test('takings count cash, UPI and both halves of a split', () => {
  assert.equal(collectedFromOrders([
    order([], 'cash', 100), order([], 'upi', 50),
    { payment:'split', total:90, split:{ cash:40, upi:50 } },
    order([], 'zomato', 999), order([], 'pending', 500),
  ]), 240);
});
