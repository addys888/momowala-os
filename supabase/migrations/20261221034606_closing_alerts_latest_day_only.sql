-- Applied to production on 2026-12-21 (hotfix). Closing alerts ring only for the newest
-- unsubmitted report per cart, and the undelivered backlog for older days is marked sent.

create or replace function app_private.latest_open_closing_report(p_cart text)
returns bigint language sql stable security definer set search_path to 'public','app_private' as $$
  select r.id from closing_reports r where r.cart_id=p_cart and r.submitted_at is null
  order by r.business_date desc, r.id desc limit 1;
$$;
revoke all on function app_private.latest_open_closing_report(text) from public, anon, authenticated;

CREATE OR REPLACE FUNCTION public.app_claim_closing_notifications()
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public', 'app_private'
AS $function$
declare result jsonb;
begin
 if not app_private.backend() then raise exception 'Not authorised' using errcode='42501'; end if;
 perform app_private.collect_closing_reports(now());
 -- Each assignment revision gets its own alert identity. Reassignment cancels old phones.
 -- Only the newest unsubmitted report of each cart rings (older days stay quiet).
 insert into app_private.closing_deliveries(report_id,endpoint,tag,mode,staff_id,manager_revision,config_revision)
 select r.id,s.endpoint,'closing-manager-'||r.id||'-'||m.revision||'-'||cfg.revision||'-'||greatest(0,floor(extract(epoch from (now()-r.due_at))/600))::bigint,'closing_due',m.staff_id,m.revision,cfg.revision
 from closing_reports r join cart_closing_settings cfg on cfg.cart_id=r.cart_id and cfg.enabled
 join carts c on c.id=r.cart_id and c.active
 join cart_opening_managers m on m.cart_id=r.cart_id join staff t on t.id=m.staff_id and t.cart_id=m.cart_id and t.active
 join push_subscriptions s on s.cart_id=r.cart_id and s.role='staff' and s.staff_id=m.staff_id
 where r.submitted_at is null and r.id=app_private.latest_open_closing_report(r.cart_id)
   and not app_private.manager_off(r.cart_id,r.business_date) on conflict do nothing;
 insert into app_private.closing_deliveries(report_id,endpoint,tag,mode)
 select r.id,s.endpoint,'closing-owner-'||r.id,'closing_report' from closing_reports r join push_subscriptions s on s.cart_id=r.cart_id and s.role='owner'
 where r.submitted_at is not null and r.owner_read_at is null on conflict do nothing;
 update app_private.closing_deliveries d set mode='closing_stop',sent_at=null,retry_at=now(),lease=null
 from closing_reports r where r.id=d.report_id and d.mode<>'closing_stop' and
 ((d.mode='closing_report' and r.owner_read_at is not null) or (d.mode='closing_due' and
 (r.submitted_at is not null or r.id is distinct from app_private.latest_open_closing_report(r.cart_id) or app_private.manager_off(r.cart_id,r.business_date) or d.tag <> 'closing-manager-'||r.id||'-'||d.manager_revision||'-'||d.config_revision||'-'||greatest(0,floor(extract(epoch from (now()-r.due_at))/600))::bigint or not exists(select 1 from cart_closing_settings cfg join carts c on c.id=cfg.cart_id and c.active
 join cart_opening_managers m on m.cart_id=cfg.cart_id join staff t on t.id=m.staff_id and t.cart_id=m.cart_id and t.active
 where cfg.cart_id=r.cart_id and cfg.enabled and m.staff_id=d.staff_id and m.revision=d.manager_revision and cfg.revision=d.config_revision))));
 with due as (
 select d.report_id,d.endpoint,d.tag from app_private.closing_deliveries d join closing_reports r on r.id=d.report_id
 join push_subscriptions s on s.endpoint=d.endpoint and s.cart_id=r.cart_id
 where d.sent_at is null and d.retry_at<=now() and (d.mode='closing_stop' or (d.mode='closing_report' and s.role='owner') or (d.mode='closing_due' and s.role='staff' and s.staff_id=d.staff_id))
 order by (d.mode='closing_stop') desc,r.due_at limit 50 for update of d skip locked
 ), claimed as (
 update app_private.closing_deliveries d set lease=gen_random_uuid(),retry_at=now()+interval '2 minutes' from due
 where (d.report_id,d.endpoint,d.tag)=(due.report_id,due.endpoint,due.tag) returning d.*)
 select coalesce(jsonb_agg(jsonb_build_object('id',r.id,'endpoint',s.endpoint,'p256dh',s.p256dh,'auth',s.auth,'lease',d.lease,'tag',d.tag,'mode',d.mode,'cartId',r.cart_id,'date',r.business_date,
 'title',case when d.mode='closing_due' then c.name||': submit closing counts' else c.name||': closing report' end,
 'body',case when d.mode='closing_due' then 'Count cash and remaining stock. Ringing stops after your report is saved.' else coalesce(r.submitted_name,'Manager')||' submitted closing. Open Reconcile to review and acknowledge.' end)),'[]') into result
 from claimed d join closing_reports r on r.id=d.report_id join carts c on c.id=r.cart_id join push_subscriptions s on s.endpoint=d.endpoint;
 return result;
end $function$;

-- Quiet the backlog for older days. These alerts were never delivered (the job
-- had been failing), so marking them sent only stops them going out late.
-- Alerts for the newest report (and any lease in flight) are left alone.
update app_private.closing_deliveries d set mode='closing_stop', sent_at=now(), lease=null
 from closing_reports r
 where r.id=d.report_id and d.sent_at is null and d.lease is null
   and r.id is distinct from app_private.latest_open_closing_report(r.cart_id)
   and r.id <> (select max(r2.id) from closing_reports r2 where r2.cart_id=r.cart_id);
