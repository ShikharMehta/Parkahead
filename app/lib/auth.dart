import 'package:supabase_flutter/supabase_flutter.dart';

/// Who the driver is, and the headers that prove it to the API.
abstract class AuthService {
  bool get signedIn;
  String? get label;
  Future<Map<String, String>> headers();
  Future<void> signOut();
}

/// Demo server: one built-in driver, no sign-in.
class DemoAuth implements AuthService {
  static const demoUserId = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa';

  @override
  bool get signedIn => true;

  @override
  String? get label => 'Demo driver';

  @override
  Future<Map<String, String>> headers() async => {'x-demo-user': demoUserId};

  @override
  Future<void> signOut() async {}
}

/// Supabase: sign in with a one-time code sent by email.
class SupabaseAuth implements AuthService {
  SupabaseAuth(this.anonKey);

  final String anonKey;
  GoTrueClient get _auth => Supabase.instance.client.auth;

  @override
  bool get signedIn => _auth.currentSession != null;

  @override
  String? get label => _auth.currentUser?.email;

  Stream<AuthState> get changes => _auth.onAuthStateChange;

  @override
  Future<Map<String, String>> headers() async {
    final token = _auth.currentSession?.accessToken ?? anonKey;
    return {'Authorization': 'Bearer $token', 'apikey': anonKey};
  }

  Future<void> sendCode(String email) => _auth.signInWithOtp(email: email, shouldCreateUser: true);

  Future<void> verifyCode(String email, String code) =>
      _auth.verifyOTP(type: OtpType.email, email: email, token: code);

  @override
  Future<void> signOut() => _auth.signOut();
}
