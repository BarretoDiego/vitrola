#!/usr/bin/env bash
set -euo pipefail

mode="${1:-run}"
app_name=DiscotecaMac
bundle_id=br.com.discoteca.mac
root="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
app="$root/dist/$app_name.app"
contents="$app/Contents"
binary="$contents/MacOS/$app_name"

case "$mode" in
  run|--build|--debug|--logs|--telemetry|--verify) ;;
  *) printf 'Uso: %s [--build|--debug|--logs|--telemetry|--verify]\n' "$0" >&2; exit 2 ;;
esac

swift build --package-path "$root"
build_binary="$(swift build --package-path "$root" --show-bin-path)/$app_name"
mkdir -p "$contents/MacOS" "$contents/Resources/scenery"
install -m 644 "$root"/assets/scenery/*.png "$contents/Resources/scenery/"
install -m 644 "$root/assets/Discoteca.icns" "$contents/Resources/Discoteca.icns"
install -m 644 "$root/../homelab-music/discoteca/pairing.py" "$contents/Resources/pairing.py"
if ! cmp -s "$build_binary" "$binary"; then
  install -m 755 "$build_binary" "$binary.new"
  mv -f "$binary.new" "$binary"
fi

cat > "$contents/Info.plist" <<PLIST
<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE plist PUBLIC "-//Apple Computer//DTD PLIST 1.0//EN" "https://www.apple.com/DTDs/PropertyList-1.0.dtd">
<plist version="1.0">
<dict>
  <key>CFBundleExecutable</key>
  <string>$app_name</string>
  <key>CFBundleIdentifier</key>
  <string>$bundle_id</string>
  <key>CFBundleName</key>
  <string>Discoteca</string>
  <key>CFBundleDisplayName</key>
  <string>Discoteca</string>
  <key>CFBundleIconFile</key>
  <string>Discoteca.icns</string>
  <key>CFBundlePackageType</key>
  <string>APPL</string>
  <key>CFBundleShortVersionString</key>
  <string>0.1.8</string>
  <key>CFBundleVersion</key>
  <string>9</string>
  <key>CFBundleURLTypes</key>
  <array><dict>
    <key>CFBundleURLName</key><string>br.com.discoteca.pairing</string>
    <key>CFBundleURLSchemes</key><array><string>discoteca</string></array>
  </dict></array>
  <key>LSMinimumSystemVersion</key>
  <string>14.0</string>
  <key>NSPrincipalClass</key>
  <string>NSApplication</string>
  <key>NSAppTransportSecurity</key>
  <dict>
    <key>NSAllowsLocalNetworking</key>
    <true/>
  </dict>
</dict>
</plist>
PLIST
/usr/bin/plutil -lint "$contents/Info.plist" >/dev/null
/usr/bin/codesign --force --sign - "$app" >/dev/null 2>&1

case "$mode" in
  --build)
    printf '%s\n' "$app"
    ;;
  run)
    /usr/bin/open "$app"
    ;;
  --debug)
    lldb -- "$binary"
    ;;
  --logs)
    /usr/bin/open "$app"
    /usr/bin/log stream --info --style compact --predicate "process == \"$app_name\""
    ;;
  --telemetry)
    /usr/bin/open "$app"
    /usr/bin/log stream --info --style compact --predicate "subsystem == \"$bundle_id\""
    ;;
  --verify)
    /usr/bin/open "$app"
    for attempt in 1 2 3 4 5; do
      if ps -axo comm= | awk -v app="$binary" '$0 == app { found=1 } END { exit !found }'; then
        printf '%s em execução\n' "$app"
        exit 0
      fi
      sleep 1
    done
    printf '%s não permaneceu em execução\n' "$app" >&2
    exit 1
    ;;
esac
