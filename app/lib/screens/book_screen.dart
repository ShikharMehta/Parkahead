import 'package:flutter/material.dart';
import 'package:flutter/services.dart';

import '../api/api.dart';
import '../api/models.dart';
import '../app_state.dart';
import '../format.dart';
import '../payments.dart';
import '../reminders.dart';
import '../widgets/common.dart';
import 'ticket_screen.dart';

const _durations = [60, 120, 240, 480, 720, 1440];
const _starts = [0, 15, 30];

class BookScreen extends StatefulWidget {
  const BookScreen({super.key, required this.site});

  final Site site;

  @override
  State<BookScreen> createState() => _BookScreenState();
}

class _BookScreenState extends State<BookScreen> {
  late final TextEditingController _plate;
  int _minutes = 240;
  int _startIn = 0;
  Quote? _quote;
  String? _quoteError;
  String? _error;
  bool _busy = false;
  int _quoteSeq = 0;

  @override
  void initState() {
    super.initState();
    _plate = TextEditingController(text: AppScope.read(context).plate);
    _refreshQuote();
  }

  @override
  void dispose() {
    _plate.dispose();
    super.dispose();
  }

  List<int> get _startOptions => _starts.where((m) => m <= widget.site.maxAdvanceMinutes).toList();

  Future<void> _refreshQuote() async {
    final seq = ++_quoteSeq;
    if (_quoteError != null) setState(() => _quoteError = null);
    try {
      final q = await AppScope.read(context).api.quote(widget.site.id, _minutes, _startIn);
      if (mounted && seq == _quoteSeq) setState(() => _quote = q);
    } catch (e) {
      if (mounted && seq == _quoteSeq) setState(() => _quoteError = e.toString());
    }
  }

  Future<void> _bookAndPay() async {
    final state = AppScope.read(context);
    final plate = _plate.text.replaceAll(RegExp(r'[^A-Za-z0-9]'), '').toUpperCase();
    if (plate.length < 6) {
      setState(() => _error = 'Enter your vehicle number, like UP16AB1234.');
      return;
    }
    setState(() {
      _busy = true;
      _error = null;
    });
    try {
      await state.setPlate(plate);
      await Reminders.instance.requestPermission();
      final booking = await state.api.createBooking(
          siteId: widget.site.id, plate: plate, minutes: _minutes, startIn: _startIn);
      // Razorpay checkout opens in a browser tab; the ticket screen waits and updates when it is paid.
      // On the demo server without Razorpay keys, payment is simulated and done at once.
      final paidNow = await pay(state.api, booking.id);
      state.bookingsChanged();
      if (!mounted) return;
      await Navigator.of(context).pushReplacement(MaterialPageRoute<void>(
          builder: (_) => TicketScreen(bookingId: booking.id, justBooked: true, awaitingPayment: !paidNow)));
    } on ApiException catch (e) {
      if (mounted) setState(() => _error = e.message);
    } finally {
      if (mounted) setState(() => _busy = false);
    }
  }

  @override
  Widget build(BuildContext context) {
    final site = widget.site;
    final q = _quote;
    return Scaffold(
      appBar: AppBar(title: Text(site.name)),
      body: ListView(
        padding: const EdgeInsets.all(16),
        children: [
          const _Label('Vehicle number'),
          TextField(
            key: const Key('plate'),
            controller: _plate,
            textCapitalization: TextCapitalization.characters,
            inputFormatters: [
              FilteringTextInputFormatter.allow(RegExp(r'[A-Za-z0-9 ]')),
              LengthLimitingTextInputFormatter(14),
            ],
            decoration: const InputDecoration(hintText: 'UP16AB1234', prefixIcon: Icon(Icons.directions_car)),
          ),
          const SizedBox(height: 20),
          const _Label('Arriving'),
          Wrap(spacing: 8, children: [
            for (final m in _startOptions)
              ChoiceChip(
                label: Text(m == 0 ? 'Now' : 'In $m min'),
                selected: _startIn == m,
                onSelected: (_) {
                  setState(() => _startIn = m);
                  _refreshQuote();
                },
              ),
          ]),
          const SizedBox(height: 20),
          const _Label('Park for'),
          Wrap(spacing: 8, runSpacing: 8, children: [
            for (final m in _durations)
              ChoiceChip(
                label: Text(duration(m)),
                selected: _minutes == m,
                onSelected: (_) {
                  setState(() => _minutes = m);
                  _refreshQuote();
                },
              ),
          ]),
          const SizedBox(height: 20),
          Card(
            child: Padding(
              padding: const EdgeInsets.all(16),
              child: q == null
                  ? Text(_quoteError ?? 'Getting the price…', style: const TextStyle(color: Colors.black54))
                  : Column(crossAxisAlignment: CrossAxisAlignment.start, children: [
                      LineItem('Parking, ${duration(_minutes)}', rupees(q.parkingFee)),
                      LineItem('Booking fee', rupees(q.bookingFee)),
                      const Divider(height: 20),
                      LineItem('You pay', rupees(q.totalPayable), bold: true),
                      const SizedBox(height: 8),
                      Text(q.tariffName, style: const TextStyle(color: Colors.black54, fontSize: 12)),
                    ]),
            ),
          ),
          const SizedBox(height: 12),
          Row(children: [
            const Icon(Icons.info_outline, size: 18, color: Colors.black54),
            const SizedBox(width: 8),
            Expanded(
              child: Text(
                'Your space is held for ${site.holdMinutes} min from your arrival time. '
                'If you do not arrive, the fee is not refunded.',
                style: const TextStyle(color: Colors.black54, fontSize: 13),
              ),
            ),
          ]),
          ErrorText(_error),
          const SizedBox(height: 20),
          FilledButton(
            key: const Key('pay'),
            onPressed: _busy || q == null ? null : _bookAndPay,
            child: _busy
                ? const SizedBox(width: 22, height: 22, child: CircularProgressIndicator(strokeWidth: 2.5, color: Colors.white))
                : Text(q == null ? 'Pay' : 'Pay ${rupees(q.totalPayable)}'),
          ),
          const Padding(
            padding: EdgeInsets.only(top: 8),
            child: Text('Secure payment by Razorpay: UPI, cards, net banking and wallets.',
                textAlign: TextAlign.center, style: TextStyle(color: Colors.black45, fontSize: 12)),
          ),
        ],
      ),
    );
  }
}

class _Label extends StatelessWidget {
  const _Label(this.text);

  final String text;

  @override
  Widget build(BuildContext context) => Padding(
        padding: const EdgeInsets.only(bottom: 8),
        child: Text(text, style: const TextStyle(fontWeight: FontWeight.w600)),
      );
}
