import 'package:flutter/material.dart';

import '../api/models.dart';
import '../app_state.dart';
import '../format.dart';
import '../reminders.dart';
import '../theme.dart';
import '../widgets/common.dart';
import 'book_screen.dart';
import 'bookings_screen.dart';
import 'settings_screen.dart';
import 'ticket_screen.dart';

class HomeScreen extends StatefulWidget {
  const HomeScreen({super.key});

  @override
  State<HomeScreen> createState() => _HomeScreenState();
}

class _HomeScreenState extends State<HomeScreen> {
  List<Site>? _sites;
  List<Booking> _live = [];
  String? _error;
  AppState? _state;

  @override
  void didChangeDependencies() {
    super.didChangeDependencies();
    final s = AppScope.of(context);
    if (!identical(s, _state)) {
      _state = s;
      _load();
    }
  }

  Future<void> _load() async {
    final api = AppScope.read(context).api;
    try {
      final sites = await api.sites();
      final bookings = await api.bookings();
      Reminders.instance.sync(bookings);
      if (!mounted) return;
      setState(() {
        _sites = sites;
        _live = bookings.where((b) => b.isLive).toList();
        _error = null;
      });
    } catch (e) {
      if (mounted) setState(() => _error = e.toString());
    }
  }

  Future<void> _open(Widget screen) async {
    await Navigator.of(context).push(MaterialPageRoute<void>(builder: (_) => screen));
    _load();
  }

  @override
  Widget build(BuildContext context) {
    return Scaffold(
      appBar: AppBar(
        title: const Text('ParkAhead', style: TextStyle(fontWeight: FontWeight.w700)),
        actions: [
          IconButton(
            tooltip: 'My bookings',
            icon: const Icon(Icons.receipt_long_outlined),
            onPressed: () => _open(const BookingsScreen()),
          ),
          IconButton(
            tooltip: 'Settings',
            icon: const Icon(Icons.settings_outlined),
            onPressed: () => _open(const SettingsScreen()),
          ),
        ],
      ),
      body: RefreshIndicator(
        onRefresh: _load,
        child: ListView(
          padding: const EdgeInsets.all(16),
          children: [
            for (final b in _live) ...[
              _LiveTicketCard(booking: b, onTap: () => _open(TicketScreen(bookingId: b.id))),
              const SizedBox(height: 16),
            ],
            Text('Book a space and drive straight in',
                style: Theme.of(context).textTheme.titleLarge?.copyWith(fontWeight: FontWeight.w700)),
            const SizedBox(height: 4),
            const Text('Pay ahead, and the gate opens for your number plate.', style: TextStyle(color: Colors.black54)),
            const SizedBox(height: 16),
            if (_error != null) ErrorText(_error),
            if (_sites == null && _error == null)
              const Padding(padding: EdgeInsets.all(32), child: Center(child: CircularProgressIndicator())),
            for (final s in _sites ?? <Site>[]) ...[
              _SiteCard(site: s, onBook: () => _open(BookScreen(site: s))),
              const SizedBox(height: 12),
            ],
          ],
        ),
      ),
    );
  }
}

class _SiteCard extends StatelessWidget {
  const _SiteCard({required this.site, required this.onBook});

  final Site site;
  final VoidCallback onBook;

  @override
  Widget build(BuildContext context) {
    final full = site.appFree == 0;
    return Card(
      child: Padding(
        padding: const EdgeInsets.all(16),
        child: Column(
          crossAxisAlignment: CrossAxisAlignment.start,
          children: [
            Row(children: [
              const CircleAvatar(backgroundColor: Color(0xFFCCFBF1), child: Icon(Icons.local_parking, color: teal)),
              const SizedBox(width: 12),
              Expanded(
                child: Column(crossAxisAlignment: CrossAxisAlignment.start, children: [
                  Text(site.name, style: const TextStyle(fontSize: 17, fontWeight: FontWeight.w700)),
                  Text(site.address, style: const TextStyle(color: Colors.black54)),
                ]),
              ),
            ]),
            const SizedBox(height: 14),
            Row(children: [
              Icon(full ? Icons.block : Icons.check_circle, size: 18, color: full ? Colors.red : teal),
              const SizedBox(width: 6),
              Expanded(
                child: Text(full ? 'App spaces full' : '${site.appFree} spaces free to book',
                    style: TextStyle(fontWeight: FontWeight.w600, color: full ? Colors.red : teal)),
              ),
              const SizedBox(width: 8),
              Text('Held ${site.holdMinutes} min', style: const TextStyle(color: Colors.black54, fontSize: 12)),
            ]),
            const SizedBox(height: 12),
            FilledButton(onPressed: full ? null : onBook, child: const Text('Book a space')),
          ],
        ),
      ),
    );
  }
}

class _LiveTicketCard extends StatelessWidget {
  const _LiveTicketCard({required this.booking, required this.onTap});

  final Booking booking;
  final VoidCallback onTap;

  @override
  Widget build(BuildContext context) {
    final b = booking;
    final line = switch (b.status) {
      'active' => 'Parked in ${b.zoneCode} · ends ${clock(b.plannedEndAt)}',
      'pending_payment' => 'Finish payment to hold your space',
      _ => 'Zone ${b.zoneCode} · arrive by ${clock(b.holdUntil)}',
    };
    return Card(
      color: const Color(0xFFF0FDFA),
      child: InkWell(
        borderRadius: BorderRadius.circular(14),
        onTap: onTap,
        child: Padding(
          padding: const EdgeInsets.all(16),
          child: Row(children: [
            const Icon(Icons.qr_code_2, size: 40, color: teal),
            const SizedBox(width: 12),
            Expanded(
              child: Column(crossAxisAlignment: CrossAxisAlignment.start, children: [
                Row(children: [
                  Flexible(child: Text(b.siteName, style: const TextStyle(fontWeight: FontWeight.w700))),
                  const SizedBox(width: 8),
                  StatusChip(b.status),
                ]),
                const SizedBox(height: 4),
                Text('${b.plate} · $line', style: const TextStyle(color: Colors.black54)),
              ]),
            ),
            const Icon(Icons.chevron_right),
          ]),
        ),
      ),
    );
  }
}
