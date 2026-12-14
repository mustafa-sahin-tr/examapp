package com.mtafasahin.hedefokul.widget;

import android.app.PendingIntent;
import android.appwidget.AppWidgetManager;
import android.content.ComponentName;
import android.content.Context;
import android.content.Intent;
import android.content.SharedPreferences;
import android.net.Uri;

import org.json.JSONObject;

/** Issue #1452: the snapshot the web app writes (see `platform/widget-snapshot.ts`) and helpers shared by the widgets. */
public final class WidgetSnapshot {
    private static final String PREFS = "hedefokul_widget";
    private static final String KEY = "widgetSnapshot";
    private static final String LINK = "com.mtafasahin.hedefokul://open/";

    private WidgetSnapshot() {}

    static void save(Context context, String json) {
        SharedPreferences.Editor editor = context.getSharedPreferences(PREFS, Context.MODE_PRIVATE).edit();
        if (json == null) editor.remove(KEY); else editor.putString(KEY, json);
        editor.apply();
    }

    /** The parsed snapshot, or null before the first one / after sign-out. */
    static JSONObject load(Context context) {
        String json = context.getSharedPreferences(PREFS, Context.MODE_PRIVATE).getString(KEY, null);
        if (json == null) return null;
        try {
            return new JSONObject(json);
        } catch (Exception e) {
            return null;
        }
    }

    static boolean english(JSONObject snapshot) {
        return snapshot != null && "en".equals(snapshot.optString("lang"));
    }

    /** Opens the app on `path` (today, progress); `TabletLoginFlowService` routes known paths only. */
    static PendingIntent open(Context context, String path, int requestCode) {
        Intent intent = new Intent(Intent.ACTION_VIEW, Uri.parse(LINK + path));
        intent.setPackage(context.getPackageName());
        intent.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK | Intent.FLAG_ACTIVITY_CLEAR_TOP);
        return PendingIntent.getActivity(context, requestCode, intent, PendingIntent.FLAG_UPDATE_CURRENT | PendingIntent.FLAG_IMMUTABLE);
    }

    static void refreshAll(Context context) {
        AppWidgetManager manager = AppWidgetManager.getInstance(context);
        Class<?>[] providers = { TodayWidgetProvider.class, StreakWidgetProvider.class, ProgressWidgetProvider.class };
        for (Class<?> provider : providers) {
            int[] ids = manager.getAppWidgetIds(new ComponentName(context, provider));
            if (ids.length == 0) continue;
            Intent intent = new Intent(context, provider);
            intent.setAction(AppWidgetManager.ACTION_APPWIDGET_UPDATE);
            intent.putExtra(AppWidgetManager.EXTRA_APPWIDGET_IDS, ids);
            context.sendBroadcast(intent);
        }
    }

    static String level(String level, boolean en) {
        switch (level) {
            case "Mastered": return en ? "Mastered" : "Usta";
            case "Proficient": return en ? "Proficient" : "Yetkin";
            case "Familiar": return en ? "Familiar" : "Tanıdık";
            case "Attempted": return en ? "Attempted" : "Denedi";
            default: return en ? "Not started" : "Başlamadın";
        }
    }
}
