import 'package:flutter/foundation.dart';

/// How the app connects. Set at build time with --dart-define:
///   PARKAHEAD_MODE=demo      (default) talks to the local demo server, no sign-in
///   PARKAHEAD_MODE=supabase  talks to Supabase; needs SUPABASE_URL and SUPABASE_ANON_KEY
class AppConfig {
  const AppConfig({
    required this.mode,
    this.supabaseUrl = '',
    this.supabaseAnonKey = '',
    this.legalBaseUrl = '',
  });

  factory AppConfig.fromEnvironment() => const AppConfig(
        mode: String.fromEnvironment('PARKAHEAD_MODE', defaultValue: 'demo'),
        supabaseUrl: String.fromEnvironment('SUPABASE_URL'),
        supabaseAnonKey: String.fromEnvironment('SUPABASE_ANON_KEY'),
        legalBaseUrl: String.fromEnvironment('PARKAHEAD_WEB_URL'),
      );

  final String mode;
  final String supabaseUrl;
  final String supabaseAnonKey;

  /// The ParkAhead website (operator dashboard), which hosts /privacy and /terms.
  final String legalBaseUrl;

  bool get isDemo => mode != 'supabase';

  /// Where the demo server usually is: the same site on web, the host
  /// machine from the Android emulator, localhost on the iOS simulator.
  static String defaultDemoServer() {
    if (kIsWeb) return Uri.base.origin;
    if (defaultTargetPlatform == TargetPlatform.android) return 'http://10.0.2.2:8787';
    return 'http://localhost:8787';
  }
}
