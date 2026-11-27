#!/usr/bin/env bash
set -euo pipefail

mode="${1:-run}"
configuration="${CONFIGURATION:-debug}"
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

swift build --package-path "$root" -c "$configuration"
build_binary="$(swift build --package-path "$root" -c "$configuration" --show-bin-path)/$app_name"
mkdir -p "$contents/MacOS" "$contents/Resources/scenery"
install -m 644 "$root"/assets/scenery/*.png "$contents/Resources/scenery/"
install -m 644 "$root/assets/AppIcon.icns" "$contents/Resources/AppIcon.icns"
install -m 644 "$root/assets/Assets.car" "$contents/Resources/Assets.car"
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
  <string>Vitrola</string>
  <key>CFBundleDisplayName</key>
  <string>Vitrola</string>
  <key>CFBundleIconFile</key>
  <string>AppIcon</string>
  <key>CFBundleIconName</key>
  <string>AppIcon</string>
  <key>CFBundlePackageType</key>
  <string>APPL</string>
  <key>CFBundleShortVersionString</key>
  <string>0.1.8</string>
  <key>CFBundleVersion</key>
  <string>9</string>
  <key>CFBundleURLTypes</key>
  <array><dict>
    <key>CFBundleURLName</key><string>org.selfstream.vitrola.links</string>
    <key>CFBundleURLSchemes</key><array><string>vitrola</string><string>discoteca</string></array>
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
# Assinatura estável: com identidade fixa o Keychain lembra o "Sempre permitir"
# entre builds. Sem ela (ad-hoc), cada build vira um app novo e o macOS pede a senha de novo.
# Identidade local criada com: CN="Discoteca Local Signing" (codeSigning), no login keychain.
sign_identity="${DISCOTECA_SIGN_IDENTITY:-Discoteca Local Signing}"
if /usr/bin/security find-identity -p codesigning 2>/dev/null | grep -q "\"$sign_identity\""; then
  /usr/bin/codesign --force --sign "$sign_identity" "$app" >/dev/null 2>&1
else
  echo "aviso: identidade '$sign_identity' não encontrada; assinando ad-hoc (o Keychain vai pedir senha a cada build)" >&2
  /usr/bin/codesign --force --sign - "$app" >/dev/null 2>&1
fi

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
