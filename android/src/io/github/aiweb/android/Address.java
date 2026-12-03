// AIWeb Android app: the address of the machine the app shows now, and helpers to clean and compare addresses.
package io.github.aiweb.android;

import android.content.Context;
import android.content.SharedPreferences;
import android.net.Uri;

final class Address {
    private static final String KEY = "address";

    private Address() {}

    static String get(Context c) {
        return prefs(c).getString(KEY, null);
    }

    static void set(Context c, String url) {
        prefs(c).edit().putString(KEY, url.split("#", 2)[0]).apply(); // the page keeps the token itself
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

    // The address without path or token fragment, for display and comparisons.
    static String origin(String url) {
        Uri u = Uri.parse(url);
        return u.getScheme() + "://" + u.getEncodedAuthority();
    }

    static boolean sameServer(String a, String b) {
        return a != null && b != null && origin(a).equalsIgnoreCase(origin(b));
    }

    private static SharedPreferences prefs(Context c) {
        return c.getSharedPreferences("aiweb", Context.MODE_PRIVATE);
    }
}
