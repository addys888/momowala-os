package com.cartlyft.momowala;

import android.app.*;
import android.content.*;
import android.media.AudioAttributes;

import android.os.Build;
import org.json.JSONObject;
import java.util.*;

/** Local schedule only: stores no session token, stock quantities or customer data. */
public final class InventoryReminders {
    static final String CHANNEL = "opening_inventory_v3";
    static final int ID = 4201;
    static android.content.SharedPreferences prefs(Context c) { return c.getSharedPreferences("inventory_reminder", Context.MODE_PRIVATE); }
    static AlarmManager alarms(Context c) { return (AlarmManager)c.getSystemService(Context.ALARM_SERVICE); }
    static PendingIntent intent(Context c) { return PendingIntent.getBroadcast(c,ID,new Intent(c,InventoryReminderReceiver.class).setAction("cartlyft.OPENING"),PendingIntent.FLAG_UPDATE_CURRENT|PendingIntent.FLAG_IMMUTABLE); }
    static void channel(Context c) {
        if(Build.VERSION.SDK_INT>=26) {
            NotificationChannel channel=new NotificationChannel(CHANNEL,"Opening inventory",NotificationManager.IMPORTANCE_HIGH);
            channel.setDescription("Reminder to load the cart 30 minutes before opening");
            channel.enableVibration(true); channel.setVibrationPattern(AlertSound.VIBRATION);
            channel.setSound(AlertSound.uri(c),AlertSound.attributes());
            NotificationChannel old=manager(c).getNotificationChannel("opening_inventory_v2");
            if(old!=null) {
                channel.setImportance(old.getImportance());
                if(old.getSound()==null)channel.setSound(null,AlertSound.attributes());
                channel.enableVibration(old.shouldVibrate());
            }
            manager(c).createNotificationChannel(channel);
        }
    }
    static NotificationManager manager(Context c) { return (NotificationManager)c.getSystemService(Context.NOTIFICATION_SERVICE); }
    static JSONObject status(Context c) throws Exception {
        boolean notifications=DailyTasks.enabled(c);
        return new JSONObject().put("enabled",prefs(c).getBoolean("enabled",false)).put("cartId",prefs(c).getString("cartId","" )).put("notifications",notifications)
            .put("exact",Build.VERSION.SDK_INT<31 || alarms(c).canScheduleExactAlarms());
    }
    static synchronized void configure(Context c,JSONObject data) throws Exception {
        String cart=data.getString("cartId"), time=data.getString("openTime"); long expires=data.getLong("expiresAt");
        if(cart.length()>100 || !time.matches("(?:[01][0-9]|2[0-3]):[0-5][0-9]") || expires<=System.currentTimeMillis()) throw new IllegalArgumentException("Invalid schedule");
        boolean same=cart.equals(prefs(c).getString("cartId",""));
        if(!same && prefs(c).getBoolean("enabled",false)) throw new IllegalArgumentException("Unassign this phone before changing carts");
        if(!same) clear(c);
        android.content.SharedPreferences.Editor e=prefs(c).edit().putString("cartId",cart).putString("openTime",time).remove("expiresAt");
        String done=data.optString("completedDate","");
        if(done.matches("[0-9]{4}-[0-9]{2}-[0-9]{2}")) e.putString("completedDate",done);
        e.apply();
        if(OpeningSchedule.date(OpeningSchedule.businessOpening(time,System.currentTimeMillis())).equals(done)) cancelAlert(c);
        schedule(c,false);
    }
    static synchronized void cancelAlert(Context c) { manager(c).cancel(ID);AlertPlaybackService.remove(c,"inventory"); }
    static synchronized void acknowledge(Context c) {
        String time=prefs(c).getString("openTime","");if(time.isEmpty())return;
        prefs(c).edit().putString("acknowledgedDate",OpeningSchedule.date(OpeningSchedule.businessOpening(time,System.currentTimeMillis()))).apply();
        cancelAlert(c);schedule(c,false);
    }
    static String quietDate(Context c) {
        String done=prefs(c).getString("completedDate",""),ack=prefs(c).getString("acknowledgedDate","");
        return done.compareTo(ack)>=0?done:ack;
    }
    static synchronized void clear(Context c) { alarms(c).cancel(intent(c)); cancelAlert(c); prefs(c).edit().clear().apply(); }
    static void schedule(Context c,boolean repeat) {
        alarms(c).cancel(intent(c));
        if(!prefs(c).getBoolean("enabled",false)) { cancelAlert(c); return; }
        String time=prefs(c).getString("openTime",""); if(time.isEmpty())return;
        long now=System.currentTimeMillis();
        long next=OpeningSchedule.next(time,now,quietDate(c),repeat);
        // After today's first notice, wait for the follow-up slot rather than notifying again now.
        String day=OpeningSchedule.date(OpeningSchedule.businessOpening(time,now));
        if(prefs(c).getString("noticeDate","").equals(day) && !day.equals(quietDate(c)))
            next=Math.max(next,prefs(c).getLong("nextNoticeAt",0));
        setAlarm(c,next);
    }
    static synchronized void fire(Context c) {
        long now=System.currentTimeMillis();
        if(!prefs(c).getBoolean("enabled",false)) { clear(c); return; }
        String time=prefs(c).getString("openTime",""); if(time.isEmpty()) return;
        long open=OpeningSchedule.businessOpening(time,now);
        String day=OpeningSchedule.date(open);
        if(now<open-30*60_000L || day.equals(quietDate(c))) { schedule(c,false); return; }
        // At most two notices a day: the start-loading notice and one follow-up reminder.
        int sent=prefs(c).getString("noticeDate","").equals(day)?prefs(c).getInt("noticeCount",0):0;
        if(sent>=DailyTasks.MAX_NOTICES) { setAlarm(c,open+OpeningSchedule.DAY-30*60_000L); return; }
        Intent launch=new Intent(c,MainActivity.class).putExtra("acknowledgeOpening",true).putExtra("notificationTarget","stock").putExtra("notificationCart",prefs(c).getString("cartId","")).addFlags(Intent.FLAG_ACTIVITY_CLEAR_TOP|Intent.FLAG_ACTIVITY_SINGLE_TOP);
        PendingIntent content=PendingIntent.getActivity(c,ID,launch,PendingIntent.FLAG_UPDATE_CURRENT|PendingIntent.FLAG_IMMUTABLE);
        String body=sent==0?"Load today's stock into the cart and save the quantities before opening.":"Reminder: today's loading isn't saved yet. Load the stock and save the quantities.";
        Notification n=DailyTasks.build(c,"Start loading",body,"Start loading","Opening stock needs loading",content);
        try { manager(c).notify(ID,n); } catch(SecurityException denied) { /* Permission status is visible in the app. */ }
        long nextAt=sent+1<DailyTasks.MAX_NOTICES?now+DailyTasks.REMINDER_DELAY:open+OpeningSchedule.DAY-30*60_000L;
        prefs(c).edit().putString("noticeDate",day).putInt("noticeCount",sent+1).putLong("nextNoticeAt",nextAt).apply();
        setAlarm(c,nextAt);
    }
    static void setAlarm(Context c,long at) {
        alarms(c).cancel(intent(c));
        try {
            if(Build.VERSION.SDK_INT<31 || alarms(c).canScheduleExactAlarms()) alarms(c).setExactAndAllowWhileIdle(AlarmManager.RTC_WAKEUP,at,intent(c));
            else alarms(c).setAndAllowWhileIdle(AlarmManager.RTC_WAKEUP,at,intent(c));
        } catch(SecurityException denied) { alarms(c).setAndAllowWhileIdle(AlarmManager.RTC_WAKEUP,at,intent(c)); }
    }
}
