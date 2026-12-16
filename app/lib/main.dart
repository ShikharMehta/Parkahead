import 'package:flutter/material.dart';
import 'package:shared_preferences/shared_preferences.dart';
import 'package:supabase_flutter/supabase_flutter.dart';

import 'app_state.dart';
import 'auth.dart';
import 'config.dart';
import 'reminders.dart';
import 'screens/home_screen.dart';
import 'screens/sign_in_screen.dart';
import 'theme.dart';

Future<void> main() async {
  WidgetsFlutterBinding.ensureInitialized();
  final config = AppConfig.fromEnvironment();
  final prefs = await SharedPreferences.getInstance();
  await Reminders.instance.init();

  AuthService auth;
  if (config.isDemo) {
    auth = DemoAuth();
  } else {
    await Supabase.initialize(url: config.supabaseUrl, anonKey: config.supabaseAnonKey);
    auth = SupabaseAuth(config.supabaseAnonKey);
  }

  runApp(ParkAheadApp(state: AppState(config: config, prefs: prefs, auth: auth)));
}

class ParkAheadApp extends StatelessWidget {
  const ParkAheadApp({super.key, required this.state});

  final AppState state;

  @override
  Widget build(BuildContext context) {
    return AppScope(
      state: state,
      child: MaterialApp(
        title: 'ParkAhead',
        debugShowCheckedModeBanner: false,
        theme: buildTheme(),
        home: const _Gate(),
      ),
    );
  }
}

class _Gate extends StatelessWidget {
  const _Gate();

  @override
  Widget build(BuildContext context) =>
      AppScope.of(context).auth.signedIn ? const HomeScreen() : const SignInScreen();
}
