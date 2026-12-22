-- Daily task notifications (not applied to production yet; see docs/daily-task-notifications.md).
--
-- notification_style per cart:
--   'alarm' (default, today's behaviour): the closing alert re-rings every 10 minutes until the
--           report is submitted.
--   'task'  : one "Submit day-end close" notification at closing time and one reminder 30 minutes
--           later if the report is still not submitted. Nothing more. Meant for the first app release after 1.8.9, which
--           shows it as a normal notification with a "Submit closing" button.
-- Switching a cart: update cart_closing_settings set notification_style='task' where cart_id='...';
-- Reverting:        update cart_closing_settings set notification_style='alarm' where cart_id='...';

alter table public.cart_closing_settings
  add column if not exists notification_style text not null default 'alarm';
do $$ begin
  if not exists (select 1 from pg_constraint where conname='cart_closing_settings_notification_style_check') then
    alter table public.cart_closing_settings add constraint cart_closing_settings_notification_style_check
      check (notification_style in ('alarm','task'));
  end if;
end $$;

-- Which notice of the day a closing alert is. The tag carries it, so a new slot replaces the
-- previous notification on the phone (the old tag is sent a stop).
create or replace function app_private.closing_notice_slot(p_due timestamptz, p_style text)
returns bigint language sql stable set search_path to 'pg_catalog' as $$
  select case when p_style='task'
    then least(1, greatest(0, floor(extract(epoch from (now()-p_due))/1800)))::bigint
    else greatest(0, floor(extract(epoch from (now()-p_due))/600))::bigint end;
$$;
revoke all on function app_private.closing_notice_slot(timestamptz,text) from public, anon, authenticated;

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
 select r.id,s.endpoint,'closing-manager-'||r.id||'-'||m.revision||'-'||cfg.revision||'-'||app_private.closing_notice_slot(r.due_at,cfg.notification_style),'closing_due',m.staff_id,m.revision,cfg.revision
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
 (r.submitted_at is not null or r.id is distinct from app_private.latest_open_closing_report(r.cart_id) or app_private.manager_off(r.cart_id,r.business_date) or d.tag <> 'closing-manager-'||r.id||'-'||d.manager_revision||'-'||d.config_revision||'-'||app_private.closing_notice_slot(r.due_at,(select s2.notification_style from cart_closing_settings s2 where s2.cart_id=r.cart_id)) or not exists(select 1 from cart_closing_settings cfg join carts c on c.id=cfg.cart_id and c.active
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
 'style',coalesce(cfg.notification_style,'alarm'),
 'title',case when d.mode='closing_due' and cfg.notification_style='task' then 'Submit day-end close'
   when d.mode='closing_due' then c.name||': submit closing counts' else c.name||': closing report' end,
 'body',case when d.mode='closing_due' and cfg.notification_style='task' then
     case when d.tag like '%-0' then c.name||': count cash and remaining stock, then submit today''s closing report.'
     else 'Reminder: '||c.name||'''s closing report isn''t submitted yet. Tap Submit closing to finish it.' end
   when d.mode='closing_due' then 'Count cash and remaining stock. Ringing stops after your report is saved.'
   else coalesce(r.submitted_name,'Manager')||' submitted closing. Open Reconcile to review and acknowledge.' end)),'[]') into result
 from claimed d join closing_reports r on r.id=d.report_id join carts c on c.id=r.cart_id join push_subscriptions s on s.endpoint=d.endpoint
 left join cart_closing_settings cfg on cfg.cart_id=r.cart_id;
 return result;
end $function$;
