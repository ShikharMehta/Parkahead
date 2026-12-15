import 'package:flutter/material.dart';

import '../api/models.dart';
import '../app_state.dart';
import '../format.dart';
import '../widgets/common.dart';
import 'ticket_screen.dart';

class BookingsScreen extends StatefulWidget {
  const BookingsScreen({super.key});

  @override
  State<BookingsScreen> createState() => _BookingsScreenState();
}

class _BookingsScreenState extends State<BookingsScreen> {
  List<Booking>? _items;
  String? _error;

  @override
  void initState() {
    super.initState();
    _load();
  }

  Future<void> _load() async {
    try {
      final items = await AppScope.read(context).api.bookings();
      if (mounted) setState(() => _items = items);
    } catch (e) {
      if (mounted) setState(() => _error = e.toString());
    }
  }

  @override
  Widget build(BuildContext context) {
    final items = _items;
    return Scaffold(
      appBar: AppBar(title: const Text('My bookings')),
      body: items == null
          ? Center(child: _error != null ? ErrorText(_error) : const CircularProgressIndicator())
          : RefreshIndicator(
              onRefresh: _load,
              child: items.isEmpty
                  ? ListView(children: const [
                      Padding(padding: EdgeInsets.all(32), child: Center(child: Text('No bookings yet.'))),
                    ])
                  : ListView.separated(
                      padding: const EdgeInsets.all(16),
                      itemCount: items.length,
                      separatorBuilder: (_, __) => const SizedBox(height: 10),
                      itemBuilder: (context, i) {
                        final b = items[i];
                        return Card(
                          child: ListTile(
                            contentPadding: const EdgeInsets.symmetric(horizontal: 16, vertical: 6),
                            title: Text(b.siteName, style: const TextStyle(fontWeight: FontWeight.w600)),
                            subtitle: Text('${b.plate} · ${when(b.startAt)} · zone ${b.zoneCode}'),
                            trailing: Column(
                              mainAxisAlignment: MainAxisAlignment.center,
                              crossAxisAlignment: CrossAxisAlignment.end,
                              children: [
                                StatusChip(b.status),
                                const SizedBox(height: 4),
                                Text(rupees(b.totalPayable + b.overstayFee)),
                              ],
                            ),
                            onTap: () async {
                              await Navigator.of(context).push(
                                  MaterialPageRoute<void>(builder: (_) => TicketScreen(bookingId: b.id)));
                              _load();
                            },
                          ),
                        );
                      },
                    ),
            ),
    );
  }
}
