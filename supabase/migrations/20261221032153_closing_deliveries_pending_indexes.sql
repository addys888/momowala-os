-- Applied to production on 2026-12-21 (hotfix). app_claim_closing_notifications scans
-- closing_deliveries for active and unsent rows every minute; without these indexes the scan
-- of ~356k rows exceeded the anon role's 3s statement timeout and every closing run failed.
create index if not exists closing_deliveries_active_idx
  on app_private.closing_deliveries (report_id) where mode <> 'closing_stop';
create index if not exists closing_deliveries_unsent_idx
  on app_private.closing_deliveries (retry_at) where sent_at is null;
analyze app_private.closing_deliveries;
