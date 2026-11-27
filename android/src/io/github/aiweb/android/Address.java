// AIWeb Android app: the saved server address and the dialog that asks for it.
package io.github.aiweb.android;

import android.app.Activity;
import android.app.AlertDialog;
import android.content.SharedPreferences;
import android.net.Uri;
import android.text.InputType;
import android.widget.EditText;
import android.widget.LinearLayout;
import android.widget.TextView;
import java.util.function.Consumer;

final class Address {
    private static final String PREFS = "aiweb";
    private static final String KEY = "address";

    private Address() {}

    static String get(Activity a) {
        return prefs(a).getString(KEY, null);
    }

    // Asks for the address (pre-filled with the saved one, else the build default) and passes the cleaned URL on.
    static void ask(Activity a, String current, Consumer<String> done) {
        String start = current != null ? current : get(a);
        if (start == null) start = a.getString(R.string.default_address);
        int pad = (int) (20 * a.getResources().getDisplayMetrics().density);
        LinearLayout box = new LinearLayout(a);
        box.setOrientation(LinearLayout.VERTICAL);
        box.setPadding(pad, pad / 2, pad, 0);
        TextView help = new TextView(a);
        help.setText(R.string.address_help);
        EditText input = new EditText(a);
        input.setInputType(InputType.TYPE_CLASS_TEXT | InputType.TYPE_TEXT_VARIATION_URI);
        input.setHint(R.string.address_hint);
        input.setText(start);
        input.setSelectAllOnFocus(true);
        box.addView(help);
        box.addView(input);
        new AlertDialog.Builder(a)
            .setTitle(R.string.address_title)
            .setView(box)
            .setCancelable(false)
            .setPositiveButton(R.string.connect, (d, w) -> {
                String url = clean(input.getText().toString());
                if (url == null) { ask(a, input.getText().toString(), done); return; }
                prefs(a).edit().putString(KEY, url.split("#", 2)[0]).apply(); // the page keeps the token itself
                done.accept(url);
            })
            .show();
    }

    // Adds http:// and a path; keeps a pasted #t=token for this one load so the page can store it. Null if unusable.
    static String clean(String raw) {
        String s = raw.trim();
        if (s.isEmpty()) return null;
        if (!s.matches("(?i)^https?://.*")) s = "http://" + s;
        Uri u = Uri.parse(s);
        if (u.getHost() == null || u.getHost().isEmpty()) return null;
        String path = u.getPath() == null || u.getPath().isEmpty() ? "/" : u.getPath();
        String frag = u.getEncodedFragment();
        return u.getScheme() + "://" + u.getEncodedAuthority() + path + (frag != null ? "#" + frag : "");
    }

    // The address without a token fragment, for display and comparisons.
    static String origin(String url) {
        Uri u = Uri.parse(url);
        return u.getScheme() + "://" + u.getEncodedAuthority();
    }

    private static SharedPreferences prefs(Activity a) {
        return a.getSharedPreferences(PREFS, Activity.MODE_PRIVATE);
    }
}
