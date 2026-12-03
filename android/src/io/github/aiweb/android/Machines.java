// AIWeb Android app: saved machines (a name and an address each, e.g. a Tailscale IP and port),
// the picker that switches between them, and the add/edit dialog.
package io.github.aiweb.android;

import android.app.AlertDialog;
import android.content.Context;
import android.content.SharedPreferences;
import android.net.Uri;
import android.text.InputType;
import android.widget.EditText;
import android.widget.LinearLayout;
import android.widget.TextView;
import java.util.ArrayList;
import java.util.List;
import org.json.JSONArray;
import org.json.JSONException;
import org.json.JSONObject;

final class Machines {
    private static final String KEY = "machines";

    static final class Machine {
        final String name;
        final String url;

        Machine(String name, String url) {
            this.name = name;
            this.url = url;
        }
    }

    private Machines() {}

    // The saved list; an address saved before machines existed becomes the first entry.
    static List<Machine> list(Context c) {
        List<Machine> out = new ArrayList<>();
        try {
            JSONArray arr = new JSONArray(prefs(c).getString(KEY, "[]"));
            for (int i = 0; i < arr.length(); i++) {
                JSONObject o = arr.getJSONObject(i);
                out.add(new Machine(o.getString("name"), o.getString("url")));
            }
        } catch (JSONException e) {
            out.clear(); // unreadable list: start again from the current address
        }
        String current = Address.get(c);
        if (out.isEmpty() && current != null) out.add(new Machine(Uri.parse(current).getHost(), current));
        return out;
    }

    // The name of the machine at this address, else its host.
    static String nameFor(Context c, String url) {
        for (Machine m : list(c)) if (Address.sameServer(m.url, url)) return m.name;
        return Uri.parse(url).getHost();
    }

    // Picker: tap a machine to switch to it, hold one to edit or remove it.
    static void show(MainActivity a) {
        List<Machine> all = list(a);
        String current = Address.get(a);
        String[] items = new String[all.size()];
        int checked = -1;
        for (int i = 0; i < items.length; i++) {
            Machine m = all.get(i);
            items[i] = m.name + "  ·  " + Uri.parse(m.url).getEncodedAuthority();
            if (Address.sameServer(m.url, current)) checked = i;
        }
        AlertDialog d = new AlertDialog.Builder(a)
            .setTitle(R.string.machines_title)
            .setSingleChoiceItems(items, checked, (dlg, w) -> { dlg.dismiss(); connect(a, all.get(w).url); })
            .setNeutralButton(R.string.machine_add, (dlg, w) -> edit(a, -1))
            .setNegativeButton(android.R.string.cancel, null)
            .create();
        d.setOnShowListener(x -> d.getListView().setOnItemLongClickListener((p, v, pos, id) -> {
            d.dismiss();
            edit(a, pos);
            return true;
        }));
        d.show();
    }

    // Add (index -1) or edit one machine. With no machine saved yet the dialog cannot be cancelled.
    static void edit(MainActivity a, int index) {
        List<Machine> all = list(a);
        Machine old = index >= 0 ? all.get(index) : null;
        int pad = (int) (20 * a.getResources().getDisplayMetrics().density);
        LinearLayout box = new LinearLayout(a);
        box.setOrientation(LinearLayout.VERTICAL);
        box.setPadding(pad, pad / 2, pad, 0);
        TextView help = new TextView(a);
        help.setText(R.string.address_help);
        EditText name = field(a, R.string.machine_name_hint, old != null ? old.name : "", InputType.TYPE_TEXT_FLAG_CAP_WORDS);
        String start = old != null ? old.url : all.isEmpty() ? a.getString(R.string.default_address) : "";
        EditText address = field(a, R.string.address_hint, start, InputType.TYPE_TEXT_VARIATION_URI);
        box.addView(help);
        box.addView(name);
        box.addView(address);
        AlertDialog.Builder b = new AlertDialog.Builder(a)
            .setTitle(old != null ? R.string.machine_edit : R.string.machine_add)
            .setView(box)
            .setCancelable(!all.isEmpty())
            .setPositiveButton(R.string.connect, (d, w) -> {
                String url = Address.clean(address.getText().toString());
                if (url == null) { edit(a, index); return; }
                String label = name.getText().toString().trim();
                Machine m = new Machine(label.isEmpty() ? Uri.parse(url).getHost() : label, url.split("#", 2)[0]);
                if (old != null) all.set(index, m);
                else all.add(m);
                save(a, all);
                connect(a, url);
            });
        if (!all.isEmpty()) b.setNegativeButton(android.R.string.cancel, null);
        if (old != null && all.size() > 1) b.setNeutralButton(R.string.machine_remove, (d, w) -> {
            all.remove(index);
            save(a, all);
            if (Address.sameServer(old.url, Address.get(a))) connect(a, all.get(0).url);
        });
        b.show();
    }

    // Shows that machine and points the background watcher at it (its own saved token, if any).
    static void connect(MainActivity a, String url) {
        Address.set(a, url);
        a.load(url);
        if (NotifySettings.enabled(a)) {
            Watcher.stop(a);
            Watcher.start(a);
        }
    }

    private static EditText field(Context c, int hint, String text, int variation) {
        EditText e = new EditText(c);
        e.setInputType(InputType.TYPE_CLASS_TEXT | variation);
        e.setHint(hint);
        e.setText(text);
        e.setSingleLine(true);
        return e;
    }

    private static void save(Context c, List<Machine> all) {
        JSONArray arr = new JSONArray();
        try {
            for (Machine m : all) arr.put(new JSONObject().put("name", m.name).put("url", m.url));
        } catch (JSONException e) {
            throw new IllegalStateException(e); // put() with string values does not fail
        }
        prefs(c).edit().putString(KEY, arr.toString()).apply();
    }

    private static SharedPreferences prefs(Context c) {
        return c.getSharedPreferences("aiweb", Context.MODE_PRIVATE);
    }
}
