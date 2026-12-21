// Closing report plate counts: the manager records half plates sold per category
// so the tracker stops charging unpunched sales to the residual steam figure.
import test from 'node:test';
import assert from 'node:assert/strict';
import {execFileSync} from 'node:child_process';

const sql=q=>execFileSync('psql',['-h','127.0.0.1','-p','55439','-d','postgres','-At','-v','ON_ERROR_STOP=1','-c',q],{encoding:'utf8'}).trim();
const manager='c1111111-1111-4111-8111-111111111111';
const auth=t=>`set local role anon;set local request.headers='{"x-app-session":"${t}"}';`;
const seed=`insert into carts(id,name,active,open_time) values('plate-test','Plate Test',true,'15:00');
insert into staff(id,cart_id,name,mobile,active) values(99301,'plate-test','Manager','9000099301',true);
insert into cart_opening_managers(cart_id,staff_id) values('plate-test',99301);
insert into cart_closing_settings(cart_id,enabled,closing_time,updated_at) values('plate-test',true,'22:00',now()-interval '2 days');
insert into app_sessions(token,role,cart_id,name,staff_id,expires_at) values('${manager}','staff','plate-test','Manager',99301,now()+interval '1 day');
update menus set data=jsonb_set(data,'{plate-test}','{"stockTypes":[{"key":"veg","label":"Veg"}],"items":[]}');
update inventory set data=jsonb_set(data,'{plate-test}','{"veg":{"cart":40,"freezer":0}}');
insert into app_private.inventory_days values('plate-test',app_private.stock_business_date('plate-test'));
insert into closing_reports(id,cart_id,business_date,due_at,stock_types) overriding system value values(8999931,'plate-test',app_private.stock_business_date('plate-test'),now()-interval '30 minutes','[{"key":"veg","label":"Veg"}]');`;
const run=q=>sql(`begin;${seed}${q};rollback;`).split('\n').filter(s=>s.startsWith('{')||s.startsWith('['));
// Expected remaining stock is the cart figure, so a matching count needs no note.
const submit=(plates,op='c5555555-5555-4555-8555-555555555555',counts='{"veg":40}')=>
 `select app_submit_closing_checked('plate-test',8999931,'${op}',250,'${counts}','{"veg":40}','',${plates})`;

test('plate counts are stored against the report',()=>{
 const rows=run(`${auth(manager)}${submit(`'{"Kurkure":{"veg":6},"Afghani":{"veg":2}}'`)}`);
 const saved=JSON.parse(rows[0]);
 assert.deepEqual(saved.plate_counts,{Kurkure:{veg:6},Afghani:{veg:2}});
 assert.equal(Number(saved.cash_count),250);
});

test('a report submitted without plate counts is still accepted',()=>{
 const rows=run(`${auth(manager)}${submit('null')}`);
 assert.equal(JSON.parse(rows[0]).plate_counts,null);
});

test('replaying the same submission returns the saved report',()=>{
 const rows=run(`${auth(manager)}${submit(`'{"Kurkure":{"veg":6}}'`)};${submit(`'{"Kurkure":{"veg":6}}'`)}`);
 assert.equal(rows.length,2);
 assert.deepEqual(JSON.parse(rows[0]).plate_counts,JSON.parse(rows[1]).plate_counts);
 assert.equal(JSON.parse(rows[0]).submitted_at,JSON.parse(rows[1]).submitted_at);
});

for (const [bad,message] of [
 [`'{"Kurkure":{"veg":-1}}'`,/whole half plates/],
 [`'{"Kurkure":{"veg":1.5}}'`,/whole half plates/],
 [`'{"Kurkure":{"veg":"6"}}'`,/plates sold as a number/],
 [`'{"Kurkure":6}'`,/grouped by category/],
]) test(`rejects ${bad}`,()=>{
 assert.throws(()=>run(`${auth(manager)}${submit(bad)}`),(e)=>message.test(e.stderr||e.message));
});
