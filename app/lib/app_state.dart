import 'dart:async';

import 'package:flutter/widgets.dart';
import 'package:http/http.dart' as http;
import 'package:shared_preferences/shared_preferences.dart';

import 'api/api.dart';
import 'auth.dart';
import 'config.dart';
import 'reminders.dart';

/// App-wide state: configuration, signed-in driver, saved vehicle and server.
class AppState extends ChangeNotifier {
  AppState({required this.config, required this.prefs, required this.auth, http.Client? client}) {
    api = ParkAheadApi(
      baseUrl: config.isDemo ? demoServer : config.supabaseUrl,
      headers: auth.headers,
      client: client,
    );
    final a = auth;
    if (a is SupabaseAuth) _authSub = a.changes.listen((_) => notifyListeners());
  }

  final AppConfig config;
  final SharedPreferences prefs;
  final AuthService auth;
  late final ParkAheadApi api;
  StreamSubscription<Object?>? _authSub;

  String get plate => prefs.getString('plate') ?? '';

  Future<void> setPlate(String value) async {
    await prefs.setString('plate', value.trim().toUpperCase());
    notifyListeners();
  }

  String get demoServer => prefs.getString('demo_server') ?? AppConfig.defaultDemoServer();

  Future<void> setDemoServer(String value) async {
    final v = value.trim();
    await prefs.setString('demo_server', v);
    api.baseUrl = v;
    notifyListeners();
  }

  /// Call after the bookings change so screens can refresh.
  void bookingsChanged() => notifyListeners();

  /// Deletes the account on the server, then forgets everything on this phone.
  Future<void> deleteAccount() async {
    await api.deleteAccount();
    await Reminders.instance.clear();
    await prefs.remove('plate');
    await signOut();
  }

  Future<void> signOut() async {
    await auth.signOut();
    notifyListeners();
  }

  @override
  void dispose() {
    _authSub?.cancel();
    super.dispose();
  }
}

class AppScope extends InheritedNotifier<AppState> {
  const AppScope({super.key, required AppState state, required super.child}) : super(notifier: state);

  static AppState of(BuildContext context) =>
      context.dependOnInheritedWidgetOfExactType<AppScope>()!.notifier!;

  /// Read without rebuilding when the state changes (for callbacks).
  static AppState read(BuildContext context) =>
      context.getInheritedWidgetOfExactType<AppScope>()!.notifier!;
}
