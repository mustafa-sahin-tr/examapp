package com.mtafasahin.hedefokul.widget;

import android.appwidget.AppWidgetManager;
import android.appwidget.AppWidgetProvider;
import android.content.Context;
import android.widget.RemoteViews;

import com.mtafasahin.hedefokul.R;

import org.json.JSONArray;
import org.json.JSONObject;

/** Issue #1452: "Seri" — weekly streak and this week's days. */
public class StreakWidgetProvider extends AppWidgetProvider {
    private static final int[] DAYS = { R.id.day0, R.id.day1, R.id.day2, R.id.day3, R.id.day4, R.id.day5, R.id.day6 };

    @Override
    public void onUpdate(Context context, AppWidgetManager manager, int[] ids) {
        JSONObject snapshot = WidgetSnapshot.load(context);
        boolean en = WidgetSnapshot.english(snapshot);
        JSONObject streak = snapshot == null ? null : snapshot.optJSONObject("streak");
        for (int id : ids) {
            RemoteViews views = new RemoteViews(context.getPackageName(), R.layout.widget_streak);
            views.setTextViewText(R.id.widget_title, en ? "Streak" : "Seri");
            if (streak == null) {
                views.setTextViewText(R.id.widget_weeks, "–");
                views.setTextViewText(R.id.widget_detail, en ? "Open the app" : "Uygulamayı aç");
            } else {
                views.setTextViewText(R.id.widget_weeks, String.valueOf(streak.optInt("weeks")));
                views.setTextViewText(R.id.widget_detail, en
                    ? "weeks · this week " + streak.optInt("studied") + " / " + streak.optInt("goal") + " days"
                    : "hafta · bu hafta " + streak.optInt("studied") + " / " + streak.optInt("goal") + " gün");
                JSONArray days = streak.optJSONArray("days");
                int today = streak.optInt("todayIndex", -1);
                for (int i = 0; i < DAYS.length; i++) {
                    boolean studied = days != null && days.optBoolean(i);
                    int res = studied ? R.drawable.widget_day_done : (i == today ? R.drawable.widget_day_today : R.drawable.widget_day);
                    views.setInt(DAYS[i], "setBackgroundResource", res);
                }
            }
            views.setOnClickPendingIntent(R.id.widget_root, WidgetSnapshot.open(context, "today", 2));
            manager.updateAppWidget(id, views);
        }
    }
}
