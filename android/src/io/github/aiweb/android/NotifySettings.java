// AIWeb Android app: notification settings (on/off and what to notify about), the dialog that changes them,
// and what the background watcher needs from the page (address, token).
package io.github.aiweb.android;

import android.Manifest;
import android.app.AlertDialog;
import android.content.Context;
import android.content.SharedPreferences;
import android.content.pm.PackageManager;
import android.os.Build;
import android.widget.CheckBox;
import android.widget.LinearLayout;
import android.widget.Switch;
import android.widget.TextView;

final class NotifySettings {
    static final String KEY_ENABLED = "notify";
    static final String KEY_REPLIES = "notify_replies";
    static final String KEY_MESSAGES = "notify_messages";
    static final String KEY_QUESTIONS = "notify_questions";
    private static final String KEY_TOKEN = "token";
    private static final int ASK_PERMISSION = 2;

    private NotifySettings() {}

    static boolean enabled(Context c) {
        return prefs(c).getBoolean(KEY_ENABLED, false);
    }

    static void setEnabled(Context c, boolean on) {
        prefs(c).edit().putBoolean(KEY_ENABLED, on).apply();
    }

    // One kind of notification (KEY_REPLIES, KEY_MESSAGES, KEY_QUESTIONS); all on by default.
    static boolean on(Context c, String key) {
        return prefs(c).getBoolean(key, true);
    }

    static String address(Context c) {
        return prefs(c).getString("address", null); // saved by Address
    }

    static String token(Context c) {
        String key = tokenKey(c);
        return key == null ? null : prefs(c).getString(key, null);
    }

    // Each machine has its own token, saved under its address.
    static void saveToken(Context c, String token) {
        String key = tokenKey(c);
        if (key != null && token != null && !token.isEmpty()) prefs(c).edit().putString(key, token).apply();
    }

    private static String tokenKey(Context c) {
        String address = address(c);
        return address == null ? null : KEY_TOKEN + ":" + Address.origin(address).toLowerCase(java.util.Locale.ROOT);
    }

    static void show(MainActivity a) {
        int pad = (int) (20 * a.getResources().getDisplayMetrics().density);
        LinearLayout box = new LinearLayout(a);
        box.setOrientation(LinearLayout.VERTICAL);
        box.setPadding(pad, pad / 2, pad, 0);
        Switch master = new Switch(a);
        master.setText(R.string.notify_master);
        master.setChecked(enabled(a));
        CheckBox replies = check(a, R.string.notify_replies, KEY_REPLIES);
        CheckBox messages = check(a, R.string.notify_messages, KEY_MESSAGES);
        CheckBox questions = check(a, R.string.notify_questions, KEY_QUESTIONS);
        TextView help = new TextView(a);
        help.setText(R.string.notify_help);
        help.setPadding(0, pad / 2, 0, 0);
        box.addView(master);
        box.addView(replies);
        box.addView(messages);
        box.addView(questions);
        box.addView(help);
        new AlertDialog.Builder(a)
            .setTitle(R.string.notify_title)
            .setView(box)
            .setNegativeButton(android.R.string.cancel, null)
            .setPositiveButton(android.R.string.ok, (d, w) -> {
                prefs(a).edit()
                    .putBoolean(KEY_REPLIES, replies.isChecked())
                    .putBoolean(KEY_MESSAGES, messages.isChecked())
                    .putBoolean(KEY_QUESTIONS, questions.isChecked())
                    .apply();
                apply(a, master.isChecked());
            })
            .show();
    }

    private static void apply(MainActivity a, boolean on) {
        setEnabled(a, on);
        if (!on) { Watcher.stop(a); return; }
        if (Build.VERSION.SDK_INT >= 33 && a.checkSelfPermission(Manifest.permission.POST_NOTIFICATIONS) != PackageManager.PERMISSION_GRANTED) {
            a.requestPermissions(new String[] { Manifest.permission.POST_NOTIFICATIONS }, ASK_PERMISSION);
        }
        a.refreshToken(() -> Watcher.start(a));
    }

    private static CheckBox check(Context c, int text, String key) {
        CheckBox b = new CheckBox(c);
        b.setText(text);
        b.setChecked(on(c, key));
        return b;
    }

    private static SharedPreferences prefs(Context c) {
        return c.getSharedPreferences("aiweb", Context.MODE_PRIVATE);
    }
}
