package com.cartlyft.momowala;

import android.app.*;
import android.content.*;
import android.os.Build;

/**
 * Daily task notifications: "Start loading" before opening and "Submit closing" at day end.
 * They sound once like a normal notification (no looping alarm), carry one action button that
 * opens the right screen, and clear when the report is saved or the notification is opened.
 */
public final class DailyTasks {
    static final String CHANNEL="daily_tasks_v1";
    /** Notices per task per business day: the first one plus one follow-up reminder. */
    static final int MAX_NOTICES=2;
    static final long REMINDER_DELAY=30*60_000L;
    static NotificationManager manager(Context c) { return (NotificationManager)c.getSystemService(Context.NOTIFICATION_SERVICE); }
    static void channel(Context c) {
        if(Build.VERSION.SDK_INT>=26) {
            NotificationChannel channel=new NotificationChannel(CHANNEL,"Daily tasks",NotificationManager.IMPORTANCE_HIGH);
            channel.setDescription("Start loading before opening and submit the day-end closing report");
            channel.enableVibration(true);
            manager(c).createNotificationChannel(channel);
        }
    }
    static boolean enabled(Context c) {
        if(!manager(c).areNotificationsEnabled())return false;
        if(Build.VERSION.SDK_INT<26)return true;
        channel(c);
        return manager(c).getNotificationChannel(CHANNEL).getImportance()!=NotificationManager.IMPORTANCE_NONE;
    }
    /** Builds a task notification with one primary action and a matching lock-screen copy. */
    static Notification build(Context c,String title,String body,String action,String lockedText,PendingIntent open) {
        channel(c);
        Notification.Builder b=Build.VERSION.SDK_INT>=26?new Notification.Builder(c,CHANNEL):new Notification.Builder(c);
        b.setSmallIcon(R.drawable.ic_stat_cartlyft).setContentTitle(title).setContentText(body)
         .setStyle(new Notification.BigTextStyle().bigText(body)).setContentIntent(open)
         .setCategory(Notification.CATEGORY_REMINDER).setVisibility(Notification.VISIBILITY_PRIVATE)
         .setPriority(Notification.PRIORITY_HIGH).setAutoCancel(true).setOnlyAlertOnce(true)
         .addAction(new Notification.Action.Builder(android.R.drawable.ic_menu_view,action,open).build());
        if(Build.VERSION.SDK_INT<26)b.setDefaults(Notification.DEFAULT_SOUND|Notification.DEFAULT_VIBRATE);
        // Lock-screen copy names the task only, never cash, customer or staff details.
        Notification.Builder locked=Build.VERSION.SDK_INT>=26?new Notification.Builder(c,CHANNEL):new Notification.Builder(c);
        locked.setSmallIcon(R.drawable.ic_stat_cartlyft).setContentTitle("Cartlyft Partner").setContentText(lockedText)
            .setVisibility(Notification.VISIBILITY_PUBLIC).setContentIntent(open)
            .addAction(new Notification.Action.Builder(android.R.drawable.ic_menu_view,action,open).build());
        b.setPublicVersion(locked.build());
        return b.build();
    }
}
