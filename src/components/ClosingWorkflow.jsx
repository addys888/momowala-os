import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { supabase } from '../lib/supabase';
import { closingVariance } from '../lib/closingVariance';
import { menuIndex, platesFromOrders, RESIDUAL_CAT } from '../lib/dailyTracker';
import { nativeCommand } from '../lib/nativeApp';

async function rpc(name, args) {
 const {data,error}=await supabase.rpc(name,args); if(error)throw error; return data;
}
export function ClosingWorkflow({cartId,owner=false,expanded=false,onOpen,menu=null,orders=[]}) {
 const [data,setData]=useState(null),[error,setError]=useState(''),[busy,setBusy]=useState(false);
 const [cash,setCash]=useState(''),[counts,setCounts]=useState({}),[notes,setNotes]=useState('');
 const [plates,setPlates]=useState({}),[expected,setExpected]=useState(null);
 const [editing,setEditing]=useState(false),[enabled,setEnabled]=useState(false),[time,setTime]=useState('22:00');

 const settingsRevision=useRef(0);
 const [managerOpen,setManagerOpen]=useState(false);
 const [review,setReview]=useState(false); const request=useRef(null),epoch=useRef(0);
 const load=useCallback(async()=>{
  const version=++epoch.current;
  try {
   const next=await rpc('app_closing_status',{p_cart_id:cartId});
   if(version!==epoch.current)return;
   next.settings={...next.settings,enabled:next.settings?.enabled===true,closing_time:next.settings?.closing_time||'22:00:00',revision:next.settings?.revision??0};
   setData(next);setError('');
   // Only confirmed server state controls which native closing alerts may ring.
   const alerts=next.reports.filter(r=>owner?r.submitted_at&&!r.owner_read_at:next.settings.enabled&&next.canSubmit&&!r.submitted_at&&r.reminderKey)
    .map(r=>({key:owner?`closing-owner-${r.id}`:r.reminderKey,title:owner?'Closing report ready':'Submit closing counts',body:owner?`${r.submitted_name} submitted ${r.business_date}. Review in Reconcile.`:`${r.business_date}: count cash and remaining stock. Tap Start report to pause the alarm. Submit to finish.`}));
   // Explicitly clear completed alerts even if an older app lost their cart mapping.
   for(const r of next.reports) {
    if(r.owner_read_at)nativeCommand('acknowledgePartner',{key:`closing-owner-${r.id}`});
    if(r.submitted_at)nativeCommand('acknowledgePartner',{key:`closing-manager-${r.id}-${next.managerRevision}-${next.settings.revision}`});
   }
   nativeCommand('syncClosingAlerts',{cartId,alerts});
  } catch(e) {
   if(version!==epoch.current)return;
   if(e.code==='42501'&&!owner){setData(null);nativeCommand('syncClosingAlerts',{cartId,alerts:[]});}
   else setError(e.message||'Could not load closing status.');
  }
 },[cartId,owner]);
 useEffect(()=>{void load();const timer=setInterval(()=>{if(!document.hidden)void load();},15000);window.addEventListener('online',load);return()=>{epoch.current++;clearInterval(timer);window.removeEventListener('online',load);};},[load]);
 useEffect(()=>{const show=()=>{nativeCommand('acknowledgeManagerAlerts');setManagerOpen(true);};window.addEventListener('mw:open-closing',show);return()=>window.removeEventListener('mw:open-closing',show);},[]);
 const pending=data?.reports.find(r=>!r.submitted_at);

 // Plates sold in every category the cart's own menu defines, except the residual
 // one the tracker works out from the stock movement. Punched orders prefill each
 // box so the manager confirms a number instead of inventing it.
 const soldRows=useMemo(()=>{
  if(!menu||!pending)return [];
  const idx=menuIndex(menu);
  const dayOrders=(orders||[]).filter(o=>o?.date===pending.business_date);
  const punched=platesFromOrders(dayOrders,idx);
  const labels=new Map((pending.stock_types||[]).map(t=>[t.key,t.label]));
  const residual=idx.cats.has(RESIDUAL_CAT)?RESIDUAL_CAT:[...idx.cats.keys()][0];
  const rows=[];
  for(const [cat,byKey] of idx.cats) {
   if(cat===residual)continue;
   for(const sk of byKey.keys())rows.push({cat,sk,label:`${cat} · ${labels.get(sk)||sk}`,suggested:Number(punched[cat]?.[sk]?.plates)||0});
  }
  return rows;
 },[menu,orders,pending]);
 const platesDraft=useMemo(()=>{
  const out={};
  for(const row of soldRows) {
   const edited=plates[row.cat]?.[row.sk];
   out[row.cat]={...out[row.cat],[row.sk]:edited===undefined||edited===''?row.suggested:edited};
  }
  return out;
 },[soldRows,plates]);
 const platesValid=soldRows.every(r=>{const v=Number(platesDraft[r.cat]?.[r.sk]);return Number.isInteger(v)&&v>=0;});
 useEffect(()=>{setCash('');setCounts({});setNotes('');setPlates({});setExpected(null);setReview(false);request.current=null;},[pending?.id]);
 const saveSettings=async()=>{
  setBusy(true);setError('');try{await rpc('app_save_closing_settings',{p_cart_id:cartId,p_enabled:enabled,p_time:time,p_revision:settingsRevision.current});setEditing(false);await load();}catch(e){setError(e.message);}finally{setBusy(false);}
 };
 // The server recomputes the expected remaining stock and refuses a submission
 // that was prepared against a different figure, so fetch it at review time.
 const reviewCounts=async()=>{
  setBusy(true);setError('');
  try{setExpected(await rpc('app_closing_stock_check',{p_cart_id:cartId,p_report_id:pending.id}));setReview(true);}
  catch(e){setError(e.message||'Could not read the expected stock counts.');}finally{setBusy(false);}
 };
 const submit=async()=>{
  setBusy(true);setError('');
  const quantities=Object.fromEntries((pending.stock_types||[]).map(t=>[t.key,Number(counts[t.key])]));
  const sold=Object.fromEntries(Object.entries(platesDraft).map(([cat,byKey])=>[cat,Object.fromEntries(Object.entries(byKey).map(([k,v])=>[k,Number(v)]))]).filter(([,byKey])=>Object.keys(byKey).length));
  const payload={p_cart_id:cartId,p_report_id:pending.id,p_cash:Number(cash),p_quantities:quantities,p_expected:expected,p_notes:notes,p_plates:Object.keys(sold).length?sold:null};
  const signature=JSON.stringify(payload);if(request.current?.signature!==signature)request.current={signature,id:crypto.randomUUID()};
  try{const saved=await rpc('app_submit_closing_checked',{...payload,p_operation_id:request.current.id});setData(v=>({...v,reports:v.reports.map(r=>r.id===saved.id?saved:r)}));nativeCommand('acknowledgePartner',{key:pending.reminderKey||`closing-manager-${saved.id}-${data.managerRevision}-${data.settings.revision}`});setReview(false);setManagerOpen(false);await load();}catch(e){setError(e.message);}finally{setBusy(false);}
 };
 const ack=async id=>{setBusy(true);try{await rpc('app_ack_closing',{p_cart_id:cartId,p_report_id:id});nativeCommand('acknowledgePartner',{key:`closing-owner-${id}`});await load();}catch(e){setError(e.message);}finally{setBusy(false);}};
 if(!owner&&!data)return error?<p role="alert">Closing status unavailable. <button onClick={load}>Retry</button></p>:null;
 if(!data)return <p role="status">{error||'Loading closing status…'} {error&&<button onClick={load}>Retry</button>}</p>;
 if(!owner&&!data.settings.enabled)return null;
 const unread=data.reports.filter(r=>r.submitted_at&&!r.owner_read_at);
 if(owner&&!expanded)return unread.length?<button className="opening-flag overdue" onClick={onOpen}>{unread.length} closing report{unread.length>1?'s':''} awaiting review →</button>:null;

 const valid=cash!==''&&Number.isFinite(Number(cash))&&Number(cash)>=0&&(pending?.stock_types||[]).every(t=>counts[t.key]!==undefined&&counts[t.key]!==''&&Number.isInteger(Number(counts[t.key]))&&Number(counts[t.key])>=0)&&platesValid;
 return <section className="partner-card closing-workflow" aria-label="Daily closing">
  {!owner&&<button type="button" className="quiet-button" aria-expanded={managerOpen} style={{width:'100%',display:'flex',justifyContent:'space-between'}} onClick={()=>{if(!managerOpen)nativeCommand('acknowledgeManagerAlerts');setManagerOpen(v=>!v);}}><strong>Daily closing</strong><span>{pending?'Report due':'View reports'} {managerOpen?'▴':'▾'}</span></button>}
  {!owner&&pending&&__ANDROID_APP__&&<button type="button" className="quiet-button" onClick={()=>{nativeCommand('acknowledgeManagerAlerts');setManagerOpen(true);}}>Start report · stop sound & vibration</button>}
  <div hidden={!owner&&!managerOpen}>
  {owner&&<h3>Daily closing</h3>}
  {__ANDROID_APP__ && (pending||unread.length>0) && <div><button type="button" className="quiet-button" onClick={()=>{if(!owner)nativeCommand('acknowledgeManagerAlerts');for(const r of data.reports.filter(r=>owner?r.submitted_at&&!r.owner_read_at:!r.submitted_at))nativeCommand('acknowledgePartner',{key:owner?`closing-owner-${r.id}`:r.reminderKey||`closing-manager-${r.id}-${data.managerRevision}-${data.settings.revision}`});}}>Silence ringtone</button><p className="muted">Stops sound and vibration on this phone. Your closing report still needs {owner?'review':'submission'}.</p></div>}
  <p>{data.settings.enabled?`Scheduled at ${data.settings.closing_time.slice(0,5)} IST`:'Closing workflow is off'}</p>
  {error&&<p role="alert">{error} <button disabled={busy} onClick={load}>Reload</button></p>}
  {owner&&<><button className="quiet-button" onClick={()=>{settingsRevision.current=data.settings.revision;setEnabled(data.settings.enabled);setTime(data.settings.closing_time.slice(0,5));setEditing(!editing);}}>Configure closing</button>
   {editing&&<div><label><input type="checkbox" checked={enabled} onChange={e=>setEnabled(e.target.checked)}/> Enable manager closing</label><label>Closing time (IST)<input aria-label="Closing time" type="time" value={time} onChange={e=>setTime(e.target.value)}/></label><p>Uses the cart manager assigned in Staff. Changes apply to future closing tasks; existing reports are retained.</p><button disabled={busy||!/^([01][0-9]|2[0-3]):[0-5][0-9]$/.test(time)} onClick={saveSettings}>{busy?'Saving…':'Save closing settings'}</button></div>}
  </>}
  {!owner&&pending&&<form key={pending.id} onSubmit={e=>{e.preventDefault();void reviewCounts();}}>
   <p><strong>Closing date: {pending.business_date}</strong></p>
   <label>Cash counted (₹)<input aria-label="Closing cash count" type="number" min="0" max="10000000" step="0.01" required value={cash} disabled={busy} onChange={e=>setCash(e.target.value)}/></label>
   {(pending.stock_types||[]).map(t=><label key={t.key}>{t.label} · pieces remaining<input aria-label={`Closing ${t.label}`} type="number" min="0" max="100000" step="1" required disabled={busy} value={counts[t.key]??''} onChange={e=>{setReview(false);setCounts(v=>({...v,[t.key]:e.target.value}));}}/></label>)}
   {soldRows.length>0&&<fieldset style={{border:'1px solid #d9e1ea',borderRadius:8,padding:'8px 10px',margin:'10px 0'}}>
    <legend style={{fontSize:13,color:'#617184'}}>Plates sold today · half plates</legend>
    <p style={{fontSize:12,color:'#617184',margin:'0 0 6px'}}>Filled in from the orders you punched. Correct any that are off — a full plate counts as two.</p>
    <div style={{display:'grid',gridTemplateColumns:'repeat(auto-fit,minmax(132px,1fr))',gap:6}}>
    {soldRows.map(r=><label key={`${r.cat}:${r.sk}`} style={{fontSize:13}}>{r.label}<input aria-label={`${r.label} half plates sold`} type="number" min="0" max="100000" step="1" disabled={busy} value={platesDraft[r.cat]?.[r.sk]??''} onChange={e=>{setReview(false);setPlates(v=>({...v,[r.cat]:{...v[r.cat],[r.sk]:e.target.value}}));}}/>{r.suggested>0&&<span style={{fontSize:12,color:'#617184'}}> punched: {r.suggested}</span>}</label>)}
    </div>
   </fieldset>}
   <label>Handover notes (optional)<textarea maxLength={1000} value={notes} disabled={busy} onChange={e=>setNotes(e.target.value)}/></label>
   <p>Enter physical counts, including zero. Submission stops the alert automatically. You can also silence this phone above while you finish counting.</p>
   {!review?<button disabled={busy||!valid}>{busy?'Checking stock…':'Review closing'}</button>:<div role="group" aria-label="Confirm closing"><p>Submit ₹{cash} cash, {Object.values(counts).reduce((a,b)=>a+Number(b),0)} remaining pieces and {soldRows.reduce((a,r)=>a+Number(platesDraft[r.cat]?.[r.sk]||0),0)} half plates sold? The saved report cannot be replaced.</p>{expected&&closingVariance(pending.stock_types||[],counts,expected).map(t=><p key={t.key} className="muted">{t.label}: system {t.expected}, you counted {t.actual} — {Math.abs(t.difference)} {t.difference<0?'missing':'extra'}. Add a handover note to explain.</p>)}<button type="button" disabled={busy||!valid} onClick={submit}>{busy?'Submitting…':'Submit closing report'}</button><button type="button" disabled={busy} onClick={()=>setReview(false)}>Edit counts</button></div>}
  </form>}
  {!owner&&!pending&&<p>No closing submission due. Your report will appear here at the scheduled time.</p>}
  <details open={owner&&unread.length>0}><summary>Saved manager reports · {data.reports.filter(r=>r.submitted_at).length}</summary>
   {data.reports.filter(r=>r.submitted_at).map(r=><article key={r.id} className="stock-item" style={{display:'block'}}><strong>{r.business_date} · {r.submitted_name}</strong><p>Cash counted: ₹{r.cash_count}</p><p>{r.stock_types.map(t=>`${t.label}: ${r.quantities[t.key]}`).join(' · ')}</p>{r.plate_counts&&<p>Plates sold: {Object.entries(r.plate_counts).flatMap(([cat,byKey])=>Object.entries(byKey).map(([k,v])=>`${cat} ${(r.stock_types.find(t=>t.key===k)||{}).label||k}: ${v}`)).join(' · ')}</p>}{owner&&!r.expected_quantities&&<p>System comparison is unavailable for this date. Physical counts were saved.</p>}{owner&&r.expected_quantities&&closingVariance(r.stock_types,r.quantities,r.expected_quantities).map(t=><p key={t.key}>{t.label}: system {t.expected}, counted {t.actual} — {Math.abs(t.difference)} {t.difference<0?'missing':'extra'}</p>)}{r.notes&&<p>{r.notes}</p>}<p>Submitted {new Date(r.submitted_at).toLocaleString('en-IN',{timeZone:'Asia/Kolkata'})} IST</p>{owner&&!r.owner_read_at&&<button disabled={busy} onClick={()=>ack(r.id)}>Acknowledge report</button>}</article>)}
  </details>
  {owner&&<p className="muted">Manager counts are handover evidence. Review them when reconciling; sales and stock balances are not overwritten.</p>}
 </div></section>;
}
