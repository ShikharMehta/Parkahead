import 'package:flutter/material.dart';

import '../app_state.dart';
import '../auth.dart';
import '../theme.dart';
import '../widgets/common.dart';

/// Email one-time-code sign-in (Supabase mode only).
class SignInScreen extends StatefulWidget {
  const SignInScreen({super.key});

  @override
  State<SignInScreen> createState() => _SignInScreenState();
}

class _SignInScreenState extends State<SignInScreen> {
  final _email = TextEditingController();
  final _code = TextEditingController();
  bool _codeSent = false;
  bool _busy = false;
  String? _error;

  @override
  void dispose() {
    _email.dispose();
    _code.dispose();
    super.dispose();
  }

  Future<void> _submit() async {
    final auth = AppScope.read(context).auth as SupabaseAuth;
    setState(() {
      _busy = true;
      _error = null;
    });
    try {
      if (!_codeSent) {
        await auth.sendCode(_email.text.trim());
        setState(() => _codeSent = true);
      } else {
        await auth.verifyCode(_email.text.trim(), _code.text.trim());
      }
    } catch (e) {
      setState(() => _error = _codeSent ? 'That code did not work. Check it and try again.' : 'Could not send the code. Check the email address.');
    } finally {
      if (mounted) setState(() => _busy = false);
    }
  }

  @override
  Widget build(BuildContext context) {
    return Scaffold(
      body: SafeArea(
        child: ListView(padding: const EdgeInsets.all(24), children: [
          const SizedBox(height: 48),
          const Icon(Icons.local_parking, size: 56, color: teal),
          const SizedBox(height: 12),
          const Text('ParkAhead', textAlign: TextAlign.center, style: TextStyle(fontSize: 28, fontWeight: FontWeight.w800)),
          const SizedBox(height: 4),
          const Text('Book a space. Drive straight in.', textAlign: TextAlign.center, style: TextStyle(color: Colors.black54)),
          const SizedBox(height: 40),
          TextField(
            controller: _email,
            enabled: !_codeSent,
            keyboardType: TextInputType.emailAddress,
            decoration: const InputDecoration(labelText: 'Email'),
          ),
          if (_codeSent) ...[
            const SizedBox(height: 12),
            TextField(
              controller: _code,
              keyboardType: TextInputType.number,
              decoration: const InputDecoration(labelText: 'Code from your email'),
            ),
          ],
          ErrorText(_error),
          const SizedBox(height: 20),
          FilledButton(onPressed: _busy ? null : _submit, child: Text(_codeSent ? 'Sign in' : 'Send code')),
        ]),
      ),
    );
  }
}
