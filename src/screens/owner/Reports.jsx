import { DailyProfit } from '../../components/DailyProfit';
import { DailyTrackerReport } from '../../components/DailyTrackerReport';
import { recordedAverageOrder } from '../../lib/reportMetrics';
import { useState } from 'react';
import { TrendingUp, Plus, Check, Clock, IndianRupee, Trash2, Edit3, ChevronDown, ChevronRight } from 'lucide-react';

import { TODAY, WARE_TYPES, brand, partnerColors as colors, cashPart, upiPart, dayCloseWare, editInput, editLabel, isOnline, isPaid, istDateLabel, localDate, menuFor, vendorEnabledFor } from '../../core';

import { EditModalShell, ErrorBoundary, MetricCard, SectionHeader } from '../../components/shared';

const EXPENSE_CATEGORIES = ['Frozen momo stock', 'Vegetables / paneer', 'Oil & consumables', 'Gas / fuel', 'Packaging', 'Rent / pitch', 'Other'];
// Inclusive start date (YYYY-MM-DD, IST) for a period. Derived from the IST
// calendar date so week/month boundaries are correct regardless of device zone.

function periodStart(period) {
  const today = localDate(); // IST YYYY-MM-DD
  if (period === 'today') return today;
  const [y, m, dd] = today.split('-').map(Number);
  const d = new Date(Date.UTC(y, m - 1, dd)); // anchor on that calendar date
  if (period === 'week') { const day = (d.getUTCDay() + 6) % 7; d.setUTCDate(d.getUTCDate() - day); } // Monday
  else if (period === 'month') { d.setUTCDate(1); }
  return d.toISOString().split('T')[0];
}

// Aggregate sold pieces from a set of paid orders against the cart's menu.
// Returns pieces per stock category (veg/paneer/corn) and a per-item breakdown
// (portions sold + pieces), sorted by portions sold descending.

function soldBreakdown(orders, menuItems) {
  const byCat = {};   // stockKey -> pieces
  const byItem = {};  // key -> { name, qty, pieces }
  (orders || []).forEach(o => (o.items || []).forEach(it => {
    const m = menuItems.find(x => x.id === it.id);
    if (!m) { // lassi / add-ons (no piece count)
      const k = 'x:' + it.id;
      byItem[k] = byItem[k] || { name: it.name, qty: 0, pieces: 0 };
      byItem[k].qty += it.qty;
      return;
    }
    const pcs = (it.type === 'half' ? m.pcsHalf : m.pcsFull) * it.qty;
    if (m.stockKey) byCat[m.stockKey] = (byCat[m.stockKey] || 0) + pcs;
    byItem[m.id] = byItem[m.id] || { name: m.name, qty: 0, pieces: 0 };
    byItem[m.id].qty += it.qty;
    byItem[m.id].pieces += pcs;
  }));
  const items = Object.values(byItem).sort((a, b) => b.qty - a.qty || b.pieces - a.pieces);
  return { byCat, items };
}

// Net stock discrepancy (pieces) for a day-close — prefers the generic stock
// array; falls back to the legacy veg/paneer/corn diffs for old records.

function dayCloseStockRows(d) {
  // '_'-prefixed rows are the ware audit ('_ware:*'), not momo stock — keep
  // them out of the stock-gap math (read them via dayCloseWare instead).
  if (Array.isArray(d.stock)) return d.stock.filter(r => !String(r.key).startsWith('_'));
  return [
    d.vegDiff != null ? { label: 'Veg', diff: d.vegDiff } : null,
    d.paneerDiff != null ? { label: 'Paneer', diff: d.paneerDiff } : null,
    d.cornDiff != null ? { label: 'Corn', diff: d.cornDiff } : null,
  ].filter(Boolean);
}

const dayCloseStockDiff = (d) => dayCloseStockRows(d).reduce((s, x) => s + (x.diff || 0), 0);
// "+50" / "−50" / "✓" with a colour; negative = short/missing.

const fmtDiff = (n) => n === 0 ? '✓ matched' : `${n > 0 ? '+' : '−'}${Math.abs(n)}`;

const diffColor = (n) => n === 0 ? '#0F7B0F' : (n < 0 ? '#C81E1E' : '#B5460B');


// Simple responsive bar chart for the earnings trend (no chart lib — matches the
// app's flat style). Tallest bar is accented; values render in ₹k above.
function EarningsChart({ data }) {
  const max = Math.max(1, ...data.map(d => d.value));
  const H = 100; // bar height budget — leaves headroom above so the tallest
  const fmt = (v) => v >= 1000 ? (Math.round(v / 100) / 10) + 'k' : (v || '');
  return (
    // paddingTop + generous height guarantee the top value label never clips the
    // card header (the tallest bar's ₹ label was getting cut off).
    <div style={{ display: 'flex', alignItems: 'flex-end', gap: data.length > 10 ? 4 : 8, height: H + 52, paddingTop: 6, overflowX: 'auto', overflowY: 'hidden' }}>
      {data.map((d, i) => {
        const h = d.value > 0 ? Math.max(3, Math.round(d.value / max * H)) : 2;
        const top = d.value === max && d.value > 0;
        return (
          <div key={i} style={{ flex: '1 0 auto', minWidth: data.length > 10 ? 18 : 32, display: 'flex', flexDirection: 'column', alignItems: 'center', gap: 3 }}>
            <div style={{ fontSize: 9, color: colors.muted, fontWeight: 700, height: 13, whiteSpace: 'nowrap' }}>{fmt(d.value)}</div>
            <div style={{ width: '100%', maxWidth: 30, height: h, background: top ? colors.accent : (d.value > 0 ? colors.ink : '#E8E5DC'), borderRadius: 5 }} />
            <div style={{ fontSize: 9, color: colors.muted, fontWeight: 600, whiteSpace: 'nowrap' }}>{d.label}</div>
            {d.sub && <div style={{ fontSize: 8, color: colors.muted }}>{d.sub}</div>}
          </div>
        );
      })}
    </div>
  );
}

function Reports({ state, updateState, cartId, initialView='revenue' }) {
  const [view, setView] = useState(initialView);
  const [chartMode, setChartMode] = useState('daily'); // earnings chart: daily | weekly | monthly
  const [period, setPeriod] = useState('today');
  const [pickedDate, setPickedDate] = useState(TODAY); // for the single-day view
  const [expMonth, setExpMonth] = useState(TODAY.slice(0, 7)); // YYYY-MM for the expense tab
  const [showExpense, setShowExpense] = useState(false);
  const [editExpenseItem, setEditExpenseItem] = useState(null); // expense being edited
  const [showAllItems, setShowAllItems] = useState(false);
  const [delExpense, setDelExpense] = useState(null); // expense pending delete-confirm
  const [payoutYear, setPayoutYear] = useState(TODAY.slice(0, 4)); // year filter for the payout ledger
  const [openMonths, setOpenMonths] = useState({}); // YYYY-MM -> bool; current month opens by default
  const menu = menuFor(state, cartId);
  // Inclusive date range for the chosen view. 'day' is a single picked date.
  const from = period === 'day' ? pickedDate : periodStart(period);
  const to = period === 'day' ? pickedDate : TODAY;
  const inRange = (d) => d >= from && d <= to;

  const orders = state.orders.filter(o => o.cartId === cartId && isPaid(o) && inRange(o.date));
  const expenses = (state.expenses || []).filter(e => e.cartId === cartId && inRange(e.date));
  const wastage = (state.wastageLogs || []).filter(w => w.cartId === cartId && inRange(w.date));

  // Reconciliation roll-up + revenue basis. Money "of record" is what the owner
  // counted at day-close (cash box + PhonePe); days not yet closed fall back to
  // live system order totals. So a closed day reflects actual money collected.
  const closes = state.dayCloseLogs.filter(d => d.cartId === cartId);
  const periodCloses = closes.filter(d => inRange(d.date));
  const closedDates = new Set(periodCloses.map(d => d.date));
  const cashGap = periodCloses.reduce((s, d) => s + (d.cashDiff || 0), 0);
  const upiGap = periodCloses.reduce((s, d) => s + (d.upiDiff || 0), 0);
  const stockGap = periodCloses.reduce((s, d) => s + dayCloseStockDiff(d), 0);
  // Ware audit roll-up: per-type counted-vs-expected gap across the period's
  // audited closes (6" plates for half momos, 7" for full, glasses for drinks).
  const wareCloseRows = periodCloses.flatMap(dayCloseWare);
  const wareGaps = WARE_TYPES
    .map(w => ({ ...w, gap: wareCloseRows.filter(r => r.key === `_ware:${w.key}`).reduce((s, r) => s + (r.diff || 0), 0), audited: wareCloseRows.some(r => r.key === `_ware:${w.key}`) }))
    .filter(w => w.audited);

  // Closed days → counted money; open days (incl. today) → live system orders.
  const openOrders = orders.filter(o => !closedDates.has(o.date));
  const openCash = openOrders.reduce((s, o) => s + cashPart(o), 0);
  const openUpi = openOrders.reduce((s, o) => s + upiPart(o), 0);
  const closedCash = periodCloses.reduce((s, d) => s + (d.physicalCash || 0), 0);
  const closedUpi = periodCloses.reduce((s, d) => s + (d.phonePeAmount || 0), 0);
  const cash = openCash + closedCash;
  const upi = openUpi + closedUpi;
  // Aggregator sales come straight from orders for the WHOLE period (open and
  // closed days alike) — the platform pays weekly, so this money never appears
  // in the counted cash/PhonePe that closed days use above.
  const online = orders.filter(isOnline).reduce((s, o) => s + o.total, 0);
  const zomatoOrders = orders.filter(o => o.payment === 'zomato');
  const swiggyOrders = orders.filter(o => o.payment === 'swiggy');
  // ── Weekly Zomato/Swiggy payout ledger ──────────────────────────────────
  // Every online order rolled into its ISO week (Mon–Sun), independent of the
  // period toggle. Grouped by month + bounded by a year filter so the list
  // stays a constant height no matter how much history accrues. Each week can
  // be ticked off ('received') as its weekly platform payout is matched.
  const onlineAll = state.orders.filter(o => o.cartId === cartId && isOnline(o));
  const weekMap = {};
  onlineAll.forEach(o => {
    const [y, m, dd] = o.date.split('-').map(Number);
    const dt = new Date(Date.UTC(y, m - 1, dd));
    dt.setUTCDate(dt.getUTCDate() - ((dt.getUTCDay() + 6) % 7)); // back to Monday
    const ws = dt.toISOString().split('T')[0];
    const w = weekMap[ws] || { start: ws, zomato: 0, swiggy: 0, count: 0 };
    if (o.payment === 'zomato') w.zomato += o.total; else w.swiggy += o.total;
    w.count += 1;
    weekMap[ws] = w;
  });
  const weekEndOf = (ws) => { const [y, m, dd] = ws.split('-').map(Number); const dt = new Date(Date.UTC(y, m - 1, dd + 6)); return dt.toISOString().split('T')[0]; };
  const weekId = (ws) => parseInt(ws.replaceAll('-', ''), 10);
  const thisWeekStart = periodStart('week');
  const receivedById = new Map((state.payoutMarks || []).filter(m => m.cartId === cartId).map(m => [m.id, !!m.received]));
  const weekStatus = (ws) => ws === thisWeekStart ? 'progress' : (receivedById.get(weekId(ws)) ? 'received' : 'pending');
  const togglePayout = async (ws) => {
    const id = weekId(ws);
    const mark = { id, cartId, weekStart: ws, received: !(receivedById.get(id) === true), updatedAt: new Date().toISOString() };
    (await updateState(prev => ({ ...prev, payoutMarks: [...(prev.payoutMarks || []).filter(m => m.id !== id), mark] })));
  };
  // Years that actually have online sales (newest first), for the filter.
  const payoutYears = [...new Set(Object.keys(weekMap).map(ws => ws.slice(0, 4)))].sort().reverse();
  // Weeks in the selected year → grouped into months (newest first).
  const yearWeeks = Object.values(weekMap).filter(w => w.start.slice(0, 4) === payoutYear);
  const monthMap = {};
  yearWeeks.forEach(w => {
    const mk = w.start.slice(0, 7);
    const g = monthMap[mk] || { key: mk, weeks: [], zomato: 0, swiggy: 0 };
    g.weeks.push(w); g.zomato += w.zomato; g.swiggy += w.swiggy;
    monthMap[mk] = g;
  });
  const payoutMonths = Object.values(monthMap)
    .map(g => ({ ...g, weeks: g.weeks.sort((a, b) => b.start.localeCompare(a.start)) }))
    .sort((a, b) => b.key.localeCompare(a.key));
  const currentMonthKey = TODAY.slice(0, 7);
  // Finalised (not in-progress) weeks still awaiting a payout match, this year.
  const pendingWeeks = yearWeeks.filter(w => weekStatus(w.start) === 'pending');
  const pendingTotal = pendingWeeks.reduce((s, w) => s + w.zomato + w.swiggy, 0);
  // Headline SALES is in-hand money only (cash + UPI). Aggregator sales are shown
  // separately below since the platform pays out weekly, not into the cash box.
  const revenue = cash + upi;
  // Price each ware type's shortfall at its own average line price this period
  // (half-portion price for 6" plates, full for 7", drink price for glasses) —
  // a shortfall ≈ servings that were never punched (possible leakage).
  const unitAvg = (match) => {
    let amt = 0, n = 0;
    orders.forEach(o => (o.items || []).forEach(it => { if (match(it)) { amt += it.price * it.qty; n += it.qty; } }));
    return n > 0 ? amt / n : 0;
  };
  const isMomoLine = (it) => (menu.items || []).some(m => m.id === it.id);
  const isDrinkLine = (it) => (menu.lassi || []).some(l => l.id === it.id);
  const wareUnitAvg = {
    plate_s: unitAvg(it => isMomoLine(it) && it.type === 'half'),
    plate_l: unitAvg(it => isMomoLine(it) && it.type !== 'half'),
    glass: unitAvg(isDrinkLine),
  };
  const missingWare = wareGaps.filter(w => w.gap < 0).map(w => ({ ...w, missing: -w.gap }));
  const estLeakage = Math.round(missingWare.reduce((s, w) => s + w.missing * (wareUnitAvg[w.key] || 0), 0));
  const ordersCount = openOrders.length + periodCloses.reduce((s, d) => s + (d.totalOrders || 0), 0);
  const spend = expenses.reduce((s, e) => s + e.amount, 0);
  const wasted = wastage.reduce((s, w) => s + w.qty, 0);
  const net = revenue - spend;

  // Complete daily history: reconciled days show counted money; days that had
  // sales but were never reconciled fall back to system totals (so a forgotten
  // day-close is never lost from history/reporting).
  const menuItemsForHist = menu.items || [];
  const sysByDate = {};
  state.orders.filter(o => o.cartId === cartId && isPaid(o)).forEach(o => {
    const e = sysByDate[o.date] || { date: o.date, revenue: 0, orders: 0, pieces: 0 };
    e.revenue += isOnline(o) ? 0 : o.total; e.orders += 1; // revenue in-hand only; online excluded
    (o.items || []).forEach(it => { const m = menuItemsForHist.find(x => x.id === it.id); if (m && m.stockKey) e.pieces += (it.type === 'half' ? m.pcsHalf : m.pcsFull) * it.qty; });
    sysByDate[o.date] = e;
  });
  const closeByDate = Object.fromEntries(closes.map(d => [d.date, d]));
  const historyDates = [...new Set([...Object.keys(sysByDate), ...Object.keys(closeByDate)])]
    .filter(d => period === 'today' || period === 'day' ? inRange(d) : d >= from)
    .sort().reverse().slice(0, 31);

  // ── Earnings chart series (in-hand revenue) ──────────────────────────────
  // Closed days use the money counted at day-close; open days use live orders.
  const dayRevenue = (d) => { const c = closeByDate[d]; return c ? ((c.physicalCash || 0) + (c.phonePeAmount || 0)) : (sysByDate[d]?.revenue || 0); };
  const shiftD = (d, n) => { const [y, m, dd] = d.split('-').map(Number); return new Date(Date.UTC(y, m - 1, dd + n)).toISOString().slice(0, 10); };
  const dailySeries = [...Array(14)].map((_, i) => shiftD(TODAY, -(13 - i))).map(d => ({ label: istDateLabel(d, { day: 'numeric' }), sub: istDateLabel(d, { weekday: 'short' }).slice(0, 2), value: dayRevenue(d) }));
  const weeklySeries = [...Array(8)].map((_, i) => {
    const monday = shiftD(TODAY, -(((new Date(TODAY + 'T00:00:00Z').getUTCDay() + 6) % 7) + (7 - i) * 7));
    const value = [...Array(7)].reduce((s, _2, k) => s + dayRevenue(shiftD(monday, k)), 0);
    return { label: istDateLabel(monday, { day: 'numeric', month: 'short' }), value };
  });
  const monthlySeries = [...Array(6)].map((_, i) => {
    const [y, m] = TODAY.split('-').map(Number);
    const dt = new Date(Date.UTC(y, m - 1 - (5 - i), 1));
    const mk = dt.toISOString().slice(0, 7);
    const value = Object.keys(sysByDate).concat(Object.keys(closeByDate)).filter((v, idx, a) => a.indexOf(v) === idx).filter(d => d.slice(0, 7) === mk).reduce((s, d) => s + dayRevenue(d), 0);
    return { label: istDateLabel(mk + '-01', { month: 'short' }), value };
  });
  const chartSeries = chartMode === 'weekly' ? weeklySeries : chartMode === 'monthly' ? monthlySeries : dailySeries;

  // ── KPI dashboard: this period vs the immediately-preceding equal window ──
  const daysIn = (a, b) => { let n = 0, d = a; while (d <= b) { n++; d = shiftD(d, 1); } return n; };
  const periodLen = daysIn(from, to);
  const prevTo = shiftD(from, -1);
  const prevFrom = shiftD(prevTo, -(periodLen - 1));
  const rangeRev = (a, b) => { let s = 0, d = a; while (d <= b) { s += dayRevenue(d); d = shiftD(d, 1); } return s; };
  const prevRevenue = rangeRev(prevFrom, prevTo);
  const prevOrders = state.orders.filter(o => o.cartId === cartId && o.date >= prevFrom && o.date <= prevTo && isPaid(o)).length;
  const prevSpend = (state.expenses || []).filter(e => e.cartId === cartId && e.date >= prevFrom && e.date <= prevTo).reduce((s, e) => s + e.amount, 0);
  const prevNet = prevRevenue - prevSpend;
  const counterOrders=orders.filter(o=>!isOnline(o));
  const avgOrder = recordedAverageOrder(counterOrders);
  const priorCounterOrders=state.orders.filter(o=>o.cartId===cartId&&o.date>=prevFrom&&o.date<=prevTo&&isPaid(o)&&!isOnline(o));
  const prevAvg=recordedAverageOrder(priorCounterOrders);
  const pct = (c, p) => p > 0 ? Math.round(((c - p) / p) * 100) : null;
  const payTotal = cash + upi + online;
  const pmix = payTotal > 0 ? { cash: Math.round(cash / payTotal * 100), upi: Math.round(upi / payTotal * 100), online: Math.round(online / payTotal * 100) } : { cash: 0, upi: 0, online: 0 };
  const itemRev = {};
  orders.forEach(o => (o.items || []).forEach(it => { itemRev[it.name] = (itemRev[it.name] || 0) + it.price * it.qty; }));
  const topSellers = Object.entries(itemRev).map(([name, rev]) => ({ name, rev })).sort((a, b) => b.rev - a.rev).slice(0, 5);
  const maxItemRev = topSellers[0]?.rev || 1;

  // Sold pieces by category + top-selling items for the chosen period.
  const { byCat, items: soldItems } = soldBreakdown(orders, menu.items || []);
  const catRows = (menu.stockTypes || []).map(st => ({ key: st.key, label: st.label, pcs: byCat[st.key] || 0 }));
  const maxQty = soldItems[0]?.qty || 1;
  const shownItems = showAllItems ? soldItems : soldItems.slice(0, 5);

  const addExpense = async (category, amount, note, date = TODAY, fund = 'cart') => {
    const e = { id: Date.now(), cartId, date: date || TODAY, category, amount, note, fund };
    if (!(await updateState({ expenses: [...(state.expenses || []), e] }))) return;
    setShowExpense(false);
  };
  const removeExpense = async (id) => { if (!(await updateState({ expenses: state.expenses.filter(e => e.id !== id) }))) return; setDelExpense(null); };
  const updateExpense = async (id, category, amount, note, date = TODAY, fund = 'cart') => {
    if (!(await updateState({ expenses: state.expenses.map(e => e.id === id ? { ...e, category, amount, note, date: date || TODAY, fund } : e) }))) return;
    setEditExpenseItem(null);
  };

  // Expense sub-tab: every expense in the picked month, grouped by its logged
  // date (newest first). Older entries carry under whatever date they were saved.
  const monthExpenses = (state.expenses || []).filter(e => e.cartId === cartId && (e.date || '').startsWith(expMonth));
  const monthTotal = monthExpenses.reduce((s, e) => s + e.amount, 0);
  const expByDate = {};
  monthExpenses.forEach(e => { (expByDate[e.date] = expByDate[e.date] || []).push(e); });
  const expDates = Object.keys(expByDate).sort().reverse();
  const monthLabel = istDateLabel(expMonth + '-01', { month: 'long', year: 'numeric' });
  // Funding-source split: 'personal' = borrowed from the owner's Axis account,
  // 'cart' (or unset legacy) = paid from cart earnings (Kotak/UPI).
  const axisMonth = monthExpenses.filter(e => e.fund === 'personal').reduce((s, e) => s + e.amount, 0);
  const cartMonth = monthTotal - axisMonth;
  const axisAllTime = (state.expenses || []).filter(e => e.cartId === cartId && e.fund === 'personal').reduce((s, e) => s + e.amount, 0);

  const label = period === 'day'
    ? (pickedDate === TODAY ? 'Today' : istDateLabel(pickedDate, { weekday: 'short', day: 'numeric', month: 'short' }))
    : { today: 'Today', week: 'This week', month: 'This month' }[period];

  return (
    <div>
      <SectionHeader title="Reports" subtitle="Performance & financial records" />

      {/* Earnings | Expenses sub-tabs */}
      <div style={{ display: 'flex', gap: 8, marginBottom: 14, flexWrap: 'wrap' }}>
        {[['revenue', 'Overview'], ['tracker', 'Daily tracker'], ['expense', 'Expenses'], ['profit','Daily profit']].map(([k, lab]) => (
          <button key={k} onClick={() => setView(k)} style={{ flex: 1, padding: '11px 0', background: view === k ? colors.ink : '#fff', color: view === k ? colors.primary : colors.ink, border: `1px solid ${view === k ? colors.ink : colors.border}`, borderRadius: 12, fontSize: 14, fontWeight: 650, cursor: 'pointer' }}>{lab}</button>
        ))}
      </div>

      {view === 'tracker' && <ErrorBoundary title="Daily tracker could not be shown"><DailyTrackerReport key={cartId} cartId={cartId} state={state} /></ErrorBoundary>}
      {view === 'profit' && <ErrorBoundary title="Daily profit could not be shown"><DailyProfit key={cartId} cartId={cartId} stockTypes={menu.stockTypes||[]} /></ErrorBoundary>}
      {view === 'revenue' && (<>
      {/* Period toggle */}
      <div style={{ display: 'flex', gap: 6, marginBottom: 10 }}>
        {[['today', 'Today'], ['week', 'Week'], ['month', 'Month'], ['day', 'Pick date']].map(([k, lab]) => (
          <button key={k} onClick={() => setPeriod(k)} style={{ flex: 1, padding: '9px 0', background: period === k ? colors.ink : '#fff', color: period === k ? colors.primary : colors.ink, border: `1px solid ${period === k ? colors.ink : colors.border}`, borderRadius: 10, fontSize: 12.5, fontWeight: 700, cursor: 'pointer', whiteSpace: 'nowrap' }}>{lab}</button>
        ))}
      </div>
      {period === 'day' && (
        <div style={{ display: 'flex', alignItems: 'center', gap: 8, marginBottom: 16 }}>
          <span style={{ fontSize: 12, color: colors.muted, fontWeight: 600 }}>Date:</span>
          <input type="date" value={pickedDate} max={TODAY} onChange={e => setPickedDate(e.target.value || TODAY)}
            style={{ flex: 1, padding: '9px 12px', border: `2px solid ${colors.border}`, borderRadius: 10, fontSize: 14, fontWeight: 700, boxSizing: 'border-box' }} />
        </div>
      )}
      {period !== 'day' && <div style={{ marginBottom: 6 }} />}

      {/* KPI tiles — headline metrics with period-over-period deltas */}
      <div className="partner-grid" style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 10, marginBottom: 10 }}>
        {[
          { lab: 'Collections', val: `₹${revenue.toLocaleString('en-IN')}`, d: pct(revenue, prevRevenue), hero: true },
          { lab: 'Orders', val: `${ordersCount}`, d: pct(ordersCount, prevOrders) },
          { lab: 'Recorded avg order', val: counterOrders.length?`₹${avgOrder}`:'—', d: avgOrder==null?null:pct(avgOrder, prevAvg) },
          { lab: 'Net after expenses', val: `₹${net.toLocaleString('en-IN')}`, d: pct(net, prevNet) },
        ].map((k, i) => (
          <div key={i} style={{ background: k.hero ? colors.ink : '#fff', color: k.hero ? colors.primary : colors.ink, border: k.hero ? 'none' : `1px solid ${colors.border}`, borderRadius: 12, padding: 14 }}>
            <div style={{ fontSize: 11.5, color: k.hero ? colors.primary : colors.muted, opacity: k.hero ? 0.7 : 1, fontWeight: 600 }}>{k.lab}</div>
            <div style={{ fontSize: 23, fontWeight: 700, marginTop: 5, letterSpacing: -0.5 }}>{k.val}</div>
            <div style={{ marginTop: 4 }}>
              {k.d == null
                ? <span style={{ fontSize: 10.5, color: k.hero ? colors.primary : colors.muted, opacity: 0.55 }}>— no prior data</span>
                : <span style={{ fontSize: 11.5, fontWeight: 650, color: k.d >= 0 ? (k.hero ? '#7CE38B' : '#0F7B0F') : (k.hero ? '#FF8A8A' : '#C81E1E') }}>{k.d >= 0 ? '▲' : '▼'} {Math.abs(k.d)}% vs prev {{ today: 'day', week: 'week', month: 'month', day: 'day' }[period]}</span>}
            </div>
          </div>
        ))}
      </div>

      <section className="partner-card"><div className="card-heading"><h2>Collection mix</h2><span>{from} – {to}</span></div>
        {payTotal>0 ? <div className="payment-chart"><svg viewBox="0 0 120 120" role="img" aria-label={`Cash ${pmix.cash}%, UPI ${pmix.upi}%, online ${pmix.online}%`}><circle cx="60" cy="60" r="44" fill="none" stroke="#edf0f4" strokeWidth="16"/>{[{value:cash,color:'#146b58',offset:0},{value:upi,color:'#386cb0',offset:cash},{value:online,color:'#bf7b32',offset:cash+upi}].map((v,i)=><circle key={i} cx="60" cy="60" r="44" fill="none" stroke={v.color} strokeWidth="16" pathLength="100" strokeDasharray={`${v.value/payTotal*100} ${100-v.value/payTotal*100}`} strokeDashoffset={-v.offset/payTotal*100} transform="rotate(-90 60 60)"/>)}<text x="60" y="57" textAnchor="middle" fontSize="10" fill="#64748b">Collections</text><text x="60" y="73" textAnchor="middle" fontSize="12" fontWeight="600">₹{payTotal.toLocaleString('en-IN')}</text></svg><div>{[['Cash',cash,'#146b58'],['UPI',upi,'#386cb0'],['Online',online,'#bf7b32']].map(([label,value,color])=><div className="chart-legend" key={label}><i style={{background:color}}/><span>{label}</span><strong>₹{value.toLocaleString('en-IN')}</strong></div>)}</div></div>:<p className="empty-state">No collections in this period.</p>}
        <p className="chart-caption">Cash and UPI use saved counts for reconciled days, live orders otherwise. Online sales await platform settlement.</p>
      </section>

      {/* Earnings chart — daily / weekly / monthly in-hand revenue trend */}
      <div style={{ background: '#fff', border: `1px solid ${colors.border}`, borderRadius: 14, padding: 14, marginBottom: 12 }}>
        <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', marginBottom: 10 }}>
          <div style={{ fontSize: 11, color: colors.muted, letterSpacing: 1, fontWeight: 700 }}>EARNINGS TREND</div>
          <div style={{ display: 'flex', gap: 4, background: '#F1EFE8', borderRadius: 20, padding: 3 }}>
            {[['daily', 'Daily'], ['weekly', 'Weekly'], ['monthly', 'Monthly']].map(([k, lab]) => (
              <button key={k} onClick={() => setChartMode(k)} style={{ border: 'none', background: chartMode === k ? '#fff' : 'transparent', color: chartMode === k ? colors.ink : colors.muted, borderRadius: 16, padding: '4px 10px', fontSize: 11.5, fontWeight: 700, cursor: 'pointer' }}>{lab}</button>
            ))}
          </div>
        </div>
        <EarningsChart data={chartSeries} />
        <div style={{ fontSize: 10.5, color: colors.muted, marginTop: 8 }}>{chartMode === 'daily' ? 'Last 14 days' : chartMode === 'weekly' ? 'Last 8 weeks (Mon–Sun)' : 'Last 6 months'} · in-hand (cash + UPI)</div>
      </div>

      {/* Top sellers by revenue this period */}
      {topSellers.length > 0 && (
        <div style={{ background: '#fff', border: `1px solid ${colors.border}`, borderRadius: 14, padding: 16, marginBottom: 12 }}>
          <div style={{ fontSize: 11, color: colors.muted, letterSpacing: 1, fontWeight: 700, marginBottom: 10 }}>🏆 TOP SELLERS · {label.toUpperCase()}</div>
          {topSellers.map((t, i) => (
            <div key={t.name} style={{ display: 'flex', alignItems: 'center', gap: 10, padding: '7px 0', borderBottom: i < topSellers.length - 1 ? `1px solid ${colors.border}` : 'none' }}>
              <span style={{ fontSize: 12, fontWeight: 650, color: colors.muted, width: 16 }}>{i + 1}</span>
              <span style={{ flex: 1, fontSize: 13, fontWeight: 600, minWidth: 0, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>{t.name}</span>
              <div style={{ width: '38%', height: 8, background: '#F1EFE8', borderRadius: 4, overflow: 'hidden' }}>
                <div style={{ width: `${Math.max(6, Math.round(t.rev / maxItemRev * 100))}%`, height: '100%', background: colors.ink, borderRadius: 4 }} />
              </div>
              <span style={{ fontSize: 12.5, fontWeight: 650, minWidth: 52, textAlign: 'right' }}>₹{t.rev.toLocaleString('en-IN')}</span>
            </div>
          ))}
        </div>
      )}

      {/* Aggregator channel tracking — the weekly-payout money. Compare these
          totals against the Zomato/Swiggy payout statements. A vendor's card
          shows only when the owner has it on, or it has sales in the period. */}
      {online > 0 && (() => {
        const zTot = zomatoOrders.reduce((s, o) => s + o.total, 0);
        const sTot = swiggyOrders.reduce((s, o) => s + o.total, 0);
        const showZ = zTot > 0 || vendorEnabledFor(state, cartId, 'zomato');
        const showS = sTot > 0 || vendorEnabledFor(state, cartId, 'swiggy');
        if (!showZ && !showS) return null;
        return (
        <div className="partner-grid" style={{ display: 'grid', gridTemplateColumns: showZ && showS ? '1fr 1fr' : '1fr', gap: 10, marginBottom: 12 }}>
          {showZ && <div style={{ background: '#FDE8EA', border: '1px solid #F5B5BC', borderRadius: 12, padding: '12px 14px' }}>
            <div style={{ fontSize: 11, color: '#E23744', fontWeight: 650 }}>🛵 ZOMATO — {label.toUpperCase()}</div>
            <div style={{ fontSize: 20, fontWeight: 700, color: '#E23744' }}>₹{zTot.toLocaleString('en-IN')}</div>
            <div style={{ fontSize: 11, color: colors.muted }}>{zomatoOrders.length} order{zomatoOrders.length !== 1 ? 's' : ''} · payout weekly</div>
          </div>}
          {showS && <div style={{ background: '#FFF0E0', border: '1px solid #F5CFA4', borderRadius: 12, padding: '12px 14px' }}>
            <div style={{ fontSize: 11, color: '#C56A00', fontWeight: 650 }}>🛵 SWIGGY — {label.toUpperCase()}</div>
            <div style={{ fontSize: 20, fontWeight: 700, color: '#C56A00' }}>₹{sTot.toLocaleString('en-IN')}</div>
            <div style={{ fontSize: 11, color: colors.muted }}>{swiggyOrders.length} order{swiggyOrders.length !== 1 ? 's' : ''} · payout weekly</div>
          </div>}
        </div>
        );
      })()}

      {/* Weekly Zomato/Swiggy payout ledger — months collapse, a year filter
          bounds the list, and each finished week is tapped to tick off its
          weekly payout. Scales to years of history at a constant height. */}
      {payoutYears.length > 0 && (
        <div style={{ background: '#fff', border: `1px solid ${colors.border}`, borderRadius: 14, padding: 16, marginBottom: 12 }}>
          <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between' }}>
            <div style={{ fontSize: 11, color: colors.muted, letterSpacing: 1, fontWeight: 700 }}>🛵 ZOMATO / SWIGGY — WEEKLY PAYOUT</div>
            {payoutYears.length > 1 && (
              <select value={payoutYear} onChange={e => setPayoutYear(e.target.value)} style={{ fontSize: 12, fontWeight: 700, border: `1px solid ${colors.border}`, borderRadius: 8, padding: '3px 6px', background: '#fff', color: colors.ink }}>
                {payoutYears.map(y => <option key={y} value={y}>{y}</option>)}
              </select>
            )}
          </div>
          <div style={{ fontSize: 10.5, color: colors.muted, marginTop: 3, marginBottom: 12 }}>Tap a finished week when its payout lands to tick it off.</div>

          {pendingWeeks.length > 0 && (
            <div style={{ display: 'flex', alignItems: 'center', gap: 10, background: '#FFF3E0', borderRadius: 10, padding: '10px 12px', marginBottom: 12 }}>
              <Clock size={16} color="#B5460B" />
              <div style={{ flex: 1 }}>
                <div style={{ fontSize: 12.5, fontWeight: 650, color: '#B5460B' }}>{pendingWeeks.length} week{pendingWeeks.length !== 1 ? 's' : ''} to validate</div>
                <div style={{ fontSize: 11, color: '#B5460B', opacity: 0.85 }}>awaiting payout match</div>
              </div>
              <div style={{ fontSize: 15, fontWeight: 700, color: '#B5460B' }}>₹{pendingTotal.toLocaleString('en-IN')}</div>
            </div>
          )}

          {payoutMonths.length === 0 && (
            <div style={{ fontSize: 12, color: colors.muted, padding: '8px 0' }}>No Zomato/Swiggy sales in {payoutYear}.</div>
          )}

          {payoutMonths.map(mo => {
            const isOpen = openMonths[mo.key] ?? (mo.key === currentMonthKey);
            const moTotal = mo.zomato + mo.swiggy;
            return (
              <div key={mo.key} style={{ marginBottom: 4 }}>
                <div onClick={() => setOpenMonths(p => ({ ...p, [mo.key]: !isOpen }))} style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', padding: '8px 2px', cursor: 'pointer' }}>
                  <div style={{ display: 'flex', alignItems: 'center', gap: 6 }}>
                    {isOpen ? <ChevronDown size={16} color={colors.muted} /> : <ChevronRight size={16} color={colors.muted} />}
                    <span style={{ fontSize: 14, fontWeight: 650 }}>{istDateLabel(mo.key + '-01', { month: 'long', year: 'numeric' })}</span>
                  </div>
                  <span style={{ fontSize: 12.5, color: colors.muted }}>₹{moTotal.toLocaleString('en-IN')} · {mo.weeks.length} wk{mo.weeks.length !== 1 ? 's' : ''}</span>
                </div>
                {isOpen && (
                  <div style={{ border: `1px solid ${colors.border}`, borderRadius: 12, overflow: 'hidden', marginBottom: 8 }}>
                    {mo.weeks.map((w, i) => {
                      const st = weekStatus(w.start);
                      const total = w.zomato + w.swiggy;
                      const pill = st === 'received' ? { bg: '#E7F6E7', fg: '#0F7B0F', icon: <Check size={12} />, txt: 'received' }
                        : st === 'pending' ? { bg: '#FFF3E0', fg: '#B5460B', icon: <Clock size={12} />, txt: 'pending' }
                        : { bg: '#F1EFE8', fg: colors.muted, icon: <Clock size={12} />, txt: 'in progress' };
                      const clickable = st !== 'progress';
                      return (
                        <div key={w.start} onClick={clickable ? () => togglePayout(w.start) : undefined} style={{ padding: '10px 12px', borderTop: i > 0 ? `1px solid ${colors.border}` : 'none', cursor: clickable ? 'pointer' : 'default' }}>
                          <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 8 }}>
                            <span style={{ fontSize: 14, fontWeight: 700 }}>{istDateLabel(w.start, { day: 'numeric', month: 'short' })} – {istDateLabel(weekEndOf(w.start), { day: 'numeric', month: 'short' })} <span style={{ color: colors.muted, fontWeight: 400 }}>· ₹{total.toLocaleString('en-IN')}</span></span>
                            <span style={{ display: 'inline-flex', alignItems: 'center', gap: 4, fontSize: 11, fontWeight: 700, color: pill.fg, background: pill.bg, padding: '2px 8px', borderRadius: 20, whiteSpace: 'nowrap' }}>{pill.icon}{pill.txt}</span>
                          </div>
                          <div style={{ fontSize: 11.5, color: colors.muted, marginTop: 3 }}>Zomato ₹{w.zomato.toLocaleString('en-IN')} · Swiggy ₹{w.swiggy.toLocaleString('en-IN')} · {w.count} order{w.count !== 1 ? 's' : ''}</div>
                        </div>
                      );
                    })}
                  </div>
                )}
              </div>
            );
          })}
        </div>
      )}
      <div className="partner-grid" style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 12, marginBottom: 16 }}>
        <MetricCard label="Expenses" value={`₹${spend.toLocaleString('en-IN')}`} icon={<IndianRupee size={16}/>} color={colors.red} />
        <MetricCard label="Net (sales − spend)" value={`₹${net.toLocaleString('en-IN')}`} icon={<TrendingUp size={16}/>} color={net >= 0 ? colors.green : colors.red} />
      </div>
      {/* Momos sold by category (pieces) — #5 */}
      {catRows.length > 0 && (<>
        <div style={{ fontSize: 11, color: colors.muted, letterSpacing: 1, fontWeight: 700, marginBottom: 8 }}>MOMOS SOLD {label.toUpperCase()} (PIECES)</div>
        <div className="partner-grid" style={{ display: 'grid', gridTemplateColumns: `repeat(${Math.min(catRows.length, 3)}, 1fr)`, gap: 10, marginBottom: 16 }}>
          {catRows.map(c => (
            <div key={c.key} style={{ background: '#fff', border: `1px solid ${colors.border}`, borderRadius: 12, padding: '14px 12px', textAlign: 'center' }}>
              <div style={{ fontSize: 22, fontWeight: 700 }}>{c.pcs}</div>
              <div style={{ fontSize: 11, color: colors.muted, fontWeight: 600 }}>{c.label}</div>
            </div>
          ))}
        </div>
      </>)}

      {/* Top selling items — #3 (period-aware, top 5 + see all) */}
      <div style={{ fontSize: 11, color: colors.muted, letterSpacing: 1, fontWeight: 700, marginBottom: 8 }}>TOP SELLERS — {label.toUpperCase()}</div>
      <div style={{ background: '#fff', borderRadius: 12, border: `1px solid ${colors.border}`, padding: 14, marginBottom: 16 }}>
        {shownItems.map((it, i) => (
          <div key={it.name + i} style={{ marginBottom: i === shownItems.length - 1 ? 0 : 12 }}>
            <div style={{ display: 'flex', justifyContent: 'space-between', fontSize: 13, marginBottom: 4 }}>
              <span style={{ fontWeight: 700 }}>{i + 1}. {it.name}</span>
              <span style={{ fontWeight: 700, color: colors.muted }}>{it.qty} sold{it.pieces ? ` · ${it.pieces} pcs` : ''}</span>
            </div>
            <div style={{ height: 8, background: colors.paper, borderRadius: 6, overflow: 'hidden' }}>
              <div style={{ width: `${Math.max(6, (it.qty / maxQty) * 100)}%`, height: '100%', background: colors.ink, borderRadius: 6 }} />
            </div>
          </div>
        ))}
        {soldItems.length === 0 && <div style={{ padding: 12, textAlign: 'center', color: colors.muted, fontSize: 13 }}>No sales {label.toLowerCase()} yet.</div>}
        {soldItems.length > 5 && (
          <button onClick={() => setShowAllItems(v => !v)} style={{ width: '100%', marginTop: 12, background: 'transparent', border: `1px solid ${colors.border}`, color: brand.navy, padding: 9, borderRadius: 8, fontWeight: 700, fontSize: 12, cursor: 'pointer' }}>
            {showAllItems ? 'Show top 5' : `See all ${soldItems.length} items`}
          </button>
        )}
      </div>

      {/* Wastage — owner day-wise view #1 */}
      <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: 8 }}>
        <div style={{ fontSize: 11, color: colors.muted, letterSpacing: 1, fontWeight: 700 }}>WASTAGE — {label.toUpperCase()}</div>
        {wasted > 0 && <div style={{ fontSize: 12, fontWeight: 650, color: colors.red }}>{wasted} pcs</div>}
      </div>
      <div style={{ background: '#fff', borderRadius: 12, border: `1px solid ${colors.border}`, overflow: 'hidden', marginBottom: 16 }}>
        {wastage.slice().reverse().map(w => (
          <div key={w.id} style={{ padding: '11px 14px', borderBottom: `1px solid ${colors.border}`, display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
            <div><div style={{ fontWeight: 700, fontSize: 14 }}>{w.qty}× {w.label}</div><div style={{ fontSize: 11.5, color: colors.muted }}>{w.reason} · {w.date}{w.staff ? ` · ${w.staff}` : ''}</div></div>
            <div style={{ fontSize: 12, color: colors.red, fontWeight: 700 }}>−{w.qty}</div>
          </div>
        ))}
        {wastage.length === 0 && <div style={{ padding: 20, textAlign: 'center', color: colors.muted, fontSize: 13 }}>No wastage logged {label.toLowerCase()}. 👍</div>}
      </div>

      {/* Reconciliation roll-up for the period (cash short/over, UPI, stock) */}
      {periodCloses.length > 0 && (<>
        <div style={{ fontSize: 11, color: colors.muted, letterSpacing: 1, fontWeight: 700, marginBottom: 8 }}>RECONCILIATION GAPS — {label.toUpperCase()}</div>
        <div className="partner-grid" style={{ display: 'grid', gridTemplateColumns: wareGaps.length > 0 ? '1fr 1fr' : '1fr 1fr 1fr', gap: 10, marginBottom: 16 }}>
          {[['💵 Cash', cashGap, '₹'], ['📱 UPI', upiGap, '₹'], ['🥟 Stock', stockGap, ' pcs'], ...wareGaps.map(w => [`${w.key === 'glass' ? '🥤 Glasses' : `🍽️ ${w.short} plates`}`, w.gap, ' pcs'])].map(([lab, val, unit]) => (
            <div key={lab} style={{ background: '#fff', border: `1px solid ${colors.border}`, borderRadius: 12, padding: '12px 8px', textAlign: 'center' }}>
              <div style={{ fontSize: 17, fontWeight: 700, color: diffColor(val) }}>{val === 0 ? '✓' : `${val > 0 ? '+' : '−'}${unit === '₹' ? '₹' : ''}${Math.abs(val)}${unit === '₹' ? '' : unit}`}</div>
              <div style={{ fontSize: 10.5, color: colors.muted, fontWeight: 600, marginTop: 2 }}>{lab}</div>
            </div>
          ))}
        </div>
        {estLeakage > 0 && (
          <div style={{ display: 'flex', gap: 8, alignItems: 'flex-start', background: '#FFE7E7', border: '1px solid #F5B5B5', borderRadius: 10, padding: '10px 12px', marginBottom: 12, marginTop: -6, fontSize: 12.5, color: colors.red }}>
            <span>🍽️</span><span><strong>{missingWare.map(w => `${w.missing}× ${w.key === 'glass' ? 'glass' : w.short + ' plate'}`).join(' · ')} unaccounted</strong> ≈ <strong>₹{estLeakage.toLocaleString('en-IN')}</strong> of possibly unpunched servings (each priced at this period's avg for that serving type).</span>
          </div>
        )}
        <div style={{ fontSize: 11, color: colors.muted, marginBottom: 16, marginTop: -6 }}>− = short / missing vs system · + = extra · ✓ = matched, across {periodCloses.length} day-close{periodCloses.length > 1 ? 's' : ''}.</div>
      </>)}

      <details className="partner-card"><summary>Daily records · {historyDates.length} dates</summary>
      {/* Day-close history */}
      <div style={{ fontSize: 11, color: colors.muted, letterSpacing: 1, fontWeight: 700, marginBottom: 8 }}>DAY-CLOSE HISTORY</div>
      <div style={{ background: '#fff', borderRadius: 12, border: `1px solid ${colors.border}`, overflow: 'hidden' }}>
        {historyDates.map(date => {
          const d = closeByDate[date];
          const sys = sysByDate[date] || { revenue: 0, orders: 0, pieces: 0 };
          if (!d) {
            // Day had sales but was never reconciled → system totals are final.
            return (
              <div key={date} style={{ padding: 14, borderBottom: `1px solid ${colors.border}` }}>
                <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'baseline' }}>
                  <div style={{ fontWeight: 700 }}>{istDateLabel(date, { weekday: 'short', day: 'numeric', month: 'short' })}</div>
                  <div style={{ fontWeight: 650 }}>₹{sys.revenue.toLocaleString('en-IN')}</div>
                </div>
                <div style={{ fontSize: 11, color: colors.muted, marginBottom: 6 }}>📦 {sys.orders} orders · 🥟 {sys.pieces} pcs · system</div>
                <span style={{ fontSize: 11, fontWeight: 700, padding: '2px 8px', borderRadius: 20, background: '#FFF4E5', color: '#B5460B' }}>Not reconciled</span>
              </div>
            );
          }
          const sd = dayCloseStockDiff(d);
          const stockRows = dayCloseStockRows(d).filter(x => (x.diff || 0) !== 0);
          const collected = (d.physicalCash || 0) + (d.phonePeAmount || 0); // in-hand counted money only
          const system = (d.systemCash || 0) + (d.systemUpi || 0);
          return (
            <div key={date} style={{ padding: 14, borderBottom: `1px solid ${colors.border}` }}>
              <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'baseline' }}>
                <div style={{ fontWeight: 700 }}>{istDateLabel(d.date, { weekday: 'short', day: 'numeric', month: 'short' })}</div>
                <div style={{ textAlign: 'right' }}>
                  <div style={{ fontWeight: 650 }}>₹{collected.toLocaleString('en-IN')}</div>
                  {system !== collected && <div style={{ fontSize: 10.5, color: colors.muted }}>system ₹{system.toLocaleString('en-IN')}</div>}
                </div>
              </div>
              <div style={{ fontSize: 11, color: colors.muted, marginBottom: 6 }}>{d.unrecorded ? 'no orders punched · money entered by hand' : `📦 ${d.totalOrders ?? '—'} orders · ${d.piecesSold ?? '—'} pcs · counted money`}</div>
              <div style={{ display: 'flex', flexWrap: 'wrap', gap: 6 }}>
                {/* A hand-entered day has nothing to compare against — showing
                    "✓ matched" chips would claim a check that never happened. */}
                {d.unrecorded ? (
                  <span style={{ fontSize: 11, fontWeight: 700, padding: '2px 8px', borderRadius: 20, background: '#FFF4E5', color: '#B5460B' }}>✎ Entered by hand</span>
                ) : (<>
                <span style={{ fontSize: 11, fontWeight: 700, padding: '2px 8px', borderRadius: 20, background: '#F5F4F0', color: diffColor(d.cashDiff || 0) }}>💵 {fmtDiff(d.cashDiff || 0)}</span>
                <span style={{ fontSize: 11, fontWeight: 700, padding: '2px 8px', borderRadius: 20, background: '#F5F4F0', color: diffColor(d.upiDiff || 0) }}>📱 {fmtDiff(d.upiDiff || 0)}</span>
                <span style={{ fontSize: 11, fontWeight: 700, padding: '2px 8px', borderRadius: 20, background: '#F5F4F0', color: diffColor(sd) }}>🥟 {sd === 0 ? '✓' : `${fmtDiff(sd)} pcs`}</span>
                {dayCloseWare(d).map(r => { const w = WARE_TYPES.find(t => `_ware:${t.key}` === r.key); if (!w) return null; return (
                  <span key={r.key} style={{ fontSize: 11, fontWeight: 700, padding: '2px 8px', borderRadius: 20, background: '#F5F4F0', color: diffColor(r.diff || 0) }}>{w.key === 'glass' ? '🥤' : `🍽️${w.short}`} {(r.diff || 0) === 0 ? '✓' : fmtDiff(r.diff)}</span>
                ); })}
                </>)}
              </div>
              {stockRows.length > 0 && (
                <div style={{ fontSize: 10.5, color: colors.muted, marginTop: 5 }}>{stockRows.map(x => `${x.label}: ${x.diff > 0 ? '+' : '−'}${Math.abs(x.diff)}`).join(' · ')}</div>
              )}
              {(() => { const dmg = dayCloseWare(d).filter(r => (r.damaged || 0) > 0); return dmg.length > 0 ? (
                <div style={{ fontSize: 10.5, color: colors.muted, marginTop: 5 }}>Damaged: {dmg.map(r => { const w = WARE_TYPES.find(t => `_ware:${t.key}` === r.key); return `${w?.key === 'glass' ? '🥤' : `🍽️${w?.short}`} ×${r.damaged}`; }).join(' · ')}</div>
              ) : null; })()}
            </div>
          );
        })}
        {historyDates.length === 0 && <div style={{ padding: 24, textAlign: 'center', color: colors.muted, fontSize: 13 }}>No sales history yet.</div>}
      </div>
      </details>
      </>)}

      {view === 'expense' && (<>
        {/* Month picker */}
        <div style={{ display: 'flex', alignItems: 'center', gap: 8, marginBottom: 14 }}>
          <span style={{ fontSize: 12, color: colors.muted, fontWeight: 600 }}>Month:</span>
          <input type="month" value={expMonth} max={TODAY.slice(0, 7)} onChange={e => setExpMonth(e.target.value || TODAY.slice(0, 7))}
            style={{ flex: 1, padding: '9px 12px', border: `2px solid ${colors.border}`, borderRadius: 10, fontSize: 14, fontWeight: 700, boxSizing: 'border-box' }} />
        </div>

        {/* Month total + add */}
        <div style={{ background: colors.ink, color: colors.primary, padding: 20, borderRadius: 14, marginBottom: 16, display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
          <div>
            <div style={{ fontSize: 11, opacity: 0.7, letterSpacing: 1.5 }}>{monthLabel.toUpperCase()} · TOTAL SPEND</div>
            <div style={{ fontSize: 34, fontWeight: 700 }}>₹{monthTotal.toLocaleString('en-IN')}</div>
            <div style={{ fontSize: 12, opacity: 0.8, marginTop: 2 }}>{monthExpenses.length} entr{monthExpenses.length === 1 ? 'y' : 'ies'} · {expDates.length} day{expDates.length !== 1 ? 's' : ''}</div>
          </div>
          <button onClick={() => setShowExpense(true)} style={{ background: colors.primary, color: colors.ink, border: 'none', padding: '10px 14px', borderRadius: 10, fontWeight: 650, fontSize: 13, cursor: 'pointer', display: 'flex', alignItems: 'center', gap: 5, flexShrink: 0 }}><Plus size={15}/> Add</button>
        </div>
        {showExpense && <ExpenseModal onSubmit={addExpense} onClose={() => setShowExpense(false)} />}

        {/* Funding-source split: cart earnings vs personal (Axis) credit */}
        {monthTotal > 0 && (
          <div className="partner-grid" style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 12, marginBottom: 16 }}>
            <div style={{ background: '#fff', border: `1px solid ${colors.border}`, borderRadius: 12, padding: '12px 14px' }}>
              <div style={{ fontSize: 11, color: colors.muted, fontWeight: 700 }}>💳 Cart (Kotak/UPI)</div>
              <div style={{ fontSize: 20, fontWeight: 700, color: colors.green }}>₹{cartMonth.toLocaleString('en-IN')}</div>
            </div>
            <div style={{ background: axisMonth > 0 ? '#FFF4E5' : '#fff', border: `1px solid ${axisMonth > 0 ? '#F0C27B' : colors.border}`, borderRadius: 12, padding: '12px 14px' }}>
              <div style={{ fontSize: 11, color: colors.muted, fontWeight: 700 }}>🏦 Axis credit (borrowed)</div>
              <div style={{ fontSize: 20, fontWeight: 700, color: axisMonth > 0 ? '#B5460B' : colors.muted }}>₹{axisMonth.toLocaleString('en-IN')}</div>
              {axisAllTime > 0 && <div style={{ fontSize: 10.5, color: colors.muted, marginTop: 2 }}>all-time: ₹{axisAllTime.toLocaleString('en-IN')}</div>}
            </div>
          </div>
        )}

        {/* Date-wise groups, newest first */}
        {expDates.map(date => {
          const dayItems = expByDate[date];
          const dayTotal = dayItems.reduce((s, e) => s + e.amount, 0);
          return (
            <div key={date} style={{ marginBottom: 14 }}>
              <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'baseline', marginBottom: 6 }}>
                <div style={{ fontSize: 12, fontWeight: 650, color: brand.navy }}>{istDateLabel(date, { weekday: 'short', day: 'numeric', month: 'short' })}</div>
                <div style={{ fontSize: 12, fontWeight: 650, color: colors.red }}>₹{dayTotal.toLocaleString('en-IN')}</div>
              </div>
              <div style={{ background: '#fff', borderRadius: 12, border: `1px solid ${colors.border}`, overflow: 'hidden' }}>
                {dayItems.map(e => (
                  <div key={e.id} style={{ padding: '12px 14px', borderBottom: `1px solid ${colors.border}`, display: 'flex', alignItems: 'center', gap: 8 }}>
                    <div style={{ flex: 1 }}>
                      <div style={{ fontWeight: 700, fontSize: 14, display: 'flex', alignItems: 'center', gap: 6 }}>{e.category}{e.fund === 'personal' && <span style={{ fontSize: 9, fontWeight: 650, letterSpacing: 0.5, padding: '2px 6px', borderRadius: 6, background: '#FFF4E5', color: '#B5460B' }}>🏦 AXIS</span>}</div>
                      {e.note && <div style={{ fontSize: 12, color: colors.muted }}>{e.note}</div>}
                    </div>
                    <div style={{ fontWeight: 650 }}>₹{e.amount}</div>
                    <button onClick={() => setEditExpenseItem(e)} title="Edit" style={{ background: '#fff', border: `1px solid ${colors.border}`, padding: 6, borderRadius: 8, cursor: 'pointer', display: 'flex' }}><Edit3 size={13} color={brand.navy}/></button>
                    <button onClick={() => setDelExpense(e)} title="Delete" style={{ background: '#fff', border: `1px solid ${colors.border}`, padding: 6, borderRadius: 8, cursor: 'pointer', display: 'flex' }}><Trash2 size={13} color={colors.red}/></button>
                  </div>
                ))}
              </div>
            </div>
          );
        })}
        {monthExpenses.length === 0 && <div style={{ background: '#fff', borderRadius: 12, border: `1px solid ${colors.border}`, padding: 32, textAlign: 'center', color: colors.muted, fontSize: 13 }}>No expenses logged in {monthLabel}. Tap Add to record stock / raw-material spend.</div>}
      </>)}

      {editExpenseItem && <ExpenseModal initial={editExpenseItem} onSubmit={(c, a, n, d, f) => updateExpense(editExpenseItem.id, c, a, n, d, f)} onClose={() => setEditExpenseItem(null)} />}

      {delExpense && (
        <EditModalShell title="Delete expense?" onClose={() => setDelExpense(null)} onSave={() => removeExpense(delExpense.id)} saveLabel="Delete" closeLabel="Keep" danger>
          <div style={{ fontSize: 14, color: colors.ink }}>Remove <strong>{delExpense.category} · ₹{delExpense.amount}</strong>{delExpense.note ? ` (${delExpense.note})` : ''} from {delExpense.date}? This can't be undone.</div>
        </EditModalShell>
      )}
    </div>
  );
}


function ExpenseModal({ initial, onSubmit, onClose }) {
  const [category, setCategory] = useState(initial?.category || EXPENSE_CATEGORIES[0]);
  const [amount, setAmount] = useState(initial ? String(initial.amount) : '');
  const [note, setNote] = useState(initial?.note || '');
  const [date, setDate] = useState(initial?.date || TODAY);
  const [fund, setFund] = useState(initial?.fund || 'cart'); // 'cart' (Kotak/UPI) | 'personal' (Axis credit)
  const [error, setError] = useState('');
  const submit = () => { const a = Number(amount); if (!Number.isSafeInteger(a) || a <= 0) { setError('Enter a positive whole-rupee amount.'); return; } onSubmit(category, a, note.trim(), date, fund); };
  return (
    <EditModalShell title={initial ? 'Edit expense' : 'Add expense'} onClose={onClose} onSave={submit} error={error}>
      <div style={editLabel}>PAID FROM</div>
      <div style={{ display: 'flex', gap: 8, marginBottom: 12 }}>
        {[['cart', '💳 Cart (Kotak/UPI)'], ['personal', '🏦 Personal (Axis credit)']].map(([k, lab]) => (
          <button key={k} onClick={() => setFund(k)} style={{ flex: 1, padding: '10px 6px', borderRadius: 10, border: `2px solid ${fund === k ? colors.ink : colors.border}`, background: fund === k ? colors.ink : '#fff', color: fund === k ? colors.primary : colors.ink, fontWeight: 700, fontSize: 12, cursor: 'pointer', lineHeight: 1.3 }}>{lab}</button>
        ))}
      </div>
      <div style={editLabel}>DATE</div>
      <input type="date" value={date} max={TODAY} onChange={e => setDate(e.target.value || TODAY)} style={editInput} />
      <div style={editLabel}>CATEGORY</div>
      <select value={category} onChange={e => setCategory(e.target.value)} style={editInput}>{EXPENSE_CATEGORIES.map(c => <option key={c}>{c}</option>)}</select>
      <div style={editLabel}>AMOUNT ₹</div>
      <input type="number" inputMode="numeric" value={amount} onChange={e => setAmount(e.target.value)} placeholder="e.g. 1200" style={editInput} />
      <div style={editLabel}>NOTE (optional)</div>
      <input value={note} onChange={e => setNote(e.target.value)} placeholder="e.g. 6 packets veg momo" style={editInput} />
    </EditModalShell>
  );
}

// ═══════════════════════════════════════════════
// STAFF APP — Order Entry
// ═══════════════════════════════════════════════

export { EXPENSE_CATEGORIES, periodStart, soldBreakdown, dayCloseStockRows, dayCloseStockDiff, fmtDiff, diffColor, Reports, ExpenseModal };
