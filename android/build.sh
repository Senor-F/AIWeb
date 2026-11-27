#!/bin/sh
# Builds android/build/AIWeb.apk without Gradle: aapt2, javac, d8, zipalign, apksigner.
# Needs a JDK (17+) and the Android SDK (platform 34, build-tools 34): ANDROID_HOME or ~/Android/sdk.
# Default address in the app: AIWEB_HOST/AIWEB_PORT from the environment or the AIWeb env file;
# the user can change it in the app. Signing key: AIWEB_ANDROID_KEYSTORE (made on first build, keep it:
# updates only install over an app signed with the same key).
set -eu
here=$(cd "$(dirname "$0")" && pwd)
sdk=${ANDROID_HOME:-$HOME/Android/sdk}
tools=$sdk/build-tools/34.0.0
jar=$sdk/platforms/android-34/android.jar
conf=${XDG_CONFIG_HOME:-$HOME/.config}/aiweb
keystore=${AIWEB_ANDROID_KEYSTORE:-$conf/android.keystore}
out=$here/build
[ -n "${JAVA_HOME:-}" ] && PATH=$JAVA_HOME/bin:$PATH
for f in "$tools/aapt2" "$tools/d8" "$jar"; do [ -e "$f" ] || { echo "Missing $f (set ANDROID_HOME)" >&2; exit 1; }; done
command -v javac >/dev/null || { echo "javac not found (set JAVA_HOME)" >&2; exit 1; }

# Default address from the env file unless already set.
if [ -f "$conf/env" ]; then
  [ -n "${AIWEB_HOST:-}" ] || AIWEB_HOST=$(sed -n 's/^AIWEB_HOST=//p' "$conf/env")
  [ -n "${AIWEB_PORT:-}" ] || AIWEB_PORT=$(sed -n 's/^AIWEB_PORT=//p' "$conf/env")
fi
host=${AIWEB_HOST:-127.0.0.1}
case $host in 0.0.0.0|::) host= ;; esac # listening everywhere: no useful default, the user types it
address=${host:+http://$host:${AIWEB_PORT:-8787}/}

rm -rf "$out" && mkdir -p "$out/gen" "$out/classes" "$out/res/values"
printf '<resources><string name="default_address" translatable="false">%s</string></resources>\n' "$address" > "$out/res/values/config.xml"
for pair in mdpi:48 hdpi:72 xhdpi:96 xxhdpi:144 xxxhdpi:192; do
  mkdir -p "$out/res/mipmap-${pair%%:*}"
  rsvg-convert -w "${pair#*:}" -h "${pair#*:}" "$here/../public/icon.svg" -o "$out/res/mipmap-${pair%%:*}/ic_launcher.png"
done

"$tools/aapt2" compile --dir "$here/res" -o "$out/res-src.zip"
"$tools/aapt2" compile --dir "$out/res" -o "$out/res-gen.zip"
"$tools/aapt2" link -o "$out/unsigned.apk" -I "$jar" --manifest "$here/AndroidManifest.xml" \
  --java "$out/gen" "$out/res-src.zip" "$out/res-gen.zip"
javac -Xlint:all,-options,-deprecation -source 11 -target 11 -classpath "$jar" -d "$out/classes" \
  $(find "$here/src" "$out/gen" -name '*.java')
jar cf "$out/classes.jar" -C "$out/classes" .
"$tools/d8" --release --min-api 26 --lib "$jar" --output "$out" "$out/classes.jar"
(cd "$out" && zip -q -j unsigned.apk classes.dex)
"$tools/zipalign" -f -p 4 "$out/unsigned.apk" "$out/aligned.apk"

if [ ! -f "$keystore" ]; then
  mkdir -p "$(dirname "$keystore")"
  (umask 077 && head -c 24 /dev/urandom | base64 > "$keystore.pass")
  keytool -genkeypair -keystore "$keystore" -storepass:file "$keystore.pass" -alias aiweb \
    -keyalg RSA -keysize 3072 -validity 10000 -dname "CN=AIWeb" >/dev/null 2>&1
  chmod 600 "$keystore"
fi
"$tools/apksigner" sign --ks "$keystore" --ks-pass "file:$keystore.pass" --ks-key-alias aiweb \
  --out "$out/AIWeb.apk" "$out/aligned.apk"
rm -rf "$out/gen" "$out/classes" "$out/res" "$out"/*.zip "$out/unsigned.apk" "$out/aligned.apk" "$out/classes.dex" "$out/classes.jar" "$out/AIWeb.apk.idsig"
echo "Built $out/AIWeb.apk (default address: ${address:-none})"
