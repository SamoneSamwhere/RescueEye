package com.rescueeye.app;

import android.content.SharedPreferences;
import android.os.Bundle;
import android.util.Log;
import com.getcapacitor.BridgeActivity;
import com.getcapacitor.plugin.WebView;
import java.io.File;
import org.json.JSONException;
import org.json.JSONObject;

public class MainActivity extends BridgeActivity {

    @Override
    public void onCreate(Bundle savedInstanceState) {
        leaveUnconfirmedUpdate();
        super.onCreate(savedInstanceState);
    }

    /**
     * Goes back to the last working version when the downloaded one (see
     * src/lib/appUpdate.ts) never reported that it started. The updater plugin
     * does this itself 10 seconds after switching, but only in that same run:
     * a responder who closes a blank app sooner would otherwise be left with
     * it for good. Reads the plugin's own records, before the page is loaded.
     */
    private void leaveUnconfirmedUpdate() {
        SharedPreferences prefs = getSharedPreferences(WebView.WEBVIEW_PREFS_NAME, MODE_PRIVATE);
        String path = prefs.getString(WebView.CAP_SERVER_PATH, null);
        if (path == null || !path.startsWith("/")) return; // the version inside the APK
        File current = new File(path);
        if (started(prefs, current.getName())) return;

        String previous = prefs.getString("pastVersion", "builtin");
        File fallback = new File(current.getParentFile(), previous);
        SharedPreferences.Editor editor = prefs.edit();
        if (started(prefs, previous) && new File(fallback, "index.html").exists()) {
            editor.putString(WebView.CAP_SERVER_PATH, fallback.getPath());
        } else {
            editor.remove(WebView.CAP_SERVER_PATH);
        }
        editor.commit();
        Log.w("RescueEye", "Update " + current.getName() + " never started; back to " + previous);
    }

    private static boolean started(SharedPreferences prefs, String bundleId) {
        try {
            return "success".equals(new JSONObject(prefs.getString(bundleId + "_info", "{}")).optString("status"));
        } catch (JSONException e) {
            return false;
        }
    }
}
