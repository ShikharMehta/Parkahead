#!/usr/bin/env python3
"""Applies ParkAhead's settings to the generated Android, iOS and web projects.

Run after `flutter create` (ensure_platforms.sh does this). Safe to run repeatedly.
  --cleartext     allow plain-HTTP (needed for the local demo server; default)
  --no-cleartext  HTTPS only (store / live builds)
"""
import re
import sys
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
APP_ID = 'com.parkahead.app'
cleartext = '--no-cleartext' not in sys.argv


def patch(path: Path, fn):
    text = path.read_text()
    new = fn(text)
    if new != text:
        path.write_text(new)
        print(f'updated {path.relative_to(ROOT)}')


def manifest(t: str) -> str:
    t = t.replace('android:label="parkahead"', 'android:label="ParkAhead"')
    perms = ['android.permission.INTERNET', 'android.permission.POST_NOTIFICATIONS', 'android.permission.RECEIVE_BOOT_COMPLETED']
    for p in perms:
        if p not in t:
            t = t.replace('<application', f'<uses-permission android:name="{p}"/>\n    <application', 1)
    t = re.sub(r'\s*android:usesCleartextTraffic="(true|false)"', '', t)
    if cleartext:
        t = t.replace('<application', '<application android:usesCleartextTraffic="true"', 1)
    # Receivers that deliver scheduled reminders, including after a phone restart.
    if 'ScheduledNotificationReceiver' not in t:
        receivers = '''
        <receiver android:exported="false" android:name="com.dexterous.flutterlocalnotifications.ScheduledNotificationReceiver" />
        <receiver android:exported="false" android:name="com.dexterous.flutterlocalnotifications.ScheduledNotificationBootReceiver">
            <intent-filter>
                <action android:name="android.intent.action.BOOT_COMPLETED"/>
                <action android:name="android.intent.action.MY_PACKAGE_REPLACED"/>
                <action android:name="android.intent.action.QUICKBOOT_POWERON"/>
            </intent-filter>
        </receiver>
    </application>'''
        t = t.replace('</application>', receivers, 1)
    return t


SIGNING_PROPS = '''
// Release signing: android/key.properties (written by CI from secrets) or the debug key.
val keystorePropertiesFile = rootProject.file("key.properties")
val keystoreProperties = Properties()
if (keystorePropertiesFile.exists()) {
    keystoreProperties.load(FileInputStream(keystorePropertiesFile))
}

'''

SIGNING_CONFIG = '''
    signingConfigs {
        create("release") {
            if (keystorePropertiesFile.exists()) {
                keyAlias = keystoreProperties["keyAlias"] as String
                keyPassword = keystoreProperties["keyPassword"] as String
                storeFile = file(keystoreProperties["storeFile"] as String)
                storePassword = keystoreProperties["storePassword"] as String
            }
        }
    }
'''


def gradle(t: str) -> str:
    t = re.sub(r'applicationId\s*=\s*"[^"]+"', f'applicationId = "{APP_ID}"', t)
    if 'import java.util.Properties' not in t:
        t = 'import java.io.FileInputStream\nimport java.util.Properties\n\n' + t
    if 'keystorePropertiesFile' not in t:
        t = t.replace('\nandroid {', '\n' + SIGNING_PROPS + 'android {', 1)
        t = t.replace('android {\n', 'android {' + SIGNING_CONFIG, 1)
    t = t.replace('signingConfig = signingConfigs.getByName("debug")',
                  'signingConfig = if (keystorePropertiesFile.exists()) signingConfigs.getByName("release") '
                  'else signingConfigs.getByName("debug")')
    # Scheduled notifications need Java 8+ APIs on older Android versions.
    if 'isCoreLibraryDesugaringEnabled' not in t:
        t = re.sub(r'compileOptions\s*\{', 'compileOptions {\n        isCoreLibraryDesugaringEnabled = true', t, count=1)
    if 'desugar_jdk_libs' not in t:
        t = t.rstrip() + '\n\ndependencies {\n    coreLibraryDesugaring("com.android.tools:desugar_jdk_libs:2.1.4")\n}\n'
    return t


def plist(t: str) -> str:
    t = t.replace('<string>Parkahead</string>', '<string>ParkAhead</string>')
    if 'NSAppTransportSecurity' not in t and cleartext:
        t = t.replace('<dict>', '<dict>\n\t<key>NSAppTransportSecurity</key>\n\t<dict>\n\t\t<key>NSAllowsArbitraryLoads</key>\n\t\t<true/>\n\t</dict>', 1)
    if not cleartext:
        t = re.sub(r'\n\t<key>NSAppTransportSecurity</key>\n\t<dict>\n\t\t<key>NSAllowsArbitraryLoads</key>\n\t\t<true/>\n\t</dict>', '', t)
    return t


patch(ROOT / 'android/app/src/main/AndroidManifest.xml', manifest)
gradle_file = ROOT / 'android/app/build.gradle.kts'
if not gradle_file.exists():
    sys.exit('Expected android/app/build.gradle.kts (Kotlin build script). Update configure_platforms.py for this Flutter version.')
patch(gradle_file, gradle)
patch(ROOT / 'ios/Runner/Info.plist', plist)
patch(ROOT / 'web/index.html', lambda t: t.replace('<title>parkahead</title>', '<title>ParkAhead</title>'))


def web_manifest(t: str) -> str:
    import json
    m = json.loads(t)
    m.update(name='ParkAhead', short_name='ParkAhead', background_color='#0F766E', theme_color='#0F766E',
             description='Book a parking space before you arrive.')
    return json.dumps(m, indent=4) + '\n'


def web_index(t: str) -> str:
    # iPhone "Add to Home Screen": app name and full-screen look.
    t = t.replace('content="parkahead"', 'content="ParkAhead"')
    if 'apple-mobile-web-app-capable' not in t:
        t = t.replace('</head>', '  <meta name="apple-mobile-web-app-capable" content="yes">\n</head>', 1)
    return t


patch(ROOT / 'web/manifest.json', web_manifest)
patch(ROOT / 'web/index.html', web_index)
print(f'Platforms configured (plain HTTP {"allowed" if cleartext else "blocked"}).')
