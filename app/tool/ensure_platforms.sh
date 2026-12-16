#!/usr/bin/env bash
# Creates the Android, iOS and web project folders if missing, generates the app icons,
# then applies ParkAhead's settings. Safe to run more than once.
#   ./tool/ensure_platforms.sh                 demo builds (plain HTTP allowed for the local demo server)
#   ./tool/ensure_platforms.sh --no-cleartext  store / live builds
set -euo pipefail
cd "$(dirname "$0")/.."

if [ ! -d android ] || [ ! -d ios ] || [ ! -d web ]; then
  flutter create --platforms=android,ios,web --org com.parkahead --project-name parkahead --no-pub .
  rm -f test/widget_test.dart
fi
flutter pub get
dart run flutter_launcher_icons
python3 tool/configure_platforms.py "$@"
