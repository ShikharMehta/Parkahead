import 'package:flutter/material.dart';

import '../app_state.dart';

class SettingsScreen extends StatefulWidget {
  const SettingsScreen({super.key});

  @override
  State<SettingsScreen> createState() => _SettingsScreenState();
}

class _SettingsScreenState extends State<SettingsScreen> {
  late final TextEditingController _plate;
  late final TextEditingController _server;

  @override
  void initState() {
    super.initState();
    final s = AppScope.read(context);
    _plate = TextEditingController(text: s.plate);
    _server = TextEditingController(text: s.demoServer);
  }

  @override
  void dispose() {
    _plate.dispose();
    _server.dispose();
    super.dispose();
  }

  Future<void> _save() async {
    final s = AppScope.read(context);
    await s.setPlate(_plate.text);
    if (s.config.isDemo) await s.setDemoServer(_server.text);
    if (mounted) Navigator.of(context).pop();
  }

  @override
  Widget build(BuildContext context) {
    final s = AppScope.of(context);
    return Scaffold(
      appBar: AppBar(title: const Text('Settings')),
      body: ListView(padding: const EdgeInsets.all(16), children: [
        TextField(
          controller: _plate,
          textCapitalization: TextCapitalization.characters,
          decoration: const InputDecoration(labelText: 'Default vehicle number'),
        ),
        const SizedBox(height: 16),
        if (s.config.isDemo) ...[
          TextField(
            key: const Key('server'),
            controller: _server,
            keyboardType: TextInputType.url,
            decoration: const InputDecoration(
              labelText: 'Demo server address',
              helperText: "On a phone, use your laptop's Wi-Fi address, e.g. http://192.168.1.20:8787",
              helperMaxLines: 2,
            ),
          ),
          const SizedBox(height: 16),
        ],
        FilledButton(onPressed: _save, child: const Text('Save')),
        const SizedBox(height: 24),
        ListTile(
          contentPadding: EdgeInsets.zero,
          leading: const Icon(Icons.person_outline),
          title: Text(s.auth.label ?? 'Signed in'),
          subtitle: Text(s.config.isDemo ? 'Demo mode' : 'Live'),
          trailing: s.config.isDemo
              ? null
              : TextButton(
                  onPressed: () async {
                    await s.signOut();
                    if (context.mounted) Navigator.of(context).popUntil((r) => r.isFirst);
                  },
                  child: const Text('Sign out'),
                ),
        ),
      ]),
    );
  }
}
