package com.mtafasahin.hedefokul.widget;

import com.getcapacitor.Plugin;
import com.getcapacitor.PluginCall;
import com.getcapacitor.PluginMethod;
import com.getcapacitor.annotation.CapacitorPlugin;

/** Issue #1452: stores the widgets' JSON snapshot and redraws the widgets (same API as the iOS plugin). */
@CapacitorPlugin(name = "WidgetBridge")
public class WidgetBridgePlugin extends Plugin {
    @PluginMethod
    public void update(PluginCall call) {
        String json = call.getString("json");
        if (json == null) {
            call.reject("json is required");
            return;
        }
        WidgetSnapshot.save(getContext(), json);
        WidgetSnapshot.refreshAll(getContext());
        call.resolve();
    }

    @PluginMethod
    public void clear(PluginCall call) {
        WidgetSnapshot.save(getContext(), null);
        WidgetSnapshot.refreshAll(getContext());
        call.resolve();
    }
}
