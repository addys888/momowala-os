# Daily task notifications (unreleased)

Replaces the looping manager alarms with two normal notifications a day.

| Task | When | Button | Opens |
|---|---|---|---|
| Start loading | 30 minutes before opening (on the phone) | Start loading | Stock screen |
| Submit day-end close | Closing time (server push) | Submit closing | Closing report |

Each task sends at most two notices a day: the first one, then one reminder 30 minutes later if the
report still isn't saved. They sound once like any notification (no looping sound, no full-screen
"Manager reminder" dialog), can be swiped away, and clear when the report is saved.

## What changed

- **Android (needs a new APK):** new `DailyTasks` channel ("Daily tasks"). `InventoryReminders` posts
  the start-loading notice and one follow-up instead of the every-5-minute insistent alarm.
  `PartnerAlerts` shows closing as a normal notification with a **Submit closing** button and never
  starts `AlertPlaybackService`. Owner closing reports get a **Review closing** button.
- **Server:** `cart_closing_settings.notification_style` (`alarm` default, or `task`). In `task` mode the
  closing claim sends slot 0 at closing time and slot 1 after 30 minutes, then nothing more. The push
  payload carries `style`, task wording and a `url` (`/work?open=closing` or `/manage?open=closing`).
- **Web push (`sw.js`):** task-style closing notices get a **Submit closing** button and normal
  vibration; `useNotificationNavigation` opens the closing screen from `?open=closing`.

## Before you deploy anything

GitHub `main` is stale (last pushed 2026-10-12). Production is deployed with `vercel --prod` from a
local checkout, so deploying from `main` would roll the live app back by two months.

This branch includes `codex/android-operations-review` at `b25c8cb` (daily tracker fix and app 1.8.9),
which is what production runs since the deploy of 2026-12-22 09:58 UTC (checked file for file on
everything that changed since the previous deploy). The plate-count database change is already in the live
database, though it was not recorded as a migration there.

1. Bring `main` up to the live code: merge `codex/android-operations-review` at `b25c8cb` (or the
   computer that last deployed pushes its checkout) so `main` equals production.
2. Merge this branch on top. Deploy only from that result, never from an older checkout.

## Rollout order

1. Review and merge. Run `npm run check:android` (debug build, instrumented test build, lint) — not run
   yet; no Android SDK was available where this was written.
2. Apply only `supabase/migrations/20261221120000_daily_task_notifications.sql` (for example in the
   SQL editor). Avoid `supabase db push`: the live database's migration list stops at 2026-12-21, so it
   would also try to run three older files whose changes were applied by hand. Nothing changes yet: every
   cart stays on `alarm`.
3. Deploy the web app (`vercel --prod`). Still no change while carts are on `alarm`.
4. Release the APK as the next version after 1.8.9 (version bump, sign, publish; 1.8.9 itself does not
   contain these changes) and install it on the staff phones. From then on the
   start-loading reminder is the new style, and closing alerts show as normal notifications.
5. Switch the cart: `update cart_closing_settings set notification_style='task' where cart_id='momowala';`
   Revert any time with `notification_style='alarm'`.

If step 5 runs before phones have the new APK, old phones still play the looping closing alarm, but
only twice a day instead of every 10 minutes.

## Tests

- `tests/database.test.js`: task style sends slot 0, then slot 1, never a third notice; alarm style
  keeps the 10-minute re-ring; the style is validated.
- `android/app/src/androidTest/.../PrintRoutingTest.java`: closing posts one dismissable notification
  with a Submit closing button and no looping playback.
