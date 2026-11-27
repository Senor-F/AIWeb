// AIWeb Android app: the viewer's Download button gets a one-off server link; the system download
// manager saves it to Downloads and shows a notification.
package io.github.aiweb.android;

import android.app.Activity;
import android.app.DownloadManager;
import android.net.Uri;
import android.os.Environment;
import android.webkit.CookieManager;
import android.webkit.DownloadListener;
import android.webkit.URLUtil;
import android.widget.Toast;

final class Downloads implements DownloadListener {
    private final Activity act;

    Downloads(Activity act) {
        this.act = act;
    }

    @Override
    public void onDownloadStart(String url, String userAgent, String disposition, String mime, long length) {
        if (!url.startsWith("http")) return; // blob: and data: links are handled by the page itself
        String name = URLUtil.guessFileName(url, disposition, mime);
        try {
            DownloadManager.Request req = new DownloadManager.Request(Uri.parse(url))
                .setMimeType(mime)
                .addRequestHeader("User-Agent", userAgent)
                .setTitle(name)
                .setNotificationVisibility(DownloadManager.Request.VISIBILITY_VISIBLE_NOTIFY_COMPLETED)
                .setDestinationInExternalPublicDir(Environment.DIRECTORY_DOWNLOADS, name);
            String cookies = CookieManager.getInstance().getCookie(url);
            if (cookies != null) req.addRequestHeader("Cookie", cookies);
            ((DownloadManager) act.getSystemService(Activity.DOWNLOAD_SERVICE)).enqueue(req);
            Toast.makeText(act, act.getString(R.string.downloading, name), Toast.LENGTH_SHORT).show();
        } catch (RuntimeException e) {
            Toast.makeText(act, act.getString(R.string.download_failed, e.getMessage()), Toast.LENGTH_LONG).show();
        }
    }
}
