begin;
-- Simplified daily loading: the cart no longer draws from a tracked freezer
-- balance. Raw stock is assumed always available, so the manager simply records
-- the count carried onto the cart for the day. Freezer values are left in the
-- inventory blob untouched (nothing reads them any more) so this is reversible.
create or replace function public.app_load_opening_inventory(p_cart_id text,p_date date,p_operation_id uuid,p_quantities jsonb)
returns jsonb language plpgsql security definer set search_path=public,app_private as $$
declare s app_sessions:=app_private.session(); existing opening_loads; blob jsonb; ci jsonb; k text; qty jsonb; n numeric; f numeric; today date:=(now() at time zone 'Asia/Kolkata')::date; tomorrow_open timestamp; expected_date date;
begin
 if not app_private.allowed(p_cart_id,array['staff']) then raise exception 'Not authorised: only the assigned manager can load opening stock' using errcode='42501'; end if;
 perform pg_advisory_xact_lock(hashtextextended(p_cart_id,17));
 if not exists(select 1 from cart_opening_managers m join staff t on t.id=m.staff_id and t.cart_id=m.cart_id and t.active where m.cart_id=p_cart_id and m.staff_id=s.staff_id) then
  raise exception 'Only the assigned active manager can load opening stock' using errcode='42501';
 end if;
 perform 1 from staff where id=s.staff_id and active for share;
 if not found then raise exception 'Manager account is no longer active' using errcode='42501'; end if;
 select (today+1)+coalesce(nullif(open_time,''),'16:00')::time into tomorrow_open from carts where id=p_cart_id;
 expected_date:=case when (now() at time zone 'Asia/Kolkata')>=tomorrow_open-interval '30 minutes' then today+1 else today end;
 if p_date is null or p_date<>expected_date then raise exception 'Reload before loading a new business day'; end if;
 if p_operation_id is null or p_quantities is null or jsonb_typeof(p_quantities)<>'object' or p_quantities='{}' then raise exception 'Enter opening quantities'; end if;
 perform pg_advisory_xact_lock(hashtextextended(p_cart_id||':'||p_date::text,2));
 select * into existing from opening_loads where cart_id=p_cart_id and business_date=p_date;
 if found then
  if existing.operation_id=p_operation_id and existing.quantities=p_quantities then return jsonb_build_object('status','ok','record',to_jsonb(existing)); end if;
  return jsonb_build_object('status','conflict','message','Opening stock has already been loaded today. Refresh to see the saved quantities.','record',to_jsonb(existing));
 end if;
 select data into blob from inventory where id=1 for update;
 ci:=coalesce(blob->p_cart_id,'{}');
 for k,qty in select * from jsonb_each(p_quantities) loop
  if not ci ? k or k='consumables' or jsonb_typeof(qty)<>'number' then raise exception 'Unknown stock item or invalid quantity'; end if;
  n:=(qty#>>'{}')::numeric;
  if n<=0 or n<>trunc(n) or n>100000 then raise exception 'Use positive whole-piece quantities'; end if;
  -- The carried count becomes the cart balance for the day. No freezer draw.
  f:=coalesce((ci->k->>'freezer')::numeric,0);
  ci:=jsonb_set(ci,array[k],jsonb_build_object('freezer',f,'cart',n));
  insert into cart_loadings(id,cart_id,date,time,type,item,qty,note) values(nextval('app_private.opening_log_id'),p_cart_id,p_date,to_char(now() at time zone 'Asia/Kolkata','HH24:MI'),'CART_LOAD',k,n::integer,'Opening load');
 end loop;
 update inventory set data=jsonb_set(blob,array[p_cart_id],ci,true),updated_at=now() where id=1;
 insert into opening_loads(cart_id,business_date,operation_id,quantities,actor_role,actor_name)
 values(p_cart_id,p_date,p_operation_id,p_quantities,s.role,s.name) returning * into existing;
 insert into opening_alerts(cart_id,business_date,kind,staff_id,title,body)
 select p_cart_id,p_date,'completed',s.staff_id,name||': opening stock loaded',s.name||' loaded '||(select sum(value::numeric) from jsonb_each_text(p_quantities))::text||' pieces. View the saved quantities in Stock.' from carts where id=p_cart_id
 on conflict do nothing;
 return jsonb_build_object('status','ok','record',to_jsonb(existing),'cartInv',ci);
end $$;
revoke all on function public.app_load_opening_inventory(text,date,uuid,jsonb) from public,anon,authenticated;
grant execute on function public.app_load_opening_inventory(text,date,uuid,jsonb) to anon;
commit;
