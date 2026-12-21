-- Closing report: record the plates actually sold in every non-residual category.
--
-- The tracker derives those categories from punched orders and leaves steam as the
-- residual, so anything sold without being punched silently lands in steam. Asking
-- the manager for the real half-plate counts at closing turns that guess into a
-- measurement, and the tracker then prefers the counted figure.
--
-- Shape: {"<category>": {"<stockKey>": <half plates>}} — categories and stock keys
-- come from the cart's own menu, never from a fixed list.
begin;

alter table public.closing_reports add column if not exists plate_counts jsonb;

-- Both submit functions gain p_plates. Dropping first keeps a single overload, so
-- an older app that posts the original argument list still resolves to the default.
drop function if exists public.app_submit_closing(text,bigint,uuid,numeric,jsonb,text);
drop function if exists public.app_submit_closing_checked(text,bigint,uuid,numeric,jsonb,jsonb,text);

create or replace function public.app_submit_closing(p_cart_id text,p_report_id bigint,p_operation_id uuid,p_cash numeric,p_quantities jsonb,p_notes text default '',p_plates jsonb default null)
returns jsonb language plpgsql security definer set search_path=public,app_private as $$
declare r closing_reports; s app_sessions:=app_private.session(); item jsonb; n numeric; keys int; cat record; sold record;
begin
 perform pg_advisory_xact_lock(hashtextextended(p_cart_id,17));
 if not app_private.closing_manager(p_cart_id) then raise exception 'Only the assigned active manager can submit closing' using errcode='42501'; end if;
 perform 1 from staff where id=s.staff_id and active for share;
 if not found then raise exception 'Manager account is inactive'; end if;
 select * into r from closing_reports where id=p_report_id and cart_id=p_cart_id for update;
 if not found then raise exception 'Closing report not found'; end if;
 if r.submitted_at is not null then
  if r.operation_id=p_operation_id and r.cash_count=p_cash and r.quantities=p_quantities and r.notes=coalesce(p_notes,'') and r.plate_counts is not distinct from p_plates then return to_jsonb(r); end if;
  raise exception 'Closing already submitted. Reload to view the saved report.';
 end if;
 if not exists(select 1 from cart_closing_settings where cart_id=p_cart_id and enabled) then raise exception 'Closing workflow is disabled'; end if;
 if now()<r.due_at then raise exception 'Closing is not due yet'; end if;
 if p_operation_id is null or p_cash is null or p_cash<0 or p_cash>10000000 or p_cash<>round(p_cash,2) then raise exception 'Enter a valid cash count (up to two decimals)'; end if;
 if p_quantities is null or jsonb_typeof(p_quantities)<>'object' or length(coalesce(p_notes,''))>1000 then raise exception 'Enter all stock counts and a note under 1000 characters'; end if;
 select count(*) into keys from jsonb_object_keys(p_quantities);
 if keys<>jsonb_array_length(r.stock_types) then raise exception 'Count every stock item'; end if;
 for item in select value from jsonb_array_elements(r.stock_types) loop
  if not p_quantities ? (item->>'key') or jsonb_typeof(p_quantities->(item->>'key'))<>'number' then raise exception 'Count every stock item'; end if;
  n:=(p_quantities->>(item->>'key'))::numeric;
  if n<0 or n>100000 or n<>trunc(n) then raise exception 'Stock counts must be whole pieces, zero or more'; end if;
 end loop;
 -- Plate counts are optional, so an older app can still close the day.
 if p_plates is not null then
  if jsonb_typeof(p_plates)<>'object' then raise exception 'Plate counts must be grouped by category'; end if;
  if (select count(*) from jsonb_object_keys(p_plates))>40 then raise exception 'Too many plate categories'; end if;
  for cat in select key,value from jsonb_each(p_plates) loop
   if jsonb_typeof(cat.value)<>'object' then raise exception 'Plate counts must be grouped by category'; end if;
   if (select count(*) from jsonb_object_keys(cat.value))>40 then raise exception 'Too many plate items'; end if;
   for sold in select key,value from jsonb_each(cat.value) loop
    if jsonb_typeof(sold.value)<>'number' then raise exception 'Enter plates sold as a number'; end if;
    n:=(sold.value#>>'{}')::numeric;
    if n<0 or n>100000 or n<>trunc(n) then raise exception 'Plates sold must be whole half plates, zero or more'; end if;
   end loop;
  end loop;
 end if;
 update closing_reports set cash_count=p_cash,quantities=p_quantities,notes=coalesce(p_notes,''),plate_counts=p_plates,
  submitted_by=s.staff_id,submitted_name=s.name,submitted_at=now(),operation_id=p_operation_id where id=r.id returning * into r;
 return to_jsonb(r);
end $$;

create or replace function public.app_submit_closing_checked(p_cart_id text,p_report_id bigint,p_operation_id uuid,p_cash numeric,p_quantities jsonb,p_expected jsonb,p_notes text default '',p_plates jsonb default null)
returns jsonb language plpgsql security definer set search_path=pg_catalog,public,app_private as $$
declare expected jsonb; result jsonb;
begin
 if not app_private.closing_manager(p_cart_id) then raise exception 'Only the assigned manager can submit closing' using errcode='42501';end if;
 perform pg_advisory_xact_lock(hashtextextended(p_cart_id,17));
 perform 1 from inventory where id=1 for update;
 expected:=app_closing_stock_check(p_cart_id,p_report_id);
 if expected is distinct from p_expected then raise exception 'Stock changed. Review the latest expected counts before submitting.';end if;
 if exists(select 1 from jsonb_each(p_quantities) q where q.value is distinct from expected->q.key) and length(trim(coalesce(p_notes,'')))=0 then raise exception 'Explain the stock difference after recounting or checking missing entries.';end if;
 result:=app_submit_closing(p_cart_id,p_report_id,p_operation_id,p_cash,p_quantities,p_notes,p_plates);
 update closing_reports set expected_quantities=expected where id=p_report_id and cart_id=p_cart_id;
 return result||jsonb_build_object('expected_quantities',expected);
end $$;

revoke all on function public.app_submit_closing(text,bigint,uuid,numeric,jsonb,text,jsonb),
 public.app_submit_closing_checked(text,bigint,uuid,numeric,jsonb,jsonb,text,jsonb) from public,anon,authenticated;
grant execute on function public.app_submit_closing(text,bigint,uuid,numeric,jsonb,text,jsonb),
 public.app_submit_closing_checked(text,bigint,uuid,numeric,jsonb,jsonb,text,jsonb) to anon;
notify pgrst,'reload schema';
commit;
