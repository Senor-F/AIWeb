// AIWeb Android app: the AIWeb chat page in a full-screen WebView, plus what a WebView lacks on its own
// (server address, file picker, downloads, offline screen, back button).
package io.github.aiweb.android;

import android.app.Activity;
import android.content.Intent;
import android.os.Bundle;
import android.webkit.CookieManager;
import android.webkit.WebSettings;
import android.webkit.WebView;

public class MainActivity extends Activity {
    // Closes the topmost open panel of the page (viewer, files, folder picker, sessions drawer); true if one was open.
    private static final String CLOSE_PANEL_JS =
        "(function(){var ids=['viewerClose','filesClose','pickerClose'];"
        + "for(var i=0;i<ids.length;i++){var b=document.getElementById(ids[i]);if(b&&b.offsetParent){b.click();return true;}}"
        + "var d=document.getElementById('drawer');"
        + "if(d&&d.classList.contains('open')){document.getElementById('drawerClose').click();return true;}"
        + "return false;})()";

    WebView web;
    Pages pages;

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
        web.setWebViewClient(pages.client());
        web.setWebChromeClient(pages.chrome());
        web.setDownloadListener(new Downloads(this));
        setContentView(web);
        if (state != null && web.restoreState(state) != null) return;
        String url = Address.get(this);
        if (url == null) Address.ask(this, null, this::load);
        else load(url);
    }

    void load(String url) {
        setContentView(web);
        web.loadUrl(url);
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
        web.destroy();
        super.onDestroy();
    }
}
