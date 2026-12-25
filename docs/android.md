# Android app

Shows AIWeb full screen, with background notifications and voice input. The agents keep running on your computer. Needs Android 8 or newer.

## Install

1. Start AIWeb on an address the phone can reach ([how](../README.md#use-it-from-your-phone)).
2. Copy [`android/AIWeb.apk`](../android/AIWeb.apk) to the phone and open it.
3. Enter a name and paste the full link, including `#t=`.

## Use

- **Sessions drawer → Machine**: switch, or add another. Hold one to edit or remove it.
- **Sessions drawer → Notifications**: choose what to be told about. If they stop, let AIWeb run without battery limits.
- **Mic button**: dictate a message.

## Build

Needs JDK 17+, `rsvg-convert`, `zip` and the Android SDK (platform 34, build-tools 34) in `ANDROID_HOME` or `~/Android/sdk`.

```bash
android/build.sh    # writes android/build/AIWeb.apk
```

The first build creates a signing key, `~/.config/aiweb/android.keystore`, and its password file `android.keystore.pass`. Back up both: an update installs only if it is signed with the same key. The ready-made APK uses a different key, so uninstall it before you install your own build.

The build puts `AIWEB_HOST` and `AIWEB_PORT` from `~/.config/aiweb/env` into the app as its default address. Before sharing an APK, build it with `AIWEB_HOST=0.0.0.0` to leave them out.

## Run the agents on the phone

This uses [Termux](https://termux.dev) and pi. Claude Code is not supported.

1. On the computer, in the AIWeb folder: `git bundle create aiweb.bundle HEAD`
2. Copy `aiweb.bundle` and the files in `android/termux/` to `Download/aiweb-termux/` on the phone.
3. In Termux:

   ```bash
   termux-setup-storage
   bash ~/storage/downloads/aiweb-termux/setup.sh
   ```

4. Follow the login steps it prints, then run `aiweb address` and add that link in the app.

`aiweb start`, `stop`, `restart`, `status` and `log` control the server. To update, copy a newer bundle and run `setup.sh` again.
