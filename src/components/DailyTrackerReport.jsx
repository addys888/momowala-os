import { useEffect, useMemo, useState } from 'react';
import { supabase } from '../lib/supabase';
import { partnerColors as colors, istDateLabel, menuFor } from '../core';
import { SectionHeader } from './shared';
import { buildDailyTracker, collectedFromOrders } from '../lib/dailyTracker';
import { shiftDay } from '../lib/loadingHistory';
import { localDate } from '../lib/time';

// Owner-facing daily loading / return tracker. Loading comes from the manager's
// opening submission, returns from the closing report, and every non-steam
// category's plates from that day's punched orders — steam is the residual.
const card = { background: '#fff', border: `1px solid ${colors.border}`, borderRadius: 12, padding: 14, marginBottom: 12 };
const th = { textAlign: 'left', fontSize: 11, color: colors.muted, fontWeight: 700, padding: '7px 8px', background: '#F6F8FB' };
const td = { padding: '7px 8px', borderBottom: `1px solid ${colors.border}`, fontSize: 13, fontVariantNumeric: 'tabular-nums' };
const n1 = (v) => (Math.round(v * 10) / 10).toLocaleString('en-IN');
const r0 = (v) => Math.round(v).toLocaleString('en-IN');

export function DailyTrackerReport({ cartId, state }) {
  const menu = useMemo(() => menuFor({ menus: state.menus }, cartId), [state.menus, cartId]);
  const stockTypes = useMemo(() => menu.stockTypes || [], [menu]);
  const [refills, setRefills] = useState([]);
  const [loads, setLoads] = useState([]);
  const [reports, setReports] = useState([]);
  const [date, setDate] = useState('');
  const [status, setStatus] = useState('loading');

  useEffect(() => {
    let alive = true;
    const since = shiftDay(localDate(), -60);
    (async () => {
      try {
        const [l, c, t] = await Promise.all([
          supabase.from('opening_loads').select('business_date,quantities,actor_name')
            .eq('cart_id', cartId).gte('business_date', since).order('business_date', { ascending: false }),
          supabase.rpc('app_closing_status', { p_cart_id: cartId }),
          // Mid-service refills are CART_LOAD rows too. Without them the day's
          // loaded total is short, and sold = loaded - returned understates sales.
          supabase.from('cart_loadings').select('date,item,qty,note')
            .eq('cart_id', cartId).eq('type', 'CART_LOAD').gte('date', since),
        ]);
        if (!alive) return;
        setLoads(l.data || []);
        setReports(c.data?.reports || []);
        setRefills((t.data || []).filter((row) => !/^Opening /.test(row.note || '')));
        setStatus(l.error ? 'error' : 'ready');
      } catch { if (alive) setStatus('error'); }
    })();
    return () => { alive = false; };
  }, [cartId]);

  const byDate = useMemo(() => {
    const m = new Map();
    for (const l of loads) m.set(l.business_date, { ...(m.get(l.business_date) || {}), loading: l.quantities || {}, actor: l.actor_name });
    for (const r of refills) {
      if (!r?.date || !r.item) continue;
      const day = m.get(r.date) || {};
      const loading = { ...(day.loading || {}) };
      loading[r.item] = Number(loading[r.item] || 0) + Number(r.qty || 0);
      m.set(r.date, { ...day, loading, refilled: Number(day.refilled || 0) + Number(r.qty || 0) });
    }
    for (const r of reports) {
      if (!r?.business_date) continue;
      m.set(r.business_date, { ...(m.get(r.business_date) || {}), returns: r.quantities || {}, cash: r.cash_count, submitted: !!r.submitted_at, counted: r.plate_counts || null });
    }
    return m;
  }, [loads, reports, refills]);

  const ordersFor = useMemo(() => {
    const m = new Map();
    for (const o of state.orders || []) {
      if (o.cartId !== cartId || o.payment === 'cancelled') continue;
      if (!m.has(o.date)) m.set(o.date, []);
      m.get(o.date).push(o);
    }
    return m;
  }, [state.orders, cartId]);

  const dates = useMemo(() => [...byDate.keys()].sort().reverse(), [byDate]);
  // Today often has no opening load yet (the manager loads in the morning), so the
  // picker falls back to the most recent day that does rather than selecting a blank.
  const activeDate = byDate.has(date) ? date : (dates[0] || '');
  const day = byDate.get(activeDate);

  const t = useMemo(() => {
    if (!day) return null;
    const dayOrders = ordersFor.get(activeDate) || [];
    return buildDailyTracker({
      menu,
      loading: day.loading || {},
      returns: day.returns || {},
      orders: dayOrders,
      // The manager's own plate counts beat the order-derived guess, so plates sold
      // but never punched stop being charged to the residual steam figure.
      overrides: day.counted || {},
      // Prefer the counted cash from the closing report; fall back to punched takings.
      collected: day.cash != null ? Number(day.cash) : (dayOrders.length ? collectedFromOrders(dayOrders) : null),
    });
  }, [day, activeDate, ordersFor, menu]);

  const history = useMemo(() => dates.slice(0, 14).map((d) => {
    const e = byDate.get(d); const ords = ordersFor.get(d) || [];
    const row = buildDailyTracker({ menu, loading: e.loading || {}, returns: e.returns || {}, orders: ords, overrides: e.counted || {},
      collected: e.cash != null ? Number(e.cash) : (ords.length ? collectedFromOrders(ords) : null) });
    return { date: d, ...row };
  }), [dates, byDate, ordersFor, menu]);

  const label = (key) => stockTypes.find((s) => s.key === key)?.label || key;

  if (status === 'loading') return <div style={{ ...card, color: colors.muted, fontSize: 13 }}>Loading daily tracker…</div>;
  if (status === 'error') return <div style={{ ...card, color: colors.red, fontSize: 13 }}>Could not load loading/return history. Check the connection and reopen Reports.</div>;
  if (!dates.length) return <div style={{ ...card, color: colors.muted, fontSize: 13 }}>No loading recorded yet. Once the manager submits an opening load, each day appears here.</div>;
  // Every table below reads the built tracker, so bail out rather than throw if a day
  // somehow has no figures to show.
  if (!t) return <div style={{ ...card, color: colors.muted, fontSize: 13 }}>No loading recorded for this day.</div>;

  return (
    <div>
      <SectionHeader title="Daily tracker" subtitle="Loading, return and what it should have earned" />

      <div style={{ ...card, display: 'flex', alignItems: 'center', gap: 10, flexWrap: 'wrap' }}>
        <label style={{ fontSize: 12, color: colors.muted, fontWeight: 700 }}>DATE</label>
        <select value={activeDate} onChange={(e) => setDate(e.target.value)}
          style={{ flex: 1, minWidth: 150, minHeight: 40, padding: '8px 10px', border: `1px solid ${colors.border}`, borderRadius: 8, fontSize: 14 }}>
          {dates.map((d) => <option key={d} value={d}>{istDateLabel(new Date(`${d}T12:00:00Z`), { weekday: 'short', day: 'numeric', month: 'short' })}</option>)}
        </select>
        {day?.actor && <span style={{ fontSize: 12, color: colors.muted }}>Loaded by {day.actor}</span>}
        {day?.refilled > 0 && <span style={{ fontSize: 12, color: colors.muted }}>· includes {day.refilled} pcs refilled mid-service</span>}
      </div>

      {!day?.returns && (
        <div style={{ ...card, background: '#FFF8E1', border: '1px solid #E0B100', fontSize: 12.5, color: '#6b5200' }}>
          No closing count for this day yet, so returns are treated as zero and the sold figures are the maximum possible.
        </div>
      )}

      {/* Loading vs return, per stock item */}
      <div style={{ ...card, padding: 0, overflow: 'hidden' }}>
        <table style={{ width: '100%', borderCollapse: 'collapse' }}>
          <thead><tr><th style={th}>Stock item</th><th style={{ ...th, textAlign: 'right' }}>Loaded</th><th style={{ ...th, textAlign: 'right' }}>Returned</th><th style={{ ...th, textAlign: 'right' }}>Sold (pcs)</th></tr></thead>
          <tbody>
            {Object.keys(t?.soldPieces || {}).map((k) => (
              <tr key={k}>
                <td style={td}>{label(k)}</td>
                <td style={{ ...td, textAlign: 'right' }}>{r0(Number(day.loading?.[k] || 0))}</td>
                <td style={{ ...td, textAlign: 'right' }}>{day.returns ? r0(Number(day.returns?.[k] || 0)) : '—'}</td>
                <td style={{ ...td, textAlign: 'right', fontWeight: 700 }}>{r0(t.soldPieces[k])}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>

      {/* Category breakdown */}
      <div style={{ ...card, padding: 0, overflow: 'hidden' }}>
        <table style={{ width: '100%', borderCollapse: 'collapse' }}>
          <thead><tr><th style={th}>Category</th><th style={{ ...th, textAlign: 'right' }}>Plates</th><th style={{ ...th, textAlign: 'right' }}>Revenue</th></tr></thead>
          <tbody>
            {t.rows.map((r) => (
              <tr key={`${r.cat}-${r.sk}`}>
                <td style={td}>
                  {r.cat} <span style={{ color: colors.muted }}>{label(r.sk)}</span>
                  {r.source === 'residual' && <span style={{ fontSize: 10, color: colors.muted, marginLeft: 6 }}>derived</span>}
                  {r.negative && <span style={{ fontSize: 10, color: colors.red, marginLeft: 6, fontWeight: 700 }}>check counts</span>}
                </td>
                <td style={{ ...td, textAlign: 'right' }}>{n1(r.plates)}</td>
                <td style={{ ...td, textAlign: 'right' }}>₹{r0(r.revenue)}</td>
              </tr>
            ))}
            <tr><td style={{ ...td, fontWeight: 800, background: '#F6F8FB' }}>Total</td>
              <td style={{ ...td, textAlign: 'right', fontWeight: 800, background: '#F6F8FB' }}>{n1(t.plates)}</td>
              <td style={{ ...td, textAlign: 'right', fontWeight: 800, background: '#F6F8FB' }}>₹{r0(t.revenue)}</td></tr>
          </tbody>
        </table>
      </div>

      {/* Average realised price */}
      <div style={{ ...card }}>
        <div style={{ fontSize: 11, color: colors.muted, fontWeight: 700, marginBottom: 8 }}>AVERAGE PRICE PER PLATE</div>
        <div style={{ display: 'grid', gridTemplateColumns: `repeat(${Math.min(3, Object.keys(t.byType).length + 1)}, 1fr)`, gap: 8 }}>
          {Object.entries(t.byType).map(([k, v]) => (
            <div key={k} style={{ background: '#F6F8FB', borderRadius: 8, padding: 10, textAlign: 'center' }}>
              <div style={{ fontSize: 11, color: colors.muted }}>{label(k)}</div>
              <div style={{ fontSize: 16, fontWeight: 800 }}>₹{v.plates ? (v.revenue / v.plates).toFixed(2) : '0.00'}</div>
            </div>
          ))}
          <div style={{ background: '#F6F8FB', borderRadius: 8, padding: 10, textAlign: 'center' }}>
            <div style={{ fontSize: 11, color: colors.muted }}>Overall</div>
            <div style={{ fontSize: 16, fontWeight: 800 }}>₹{t.plates ? (t.revenue / t.plates).toFixed(2) : '0.00'}</div>
          </div>
        </div>
      </div>

      {/* Gap */}
      {t.gap != null && (
        <div style={{ ...card, background: t.status === 'ok' ? '#F0FFF4' : t.status === 'warn' ? '#FFFAF0' : '#FFF5F5', border: `1px solid ${t.status === 'ok' ? '#9AE6B4' : t.status === 'warn' ? '#FBD38D' : '#FEB2B2'}` }}>
          <div style={{ fontSize: 13, fontWeight: 800, marginBottom: 4, color: t.status === 'ok' ? '#276749' : t.status === 'warn' ? '#744210' : '#742A2A' }}>
            {t.status === 'ok' ? '✅ Takings match' : t.status === 'warn' ? '⚠️ Small gap' : '🚨 Significant gap'}
          </div>
          <div style={{ fontSize: 13, color: colors.ink }}>
            Expected ₹{r0(t.revenue)} · counted ₹{r0(t.collected)}
            {t.gap > 0 ? ` · missing ₹${r0(t.gap)}` : t.gap < 0 ? ` · ₹${r0(-t.gap)} over` : ''}
          </div>
        </div>
      )}

      {/* History */}
      <div style={{ ...card, padding: 0, overflow: 'hidden' }}>
        <div style={{ padding: '10px 12px', fontSize: 11, fontWeight: 700, color: colors.muted, background: '#F6F8FB' }}>LAST {history.length} DAYS</div>
        <div style={{ overflowX: 'auto' }}>
          <table style={{ width: '100%', borderCollapse: 'collapse', minWidth: 420 }}>
            <thead><tr><th style={th}>Date</th><th style={{ ...th, textAlign: 'right' }}>Plates</th><th style={{ ...th, textAlign: 'right' }}>Expected</th><th style={{ ...th, textAlign: 'right' }}>Counted</th><th style={{ ...th, textAlign: 'right' }}>Gap</th></tr></thead>
            <tbody>
              {history.map((h) => (
                <tr key={h.date} onClick={() => setDate(h.date)} style={{ cursor: 'pointer', background: h.date === activeDate ? '#F6F8FB' : undefined }}>
                  <td style={td}>{istDateLabel(new Date(`${h.date}T12:00:00Z`), { day: 'numeric', month: 'short' })}</td>
                  <td style={{ ...td, textAlign: 'right' }}>{n1(h.plates)}</td>
                  <td style={{ ...td, textAlign: 'right' }}>₹{r0(h.revenue)}</td>
                  <td style={{ ...td, textAlign: 'right' }}>{h.collected == null ? '—' : `₹${r0(h.collected)}`}</td>
                  <td style={{ ...td, textAlign: 'right', fontWeight: 700, color: h.gap == null ? colors.muted : h.gap <= 0 ? '#276749' : h.gap <= 200 ? '#744210' : '#C8102E' }}>
                    {h.gap == null ? '—' : `₹${r0(h.gap)}`}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </div>
    </div>
  );
}
