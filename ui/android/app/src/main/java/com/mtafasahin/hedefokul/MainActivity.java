package com.mtafasahin.hedefokul;

import android.os.Bundle;

import com.getcapacitor.BridgeActivity;
import com.mtafasahin.hedefokul.widget.WidgetBridgePlugin;

public class MainActivity extends BridgeActivity {
    @Override
    public void onCreate(Bundle savedInstanceState) {
        // Issue #1452: the app's own plugin that feeds the home screen widgets.
        registerPlugin(WidgetBridgePlugin.class);
        super.onCreate(savedInstanceState);
    }
}
