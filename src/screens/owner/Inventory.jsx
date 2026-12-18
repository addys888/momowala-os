import { OwnerLoadingHistory } from '../../components/OwnerLoadingHistory';
import { OpeningInventory } from '../../components/OpeningInventory';
import { useState } from 'react';
import { Plus, Trash2, Edit3 } from 'lucide-react';
import { pushMenus } from '../../lib/store';
import { TODAY, WARE_TYPES, adminBtn, brand, partnerColors as colors, editInput, editLabel, istTime, menuFor, stockModeFor, warePacksFor, wareLedger, slugify } from '../../core';
import { EditModalShell, SectionHeader } from '../../components/shared';

function InventoryView({ state, updateState, cartId, inv, stockTypes = [] }) {
  const [showPlates, setShowPlates] = useState(false);
  const [showTypes, setShowTypes] = useState(false);
  const [editCons, setEditCons] = useState(null); // { key?, name, unit, stock } | null
  const setCartInv = async (newInv, extra, ops) => (await updateState({ inventory: { ...state.inventory, [cartId]: newInv }, ...extra }, ops ? [{ kind: 'inventory', payload: { cartId, ops, expected: inv } }] : []));
  const cartStockLogs = state.stockLogs.filter(l => l.cartId === cartId);
  const cartLoadLogs = state.cartLoadings.filter(l => l.cartId === cartId);
  const labelFor = (key) => stockTypes.find(st => st.key === key)?.label || key;
  const mode = stockModeFor(state, cartId);
  const setStockMode = async (m) => {
    const menu = menuFor(state, cartId);
    const newMenus = { ...state.menus, [cartId]: { ...menu, stockMode: m } };
    if (!(await updateState({ menus: newMenus }))) return;
    pushMenus(newMenus, cartId);
  };

  const setStockTypes = async (next) => {
    const menu = menuFor(state, cartId);
    const newInv = { ...inv };
    const newOps = {};
    next.forEach(st => { if (!newInv[st.key]) { newInv[st.key] = { freezer: 0, cart: 0 }; newOps[st.key] = { df: 0, dc: 0 }; } });
    const newMenus = { ...state.menus, [cartId]: { ...menu, stockTypes: next } };
    return (await updateState({
      menus: newMenus,
      inventory: { ...state.inventory, [cartId]: newInv },
    }, Object.keys(newOps).length ? [{ kind: 'inventory', payload: { cartId, ops: newOps, expected: inv } }] : []));
  };

  // Record a plate handover to staff (theft-audit supply). Appends a
  // PLATE_SUPPLY stock logs (synced, append-only) — one row per ware type
  // handed over (small plates / large plates / glasses); saves changed packet
  // sizes to the cart's menu config.
  const supplyWare = async (entries, packSizes) => {
    const logs = entries
      .filter(e => e.packets > 0 && e.perPacket > 0)
      .map((e, i) => ({ id: Date.now() + i, cartId, date: TODAY, time: istTime(), type: 'PLATE_SUPPLY', item: e.key, qty: e.packets * e.perPacket, note: `${e.packets} packet${e.packets > 1 ? 's' : ''} × ${e.perPacket}` }));
    if (!logs.length) { setShowPlates(false); return; }
    const menu = menuFor(state, cartId);
    const savedPacks = warePacksFor(state, cartId);
    const packsChanged = WARE_TYPES.some(w => packSizes[w.key] !== savedPacks[w.key]);
    const newMenus = packsChanged ? { ...state.menus, [cartId]: { ...menu, warePacks: packSizes } } : null;
    if (!(await updateState({
      stockLogs: [...state.stockLogs, ...logs],
      ...(newMenus ? { menus: newMenus } : {}),
    }))) return;
    if (newMenus) pushMenus(newMenus, cartId);
    setShowPlates(false);
  };

  // Undo a wrong handover by posting a REVERSING entry (negative qty), never a
  // delete. A hard delete resurrects: the append-only sync re-adds it from any
  // device that still has the row cached. A reversal is itself append-only, so
  // the +qty and −qty always sum to zero on every device — permanent. The
  // reversed original's id is stored in the note (↩#<id>) so the list hides it.
  const undoSupply = async (log) => {
    const w = WARE_TYPES.find(t => t.key === log.item);
    if (!confirm(`Undo this handover — ${log.qty} × ${w?.label || log.item}? This posts a reversing entry; re-enter the correct numbers after.`)) return;
    const reversal = { id: Date.now(), cartId, date: log.date, time: istTime(), type: 'PLATE_SUPPLY', item: log.item, qty: -(log.qty || 0), note: `↩#${log.id} reversed (${log.note || ''})` };
    (await updateState({ stockLogs: [...state.stockLogs, reversal] }));
  };

  // Correct / hard-reset a stock type's CART count after a miscount or mishap.
  // Sets the cart piece count to the true number via an ATOMIC absolute set
  // (cset), and logs a CART_ADJUST entry for the audit trail. This is the momo
  // equivalent of the plate/glass reset on Home.
  const correctCart = async (type) => {
    const cur = inv[type]?.cart ?? 0;
    const raw = window.prompt(`Recount "${labelFor(type)}" on the cart.\nSystem shows ${cur} pcs. Enter the TRUE count now (0 to reset):`, '0');
    if (raw === null) return;
    const target = parseInt(raw, 10);
    if (!Number.isFinite(target) || target < 0) { alert('Enter a valid number (0 or more).'); return; }
    const delta = target - cur;
    if (delta === 0) return;
    const newInv = { ...inv, [type]: { ...(inv[type] || { freezer: 0, cart: 0 }), cart: target } };
    const log = { id: Date.now(), cartId, date: TODAY, time: istTime(), type: 'CART_ADJUST', item: type, qty: delta, note: `Cart recount → set to ${target} (${delta > 0 ? '+' : ''}${delta})` };
    if (!(await setCartInv(newInv, { cartLoadings: [...state.cartLoadings, log] }, { [type]: { cset: target } }))) return;
  };

  const saveConsumable = async ({ key, name, unit, stock }) => {
    const cons = { ...(inv.consumables || {}) };
    const k = key || slugify(name) || ('c' + Date.now());
    const prev = cons[k] || { perOrder: 0 };
    cons[k] = { ...prev, name: name.trim(), unit: (unit || '').trim() || 'pcs', stock: parseFloat(stock) || 0 };
    if (!(await updateState({ inventory: { ...state.inventory, [cartId]: { ...inv, consumables: cons } } }, [{ kind: 'consumables', payload: { cartId, value: cons } }]))) return;
    setEditCons(null);
  };
  const removeConsumable = async (key) => {
    if (!confirm('Remove this consumable/supply item?')) return;
    const cons = { ...(inv.consumables || {}) };
    delete cons[key];
    if (!(await updateState({ inventory: { ...state.inventory, [cartId]: { ...inv, consumables: cons } } }, [{ kind: 'consumables', payload: { cartId, value: cons } }]))) return;
  };

  return (
    <div>
      <div className="inventory-summary">{[['On cart',stockTypes.reduce((n,t)=>n+(inv?.[t.key]?.cart || 0),0)],['Tracked items',stockTypes.length]].map(([label,value])=><div key={label}><span>{label}</span><strong>{value.toLocaleString('en-IN')}</strong></div>)}</div>
      <OwnerLoadingHistory key={`history-${cartId}`} cartId={cartId} stockTypes={stockTypes}/>
      <OpeningInventory key={cartId} cartId={cartId} cart={state.carts.find(c=>c.id===cartId)} stockTypes={stockTypes} />
      <SectionHeader title="Stock" subtitle={mode === 'momo' ? 'Cart stock · Plates · Consumables' : 'Consumables & supplies'} />

      {/* Stock-tracking mode — controls whether the piece-counted cart stock +
          plate audit flow shows, or just the generic consumables model. */}
      <div style={{ display: 'flex', gap: 8, marginBottom: 16 }}>
        {[{ v: 'simple', t: 'Supplies only' }, { v: 'momo', t: 'Pieces + plates' }].map(o => (
          <button key={o.v} onClick={() => mode !== o.v && setStockMode(o.v)}
            style={{ flex: 1, padding: '8px 10px', borderRadius: 10, fontSize: 12.5, fontWeight: 700, cursor: 'pointer',
              border: `2px solid ${mode === o.v ? brand.navy : colors.border}`,
              background: mode === o.v ? '#F0F5FB' : '#fff', color: mode === o.v ? brand.navy : colors.muted }}>
            {o.t}
          </button>
        ))}
      </div>

      {mode === 'momo' && (<>
      {/* Plate handover — the theft-audit supply. Every momo portion leaves on a
          plate, so the plate count independently validates punched orders. */}
      {(() => {
        const led = wareLedger(state, cartId, TODAY);
        const active = WARE_TYPES.filter(w => led[w.key].supplied > 0 || led[w.key].opening > 0);
        return (
          <button onClick={() => setShowPlates(true)}
            style={{ width: '100%', background: '#fff', color: colors.ink, padding: 14, borderRadius: 12, border: `1.5px solid ${colors.ink}`, fontWeight: 700, fontSize: 14, cursor: 'pointer', marginBottom: 16, display: 'flex', alignItems: 'center', justifyContent: 'center', gap: 8, flexWrap: 'wrap' }}>
            🍽️ Give Plates / Glasses to Staff{active.length > 0 ? ` — should remain: ${active.map(w => `${w.short} ${led[w.key].expected}`).join(' · ')}` : ''}
          </button>
        );
      })()}

      {showPlates && <WareSupplyModal packSizes={warePacksFor(state, cartId)} onAdd={supplyWare} onClose={() => setShowPlates(false)} />}

      {/* Today's handovers — undo an accidental / wrong entry (posts a reversal).
          Hide reversal rows (qty ≤ 0) and any original that's been reversed. */}
      {(() => {
        const reversedIds = new Set();
        (state.stockLogs || []).forEach(l => { if (l.cartId === cartId && l.type === 'PLATE_SUPPLY') { const m = /↩#(\d+)/.exec(l.note || ''); if (m) reversedIds.add(Number(m[1])); } });
        const todaySupplies = (state.stockLogs || []).filter(l => l.cartId === cartId && l.type === 'PLATE_SUPPLY' && l.date === TODAY && (l.qty || 0) > 0 && !reversedIds.has(l.id));
        if (!todaySupplies.length) return null;
        return (
          <div style={{ background: '#fff', borderRadius: 12, border: `1px solid ${colors.border}`, marginBottom: 16, overflow: 'hidden' }}>
            <div style={{ padding: '10px 16px', background: '#FAF8F2', fontSize: 10.5, fontWeight: 650, letterSpacing: 0.8, color: colors.muted }}>TODAY'S PLATE / GLASS HANDOVERS</div>
            {todaySupplies.map(l => {
              const w = WARE_TYPES.find(t => t.key === l.item);
              return (
                <div key={l.id} style={{ display: 'flex', alignItems: 'center', gap: 8, padding: '10px 16px', borderTop: `1px solid ${colors.border}` }}>
                  <div style={{ flex: 1 }}>
                    <div style={{ fontWeight: 700, fontSize: 13.5 }}>{w?.label || l.item} — {l.qty}</div>
                    <div style={{ fontSize: 11, color: colors.muted }}>{l.note} · {l.time}</div>
                  </div>
                  <button onClick={() => undoSupply(l)} title="Undo this handover" style={{ background: '#fff', border: `1px solid ${colors.border}`, padding: 7, borderRadius: 8, cursor: 'pointer', display: 'flex' }}><Trash2 size={14} color={colors.red} /></button>
                </div>
              );
            })}
          </div>
        );
      })()}
      {showTypes && <StockTypesModal stockTypes={stockTypes} onSave={setStockTypes} onClose={() => setShowTypes(false)} />}

      {/* What the cart is carrying. Raw stock is assumed always on hand, so
          there is no freezer stage: the opening load above sets these counts,
          sales draw them down, and the closing count returns them. */}
      <div style={{ background: '#fff', borderRadius: 12, padding: 16, border: `1px solid ${colors.border}`, marginBottom: 16 }}>
        <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: 12 }}>
          <div style={{ fontSize: 11, color: colors.muted, letterSpacing: 1, fontWeight: 700 }}>ON CART NOW</div>
          <button onClick={() => setShowTypes(true)} style={{ ...adminBtn, color: brand.navy }}>Edit stock types</button>
        </div>
        {stockTypes.map(st => <CartStockItem key={st.key} label={st.label} cart={inv[st.key]?.cart ?? 0} onCorrect={() => correctCart(st.key)} />)}
        {stockTypes.length === 0 && <div style={{ padding: 16, textAlign: 'center', color: colors.muted, fontSize: 13 }}>No stock types yet. Tap "Edit stock types" to add the items this cart carries.</div>}
      </div>
      </>)}

      {/* Consumables & supplies — owner-managed */}
      <div style={{ background: '#fff', borderRadius: 12, padding: 16, border: `1px solid ${colors.border}`, marginBottom: 16 }}>
        <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: 12 }}>
          <div style={{ fontSize: 11, color: colors.muted, letterSpacing: 1, fontWeight: 700 }}>CONSUMABLES & SUPPLIES</div>
          <button onClick={() => setEditCons({ name: '', unit: '', stock: '' })} style={{ ...adminBtn, color: brand.navy, display: 'flex', alignItems: 'center', gap: 4 }}><Plus size={14}/> Add</button>
        </div>
        {Object.entries(inv.consumables || {}).map(([key, item]) => (
          <div key={key} style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', padding: '10px 0', borderBottom: `1px solid ${colors.border}` }}>
            <div style={{ fontSize: 14, fontWeight: 600, textTransform: item.name ? 'none' : 'capitalize' }}>{item.name || key}</div>
            <div style={{ display: 'flex', alignItems: 'center', gap: 10 }}>
              <div style={{ fontWeight: 650 }}>{(item.stock ?? 0).toFixed(item.unit === 'L' ? 2 : 0)} <span style={{ fontSize: 11, color: colors.muted, fontWeight: 600 }}>{item.unit}</span></div>
              <button onClick={() => setEditCons({ key, name: item.name || key, unit: item.unit || '', stock: item.stock ?? 0 })} title="Edit" style={{ background: '#fff', border: `1px solid ${colors.border}`, padding: 6, borderRadius: 8, cursor: 'pointer', display: 'flex' }}><Edit3 size={13}/></button>
              <button onClick={() => removeConsumable(key)} title="Remove" style={{ background: '#fff', border: `1px solid ${colors.border}`, padding: 6, borderRadius: 8, cursor: 'pointer', display: 'flex' }}><Trash2 size={13} color={colors.red}/></button>
            </div>
          </div>
        ))}
        {Object.keys(inv.consumables || {}).length === 0 && <div style={{ padding: 12, textAlign: 'center', color: colors.muted, fontSize: 13 }}>No consumables yet. Tap Add (oil, cheese, French fries, …).</div>}
      </div>
      {editCons && <ConsumableModal initial={editCons} onSave={saveConsumable} onClose={() => setEditCons(null)} />}

      {/* Recent Logs */}
      <SectionHeader title="Activity Log" />
      <div style={{ background: '#fff', borderRadius: 12, border: `1px solid ${colors.border}`, overflow: 'hidden' }}>
        {[...cartStockLogs, ...cartLoadLogs].sort((a, b) => `${b.date || ''} ${b.time || ''}`.localeCompare(`${a.date || ''} ${a.time || ''}`) || b.id - a.id).slice(0, 8).map(log => (
          <div key={log.id} style={{ padding: '12px 16px', borderBottom: `1px solid ${colors.border}`, display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
            <div>
              <div style={{ fontSize: 10, color: colors.muted, letterSpacing: 1, fontWeight: 700 }}>{log.type.replace('_', ' ')}</div>
              <div style={{ fontSize: 13, marginTop: 2 }}>{log.note}</div>
            </div>
            <div style={{ fontSize: 11, color: colors.muted }}>{log.date} · {log.time} IST</div>
          </div>
        ))}
        {cartStockLogs.length === 0 && cartLoadLogs.length === 0 && (
          <div style={{ padding: 32, textAlign: 'center', color: colors.muted, fontSize: 14 }}>No activity logged yet</div>
        )}
      </div>
    </div>
  );
}


// One stock type's live count on the cart. No freezer stage and no transfers:
// the opening load sets it, sales draw it down, the closing count clears it.
// "Recount" stays, for the days the physical count and the app disagree.
function CartStockItem({ label, cart, onCorrect }) {
  return (
    <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 10, padding: '12px 0', borderBottom: `1px solid ${colors.border}` }}>
      <div>
        <div style={{ fontWeight: 700 }}>{label}</div>
        <div style={{ fontSize: 11.5, color: cart === 0 ? colors.red : colors.muted, fontWeight: 600 }}>{cart === 0 ? 'Cart empty' : 'On cart'}</div>
      </div>
      <div style={{ display: 'flex', alignItems: 'center', gap: 10 }}>
        <div style={{ fontWeight: 700, fontSize: 16 }}>{cart}<span style={{ fontSize: 11, color: colors.muted, fontWeight: 600 }}> pcs</span></div>
        <button onClick={onCorrect} style={{ ...adminBtn, color: brand.navy }}>Recount</button>
      </div>
    </div>
  );
}

function ConsumableModal({ initial, onSave, onClose }) {
  const [name, setName] = useState(initial.name || '');
  const [unit, setUnit] = useState(initial.unit || '');
  const [stock, setStock] = useState(initial.stock === '' || initial.stock == null ? '' : String(initial.stock));
  const [error, setError] = useState('');
  const submit = async () => {
    if (!name.trim()) { setError('Enter a name.'); return; }
    (await onSave({ key: initial.key, name, unit, stock }));
  };
  return (
    <EditModalShell title={initial.key ? `Edit ${initial.name}` : 'Add consumable / supply'} onClose={onClose} onSave={submit} error={error}>
      <div style={editLabel}>NAME</div>
      <input value={name} onChange={e => setName(e.target.value)} placeholder="e.g. French fries" style={editInput} />
      <div style={{ display: 'flex', gap: 10 }}>
        <div style={{ flex: 1 }}>
          <div style={editLabel}>UNIT</div>
          <input value={unit} onChange={e => setUnit(e.target.value)} placeholder="e.g. packet / kg / L" style={editInput} />
        </div>
        <div style={{ flex: 1 }}>
          <div style={editLabel}>IN STOCK</div>
          <input type="number" inputMode="decimal" value={stock} onChange={e => setStock(e.target.value)} placeholder="0" style={editInput} />
        </div>
      </div>
      <div style={{ fontSize: 12, color: colors.muted }}>Tip: French fries come as a 2.5 kg packet — set unit "packet" and stock the number of packets you hold.</div>
    </EditModalShell>
  );
}

// Add / rename / remove the stock types this cart carries.

function StockTypesModal({ stockTypes, onSave, onClose }) {
  const [rows, setRows] = useState(stockTypes.map(st => ({ ...st })));
  const [name, setName] = useState('');
  const add = () => {
    const label = name.trim();
    if (!label) return;
    const key = slugify(label) || `s${Date.now().toString(36)}`;
    if (rows.some(r => r.key === key)) { setName(''); return; }
    setRows([...rows, { key, label }]);
    setName('');
  };
  return (
    <div style={{ position: 'fixed', inset: 0, background: 'rgba(10,47,92,0.45)', backdropFilter: 'blur(6px)', WebkitBackdropFilter: 'blur(6px)', zIndex: 50, display: 'flex', alignItems: 'center', justifyContent: 'center', padding: 20 }} onClick={onClose}>
      <div style={{ background: '#fff', borderRadius: 18, padding: 24, width: '100%', maxWidth: 440, maxHeight: '88vh', overflowY: 'auto', boxShadow: '0 20px 60px rgba(10,47,92,0.35)' }} onClick={e => e.stopPropagation()}>
        <div style={{ fontSize: 20, fontWeight: 650, marginBottom: 4, color: brand.navy }}>Stock types</div>
        <div style={{ fontSize: 12, color: colors.muted, marginBottom: 16 }}>The items this cart carries (e.g. Veg Momo, Paneer Momo). Menu items link to these for stock counting.</div>
        {rows.map((r, i) => (
          <div key={r.key} style={{ display: 'flex', gap: 8, alignItems: 'center', marginBottom: 10 }}>
            <input value={r.label} onChange={e => setRows(rows.map((x, j) => j === i ? { ...x, label: e.target.value } : x))} style={{ ...editInput, marginBottom: 0 }} />
            <button onClick={() => setRows(rows.filter((_, j) => j !== i))} style={{ background: '#fff', border: `1px solid ${colors.border}`, padding: 9, borderRadius: 8, cursor: 'pointer', display: 'flex' }}><Trash2 size={15} color={colors.red}/></button>
          </div>
        ))}
        <div style={{ display: 'flex', gap: 8, marginBottom: 16 }}>
          <input value={name} onChange={e => setName(e.target.value)} onKeyDown={e => e.key === 'Enter' && add()} placeholder="New stock type, e.g. Chicken Momo" style={{ ...editInput, marginBottom: 0 }} />
          <button onClick={add} style={{ ...adminBtn, color: brand.navy }}><Plus size={16}/></button>
        </div>
        <div style={{ display: 'flex', gap: 10 }}>
          <button onClick={onClose} style={{ flex: 1, padding: 14, background: '#fff', border: `1px solid ${brand.border}`, borderRadius: 10, fontWeight: 600, cursor: 'pointer', color: brand.text }}>Cancel</button>
          <button onClick={async () => { if ((await onSave(rows.filter(r => r.label.trim()).map(r => ({ key: r.key, label: r.label.trim() })))) !== false) onClose(); }} style={{ flex: 2, padding: 14, background: brand.navy, color: '#fff', border: 'none', borderRadius: 10, fontWeight: 700, cursor: 'pointer' }}>Save</button>
        </div>
      </div>
    </div>
  );
}


function WareSupplyModal({ packSizes, onAdd, onClose }) {
  // One row per ware type: packets given × plates(or glasses)/packet.
  const [packets, setPackets] = useState(() => Object.fromEntries(WARE_TYPES.map(w => [w.key, ''])));
  const [perPack, setPerPack] = useState(() => Object.fromEntries(WARE_TYPES.map(w => [w.key, String(packSizes[w.key] || 24)])));
  const clean = (v) => v.replace(/\D/g, '').slice(0, 4);
  const entries = WARE_TYPES.map(w => ({ key: w.key, label: w.label, packets: parseInt(packets[w.key]) || 0, perPacket: parseInt(perPack[w.key]) || 0 }));
  const totalUnits = entries.reduce((s, e) => s + e.packets * e.perPacket, 0);
  const submit = () => onAdd(entries, Object.fromEntries(entries.map(e => [e.key, e.perPacket || 24])));

  const numInput = { width: '100%', padding: '10px 12px', border: `2px solid ${colors.border}`, borderRadius: 10, fontSize: 15, fontWeight: 700, boxSizing: 'border-box', textAlign: 'right' };

  return (
    <div style={{ position: 'fixed', inset: 0, background: 'rgba(10,47,92,0.45)', backdropFilter: 'blur(6px)', WebkitBackdropFilter: 'blur(6px)', zIndex: 50, display: 'flex', alignItems: 'center', justifyContent: 'center', padding: 20 }} onClick={onClose}>
      <div style={{ background: '#fff', borderRadius: 18, padding: 24, width: '100%', maxWidth: 440, maxHeight: '88vh', overflowY: 'auto', boxShadow: '0 20px 60px rgba(10,47,92,0.35)' }} onClick={e => e.stopPropagation()}>
        <div style={{ fontSize: 20, fontWeight: 650, marginBottom: 4 }}>🍽️ Give Plates / Glasses to Staff</div>
        <div style={{ fontSize: 12, color: colors.muted, marginBottom: 16 }}>Half momo → 6" plate · Full momo → 7" plate · Mocktail → 350ml glass. The counts independently check that every serving was punched. Leave a row blank if none given.</div>

        <div style={{ display: 'flex', gap: 10, marginBottom: 4, fontSize: 11, color: colors.muted, fontWeight: 700 }}>
          <div style={{ flex: 1.4 }}>ITEM</div>
          <div style={{ width: 84, textAlign: 'right' }}>PACKETS</div>
          <div style={{ width: 84, textAlign: 'right' }}>PER PACKET</div>
        </div>
        {WARE_TYPES.map(w => (
          <div key={w.key} style={{ display: 'flex', gap: 10, alignItems: 'center', marginBottom: 10 }}>
            <div style={{ flex: 1.4, fontSize: 13, fontWeight: 700 }}>{w.label}</div>
            <input type="number" inputMode="numeric" value={packets[w.key]} onChange={e => setPackets(p => ({ ...p, [w.key]: clean(e.target.value) }))} placeholder="0" style={{ ...numInput, width: 84, flexShrink: 0 }} />
            <input type="number" inputMode="numeric" value={perPack[w.key]} onChange={e => setPerPack(p => ({ ...p, [w.key]: clean(e.target.value) }))} style={{ ...numInput, width: 84, flexShrink: 0 }} />
          </div>
        ))}

        <div style={{ background: colors.paper, borderRadius: 10, padding: '10px 14px', display: 'flex', justifyContent: 'space-between', alignItems: 'center', margin: '6px 0 16px' }}>
          <span style={{ fontSize: 12, color: colors.muted, fontWeight: 700 }}>TOTAL HANDED OVER</span>
          <span style={{ fontSize: 15, fontWeight: 700 }}>{entries.filter(e => e.packets > 0).map(e => `${WARE_TYPES.find(w => w.key === e.key).short} ${e.packets * e.perPacket}`).join(' · ') || 0}</span>
        </div>

        <div style={{ display: 'flex', gap: 10 }}>
          <button onClick={onClose} style={{ flex: 1, padding: 14, background: '#fff', border: `1px solid ${colors.border}`, borderRadius: 10, fontWeight: 600, cursor: 'pointer' }}>Cancel</button>
          <button onClick={submit} disabled={totalUnits === 0} style={{ flex: 2, padding: 14, background: totalUnits === 0 ? colors.border : colors.ink, color: colors.primary, border: 'none', borderRadius: 10, fontWeight: 700, cursor: totalUnits === 0 ? 'not-allowed' : 'pointer' }}>Confirm Handover</button>
        </div>
      </div>
    </div>
  );
}

// ─── OWNER: RECONCILIATION ───

export { InventoryView, CartStockItem, ConsumableModal, StockTypesModal, WareSupplyModal };
