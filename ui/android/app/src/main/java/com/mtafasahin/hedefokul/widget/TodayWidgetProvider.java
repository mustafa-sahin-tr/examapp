package com.mtafasahin.hedefokul.widget;

import android.appwidget.AppWidgetManager;
import android.appwidget.AppWidgetProvider;
import android.content.Context;
import android.view.View;
import android.widget.RemoteViews;

import com.mtafasahin.hedefokul.R;

import org.json.JSONObject;

/** Issue #1452: "Bugün" — done / total and the next open item. */
public class TodayWidgetProvider extends AppWidgetProvider {
    @Override
    public void onUpdate(Context context, AppWidgetManager manager, int[] ids) {
        JSONObject snapshot = WidgetSnapshot.load(context);
        boolean en = WidgetSnapshot.english(snapshot);
        JSONObject today = snapshot == null ? null : snapshot.optJSONObject("today");
        for (int id : ids) {
            RemoteViews views = new RemoteViews(context.getPackageName(), R.layout.widget_today);
            views.setTextViewText(R.id.widget_title, en ? "Today" : "Bugün");
            if (today == null) {
                views.setTextViewText(R.id.widget_count, "");
                views.setViewVisibility(R.id.widget_kind, View.GONE);
                views.setTextViewText(R.id.widget_main, en ? "Open the app to see your day" : "Gününü görmek için uygulamayı aç");
                views.setViewVisibility(R.id.widget_detail, View.GONE);
            } else {
                int open = today.optInt("open"), done = today.optInt("done");
                views.setTextViewText(R.id.widget_count, open + done > 0 ? done + " / " + (open + done) : "");
                JSONObject next = today.optJSONObject("next");
                if (next != null) {
                    views.setViewVisibility(R.id.widget_kind, View.VISIBLE);
                    views.setTextViewText(R.id.widget_kind, next.optString("kind").toUpperCase());
                    views.setTextViewText(R.id.widget_main, next.optString("title"));
                    views.setViewVisibility(R.id.widget_detail, View.VISIBLE);
                    views.setTextViewText(R.id.widget_detail, next.optString("detail"));
                } else {
                    views.setViewVisibility(R.id.widget_kind, View.GONE);
                    views.setTextViewText(R.id.widget_main, open + done > 0
                        ? (en ? "All done for today" : "Bugünün işleri bitti")
                        : (en ? "Nothing planned today" : "Bugün planlı iş yok"));
                    views.setViewVisibility(R.id.widget_detail, View.GONE);
                }
            }
            views.setOnClickPendingIntent(R.id.widget_root, WidgetSnapshot.open(context, "today", 1));
            manager.updateAppWidget(id, views);
        }
    }
}
