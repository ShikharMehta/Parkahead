#!/usr/bin/env bash
# Creates the Android, iOS and web project folders if they are missing,
# then applies ParkAhead's settings. Safe to run more than once.
set -euo pipefail
cd "$(dirname "$0")/.."

if [ ! -d android ] || [ ! -d ios ] || [ ! -d web ]; then
  flutter create --platforms=android,ios,web --org com.parkahead --project-name parkahead --no-pub .
  rm -f test/widget_test.dart
fi

manifest=android/app/src/main/AndroidManifest.xml
# Internet access, and plain-HTTP access for the local demo server.
grep -q 'android.permission.INTERNET' "$manifest" || \
  sed -i 's|<application|<uses-permission android:name="android.permission.INTERNET"/>\n    <application|' "$manifest"
grep -q 'usesCleartextTraffic' "$manifest" || \
  sed -i 's|<application|<application android:usesCleartextTraffic="true"|' "$manifest"
sed -i 's|android:label="parkahead"|android:label="ParkAhead"|' "$manifest"

plist=ios/Runner/Info.plist
sed -i 's|<string>Parkahead</string>|<string>ParkAhead</string>|' "$plist"
# Allow plain HTTP to the local demo server on iOS.
grep -q 'NSAllowsArbitraryLoads' "$plist" || \
  sed -i 's|<dict>|<dict>\n\t<key>NSAppTransportSecurity</key>\n\t<dict>\n\t\t<key>NSAllowsArbitraryLoads</key>\n\t\t<true/>\n\t</dict>|' "$plist"

sed -i 's|<title>parkahead</title>|<title>ParkAhead</title>|' web/index.html
echo "Platform folders ready."
