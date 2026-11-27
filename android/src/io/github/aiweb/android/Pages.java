// AIWeb Android app: WebView callbacks - keep AIWeb inside the app, open other links outside,
// show an offline screen when the server is unreachable, and answer the page's file picker.
package io.github.aiweb.android;

import android.content.ActivityNotFoundException;
import android.content.ClipData;
import android.content.Intent;
import android.net.Uri;
import android.view.Gravity;
import android.webkit.ValueCallback;
import android.webkit.WebChromeClient;
import android.webkit.WebResourceError;
import android.webkit.WebResourceRequest;
import android.webkit.WebView;
import android.webkit.WebViewClient;
import android.widget.Button;
import android.widget.LinearLayout;
import android.widget.TextView;
import android.widget.Toast;

final class Pages {
    private static final int PICK_FILES = 1;
    private final MainActivity act;
    private ValueCallback<Uri[]> pending;

    Pages(MainActivity act) {
        this.act = act;
    }

    WebViewClient client() {
        return new Client(this);
    }

    WebChromeClient chrome() {
        return new Chrome(this);
    }

    // Static nested classes: javac 21 marks inner-class constructors in a way d8 34 cannot read.
    private static final class Client extends WebViewClient {
        private final Pages p;

        Client(Pages p) {
            this.p = p;
        }

        @Override
        public boolean shouldOverrideUrlLoading(WebView view, WebResourceRequest req) {
            Uri u = req.getUrl();
            String scheme = u.getScheme();
            if ("blob".equals(scheme) || "data".equals(scheme) || p.isServer(u)) return false;
            p.openOutside(u);
            return true;
        }

        @Override
        public void onReceivedError(WebView view, WebResourceRequest req, WebResourceError err) {
            if (req.isForMainFrame()) p.showOffline(String.valueOf(err.getDescription()));
        }
    }

    private static final class Chrome extends WebChromeClient {
        private final Pages p;

        Chrome(Pages p) {
            this.p = p;
        }

        @Override
        public boolean onShowFileChooser(WebView view, ValueCallback<Uri[]> callback, FileChooserParams params) {
            if (p.pending != null) p.pending.onReceiveValue(null);
            p.pending = callback;
            Intent pick = params.createIntent();
            if (params.getMode() == FileChooserParams.MODE_OPEN_MULTIPLE) pick.putExtra(Intent.EXTRA_ALLOW_MULTIPLE, true);
            try {
                p.act.startActivityForResult(pick, PICK_FILES);
            } catch (ActivityNotFoundException e) {
                p.pending = null;
                Toast.makeText(p.act, R.string.no_app, Toast.LENGTH_SHORT).show();
                return false;
            }
            return true;
        }
    }

    // Hands the picked files (one or several) back to the page; true if the result was ours.
    boolean onFileChosen(int request, int result, Intent data) {
        if (request != PICK_FILES) return false;
        if (pending == null) return true;
        Uri[] uris = null;
        if (result == MainActivity.RESULT_OK && data != null) {
            ClipData clip = data.getClipData();
            if (clip != null) {
                uris = new Uri[clip.getItemCount()];
                for (int i = 0; i < uris.length; i++) uris[i] = clip.getItemAt(i).getUri();
            } else if (data.getData() != null) {
                uris = new Uri[] { data.getData() };
            }
        }
        pending.onReceiveValue(uris);
        pending = null;
        return true;
    }

    private boolean isServer(Uri u) {
        String saved = Address.get(act);
        return saved != null && Address.origin(saved).equalsIgnoreCase(u.getScheme() + "://" + u.getEncodedAuthority());
    }

    private void openOutside(Uri u) {
        try {
            act.startActivity(new Intent(Intent.ACTION_VIEW, u));
        } catch (ActivityNotFoundException e) {
            Toast.makeText(act, R.string.no_app, Toast.LENGTH_SHORT).show();
        }
    }

    private void showOffline(String reason) {
        String saved = Address.get(act);
        int pad = (int) (24 * act.getResources().getDisplayMetrics().density);
        LinearLayout box = new LinearLayout(act);
        box.setOrientation(LinearLayout.VERTICAL);
        box.setGravity(Gravity.CENTER);
        box.setPadding(pad, pad, pad, pad);
        TextView msg = new TextView(act);
        msg.setText(act.getString(R.string.unreachable, saved, reason));
        msg.setTextSize(17);
        msg.setGravity(Gravity.CENTER);
        Button retry = new Button(act);
        retry.setText(R.string.retry);
        retry.setOnClickListener(v -> act.load(Address.get(act)));
        Button change = new Button(act);
        change.setText(R.string.change_address);
        change.setOnClickListener(v -> Address.ask(act, null, act::load));
        box.addView(msg);
        box.addView(retry);
        box.addView(change);
        act.setContentView(box);
    }
}
