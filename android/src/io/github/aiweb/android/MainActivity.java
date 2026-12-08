// AIWeb Android app: the AIWeb chat page in a full-screen WebView, plus what a WebView lacks on its own
// (server address, file picker, downloads, offline screen, back button, notifications in the background).
package io.github.aiweb.android;

import android.app.Activity;
import android.content.Intent;
import android.os.Bundle;
import android.webkit.CookieManager;
import android.webkit.JavascriptInterface;
import android.webkit.WebSettings;
import android.webkit.WebView;
import org.json.JSONArray;
import org.json.JSONException;
import org.json.JSONObject;

public class MainActivity extends Activity {
    static final String EXTRA_SESSION = "session";
    // Closes the topmost open panel of the page (viewer, files, folder picker, sessions drawer); true if one was open.
    private static final String CLOSE_PANEL_JS =
        "(function(){var ids=['viewerClose','statsClose','filesClose','pickerClose'];"
        + "for(var i=0;i<ids.length;i++){var b=document.getElementById(ids[i]);if(b&&b.offsetParent){b.click();return true;}}"
        + "var d=document.getElementById('drawer');"
        + "if(d&&d.classList.contains('open')){document.getElementById('drawerClose').click();return true;}"
        + "return false;})()";

    WebView web;
    Pages pages;
    Voice voice;

    @Override
    protected void onCreate(Bundle state) {
        super.onCreate(state);
        web = new WebView(this);
        WebSettings s = web.getSettings();
        s.setJavaScriptEnabled(true);
        s.setDomStorageEnabled(true);
        s.setAllowFileAccess(false);
        s.setMediaPlaybackRequiresUserGesture(true);
        CookieManager.getInstance().setAcceptCookie(true);
        pages = new Pages(this);
        voice = new Voice(this);
        web.setWebViewClient(pages.client());
        web.setWebChromeClient(pages.chrome());
        web.setDownloadListener(new Downloads(this));
        web.addJavascriptInterface(new Bridge(this), "AIWebApp");
        setContentView(web);
        if (state != null && web.restoreState(state) != null) return;
        String url = Address.get(this);
        if (url == null) Machines.edit(this, -1);
        else load(url);
    }

    void load(String url) {
        setContentView(web);
        web.loadUrl(url);
    }

    @Override
    protected void onResume() {
        super.onResume();
        Watcher.appVisible = true;
        if (NotifySettings.enabled(this)) Watcher.start(this); // again, in case the system stopped it
    }

    @Override
    protected void onPause() {
        Watcher.appVisible = false;
        if (NotifySettings.enabled(this)) refreshToken(null);
        super.onPause();
    }

    // A tapped notification: switch the page to that session.
    @Override
    protected void onNewIntent(Intent intent) {
        super.onNewIntent(intent);
        String sid = intent.getStringExtra(EXTRA_SESSION);
        if (sid == null || web.getParent() == null) return;
        String q = JSONObject.quote(sid);
        web.evaluateJavascript("typeof activate==='function'&&activeId!==" + q
            + "&&sessions.some(function(s){return s.id===" + q + "})&&activate(" + q + ")", null);
    }

    // Copies the page's token for the background watcher, then runs `then` (may be null).
    void refreshToken(Runnable then) {
        web.evaluateJavascript("localStorage.getItem('aiweb-token')", value -> {
            try {
                if (!"null".equals(value)) NotifySettings.saveToken(this, new JSONArray("[" + value + "]").getString(0));
            } catch (JSONException ignored) {
                // no page loaded: keep the saved token
            }
            if (then != null) then.run();
        });
    }

    // What the page may call as window.AIWebApp (only AIWeb's own pages load in this WebView).
    static final class Bridge {
        private final MainActivity act;

        Bridge(MainActivity act) {
            this.act = act;
        }

        @JavascriptInterface
        public void openSettings() {
            act.runOnUiThread(() -> NotifySettings.show(act));
        }

        @JavascriptInterface
        public void openMachines() {
            act.runOnUiThread(() -> Machines.show(act));
        }

        @JavascriptInterface
        public String machineName() {
            String url = Address.get(act);
            return url == null ? "" : Machines.nameFor(act, url);
        }

        @JavascriptInterface
        public void startVoice() {
            act.runOnUiThread(act.voice::start);
        }

        @JavascriptInterface
        public void stopVoice() {
            act.runOnUiThread(act.voice::stop);
        }

        // replace: true for the first chunk of a reply (drops what was queued), false for the following ones.
        @JavascriptInterface
        public void speak(String text, boolean replace) {
            act.runOnUiThread(() -> act.voice.speak(text, replace));
        }

        @JavascriptInterface
        public void stopSpeaking() {
            act.runOnUiThread(act.voice::stopSpeaking);
        }
    }

    @Override
    protected void onSaveInstanceState(Bundle out) {
        super.onSaveInstanceState(out);
        web.saveState(out);
    }

    @Override
    protected void onActivityResult(int request, int result, Intent data) {
        if (!pages.onFileChosen(request, result, data)) super.onActivityResult(request, result, data);
    }

    @Override
    public void onRequestPermissionsResult(int request, String[] permissions, int[] results) {
        super.onRequestPermissionsResult(request, permissions, results);
        if (request == Voice.ASK_MIC) voice.onPermission(results);
    }

    @Override
    public void onBackPressed() {
        if (web.getParent() == null) { moveTaskToBack(true); return; }
        web.evaluateJavascript(CLOSE_PANEL_JS, closed -> {
            if ("true".equals(closed)) return;
            if (web.canGoBack()) web.goBack();
            else moveTaskToBack(true); // keep the page and its event stream alive in the background
        });
    }

    @Override
    protected void onDestroy() {
        if (voice != null) voice.destroy();
        web.destroy();
        super.onDestroy();
    }
}
