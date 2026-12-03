// AIWeb Android app: foreground service that keeps its own event stream to the server while notifications
// are on, so finished replies, messages between sessions and questions reach the phone in the background.
package io.github.aiweb.android;

import android.app.Notification;
import android.app.NotificationChannel;
import android.app.NotificationManager;
import android.app.PendingIntent;
import android.app.Service;
import android.content.Context;
import android.content.Intent;
import android.content.pm.ServiceInfo;
import android.net.Uri;
import android.os.Build;
import android.os.IBinder;
import java.io.BufferedReader;
import java.io.InputStreamReader;
import java.net.HttpURLConnection;
import java.net.URL;
import java.nio.charset.StandardCharsets;

public class Watcher extends Service {
    static final String CHANNEL_WATCH = "watch";
    static final String CHANNEL_ALERTS = "alerts";
    static final String ACTION_STOP = "io.github.aiweb.android.STOP_WATCHING";
    private static final int ONGOING_ID = 1;
    private static final int READ_TIMEOUT_MS = 70_000; // the server pings every 25 s
    private static final long MAX_WAIT_MS = 60_000;

    // True while the app window is on screen: the page itself shows everything then.
    static volatile boolean appVisible;

    private volatile boolean running;
    private volatile HttpURLConnection conn;
    private Thread thread;
    private Alerts alerts;

    static void start(Context c) {
        c.startForegroundService(new Intent(c, Watcher.class));
    }

    static void stop(Context c) {
        c.stopService(new Intent(c, Watcher.class));
    }

    @Override
    public void onCreate() {
        super.onCreate();
        makeChannels(this);
        alerts = new Alerts(this);
    }

    @Override
    public int onStartCommand(Intent intent, int flags, int startId) {
        if (intent != null && ACTION_STOP.equals(intent.getAction())) {
            NotifySettings.setEnabled(this, false);
            stopSelf();
            return START_NOT_STICKY;
        }
        if (!NotifySettings.enabled(this)) { stopSelf(); return START_NOT_STICKY; }
        try {
            Notification n = ongoing(getString(R.string.watch_connecting));
            if (Build.VERSION.SDK_INT >= 29) startForeground(ONGOING_ID, n, ServiceInfo.FOREGROUND_SERVICE_TYPE_DATA_SYNC);
            else startForeground(ONGOING_ID, n);
        } catch (RuntimeException e) { // not allowed from the background on newer Android: wait for the app
            stopSelf();
            return START_NOT_STICKY;
        }
        if (thread == null) {
            running = true;
            thread = new Thread(this::loop, "aiweb-watch");
            thread.start();
        }
        return START_STICKY;
    }

    @Override
    public void onDestroy() {
        running = false;
        HttpURLConnection c = conn;
        if (c != null) c.disconnect();
        if (thread != null) thread.interrupt();
        super.onDestroy();
    }

    @Override
    public IBinder onBind(Intent intent) {
        return null;
    }

    // Connects, reads events until the stream ends, then waits (3 s doubling to 60 s) and tries again.
    private void loop() {
        long wait = 3_000;
        while (running) {
            String status;
            try {
                if (stream()) wait = 3_000;
                status = getString(R.string.watch_reconnecting);
            } catch (BadToken e) {
                status = getString(R.string.watch_bad_token);
            } catch (Exception e) {
                status = getString(R.string.watch_offline);
            }
            if (!running) return;
            update(status);
            try {
                Thread.sleep(wait);
            } catch (InterruptedException e) {
                return;
            }
            wait = Math.min(wait * 2, MAX_WAIT_MS);
        }
    }

    // One connection; true if it was established before it ended.
    private boolean stream() throws Exception {
        String address = NotifySettings.address(this);
        String token = NotifySettings.token(this);
        if (address == null || token == null) throw new BadToken();
        String url = address.substring(0, address.lastIndexOf('/') + 1) + "events?t=" + Uri.encode(token); // like the page's relative URL
        HttpURLConnection c = (HttpURLConnection) new URL(url).openConnection();
        conn = c;
        try {
            c.setConnectTimeout(15_000);
            c.setReadTimeout(READ_TIMEOUT_MS);
            c.setRequestProperty("Accept", "text/event-stream");
            if (c.getResponseCode() == 401) throw new BadToken();
            if (c.getResponseCode() != 200) throw new java.io.IOException("HTTP " + c.getResponseCode());
            update(getString(R.string.watch_connected, Machines.nameFor(this, address)));
            try (BufferedReader in = new BufferedReader(new InputStreamReader(c.getInputStream(), StandardCharsets.UTF_8))) {
                String line;
                while (running && (line = in.readLine()) != null) {
                    if (line.startsWith("data: ")) alerts.onEvent(line.substring(6));
                }
            }
            return true;
        } finally {
            c.disconnect();
            conn = null;
        }
    }

    private void update(String text) {
        getSystemService(NotificationManager.class).notify(ONGOING_ID, ongoing(text));
    }

    private Notification ongoing(String text) {
        Intent stop = new Intent(this, Watcher.class).setAction(ACTION_STOP);
        PendingIntent stopPi = PendingIntent.getService(this, 0, stop, PendingIntent.FLAG_IMMUTABLE);
        return new Notification.Builder(this, CHANNEL_WATCH)
            .setSmallIcon(android.R.drawable.stat_notify_chat)
            .setContentTitle(getString(R.string.watch_title))
            .setContentText(text)
            .setOngoing(true)
            .setContentIntent(openApp(this, null))
            .addAction(new Notification.Action.Builder(null, getString(R.string.watch_stop), stopPi).build())
            .build();
    }

    // Opens the app; with a session id the page switches to that session.
    static PendingIntent openApp(Context c, String sid) {
        Intent i = new Intent(c, MainActivity.class).addFlags(Intent.FLAG_ACTIVITY_SINGLE_TOP);
        if (sid != null) i.putExtra(MainActivity.EXTRA_SESSION, sid);
        int code = sid == null ? 0 : sid.hashCode();
        return PendingIntent.getActivity(c, code, i, PendingIntent.FLAG_IMMUTABLE | PendingIntent.FLAG_UPDATE_CURRENT);
    }

    static void makeChannels(Context c) {
        NotificationManager nm = c.getSystemService(NotificationManager.class);
        NotificationChannel watch = new NotificationChannel(CHANNEL_WATCH, c.getString(R.string.channel_watch), NotificationManager.IMPORTANCE_MIN);
        watch.setShowBadge(false);
        nm.createNotificationChannel(watch);
        nm.createNotificationChannel(new NotificationChannel(CHANNEL_ALERTS, c.getString(R.string.channel_alerts), NotificationManager.IMPORTANCE_HIGH));
    }

    private static final class BadToken extends Exception {
        private static final long serialVersionUID = 1L;
    }
}
