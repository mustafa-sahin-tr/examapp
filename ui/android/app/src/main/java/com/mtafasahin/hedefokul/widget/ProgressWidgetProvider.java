package com.mtafasahin.hedefokul.widget;

import android.appwidget.AppWidgetManager;
import android.appwidget.AppWidgetProvider;
import android.content.Context;
import android.view.View;
import android.widget.RemoteViews;

import com.mtafasahin.hedefokul.R;

import org.json.JSONArray;
import org.json.JSONObject;

/** Issue #1452: "Gelişimim" — topics that moved and the focus card. */
public class ProgressWidgetProvider extends AppWidgetProvider {
    private static final int[] ROWS = { R.id.topic0, R.id.topic1, R.id.topic2 };

    @Override
    public void onUpdate(Context context, AppWidgetManager manager, int[] ids) {
        JSONObject snapshot = WidgetSnapshot.load(context);
        boolean en = WidgetSnapshot.english(snapshot);
        JSONObject progress = snapshot == null ? null : snapshot.optJSONObject("progress");
        for (int id : ids) {
            RemoteViews views = new RemoteViews(context.getPackageName(), R.layout.widget_progress);
            views.setTextViewText(R.id.widget_title, en ? "My progress" : "Gelişimim");
            if (progress == null) {
                views.setTextViewText(R.id.widget_main, en ? "Open your progress map in the app" : "Gelişim haritanı uygulamada aç");
                for (int row : ROWS) views.setViewVisibility(row, View.GONE);
                views.setViewVisibility(R.id.widget_focus, View.GONE);
            } else {
                int moved = progress.optInt("movedUp");
                views.setTextViewText(R.id.widget_main, moved > 0
                    ? (en ? moved + " topics moved up this week" : "Bu hafta " + moved + " konu seviye atladı")
                    : (en ? "Every correct answer counts" : "Her doğru cevap seviyeni yükseltir"));
                JSONArray topics = progress.optJSONArray("topics");
                for (int i = 0; i < ROWS.length; i++) {
                    JSONObject topic = topics == null ? null : topics.optJSONObject(i);
                    if (topic == null) {
                        views.setViewVisibility(ROWS[i], View.GONE);
                        continue;
                    }
                    String trend = topic.optString("trend");
                    String arrow = "up".equals(trend) ? "  ↑" : "down".equals(trend) ? "  ↓" : "";
                    views.setViewVisibility(ROWS[i], View.VISIBLE);
                    views.setTextViewText(ROWS[i], topic.optString("name") + " · " + WidgetSnapshot.level(topic.optString("level"), en) + arrow);
                }
                JSONObject focus = progress.optJSONObject("focus");
                if (focus != null) {
                    views.setViewVisibility(R.id.widget_focus, View.VISIBLE);
                    views.setTextViewText(R.id.widget_focus, (en ? "Next step: " : "Sıradaki adım: ") + focus.optString("topic"));
                } else {
                    views.setViewVisibility(R.id.widget_focus, View.GONE);
                }
            }
            views.setOnClickPendingIntent(R.id.widget_root, WidgetSnapshot.open(context, "progress", 3));
            manager.updateAppWidget(id, views);
        }
    }
}
