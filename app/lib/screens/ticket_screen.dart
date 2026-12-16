import 'dart:async';

import 'package:flutter/material.dart';
import 'package:qr_flutter/qr_flutter.dart';
import 'package:url_launcher/url_launcher.dart';

import '../api/models.dart';
import '../app_state.dart';
import '../format.dart';
import '../payments.dart';
import '../reminders.dart';
import '../theme.dart';
import '../widgets/common.dart';

class TicketScreen extends StatefulWidget {
  const TicketScreen({super.key, required this.bookingId, this.justBooked = false, this.awaitingPayment = false});

  final String bookingId;
  final bool justBooked;

  /// The Razorpay page was opened; show that we are waiting for it.
  final bool awaitingPayment;

  @override
  State<TicketScreen> createState() => _TicketScreenState();
}

class _TicketScreenState extends State<TicketScreen> {
  Booking? _b;
  String? _qr;
  String? _error;
  Timer? _poll;
  bool _busy = false;

  @override
  void initState() {
    super.initState();
    _load();
    // Status changes at the gate (entry, exit, no-show), so keep the ticket fresh.
    _poll = Timer.periodic(const Duration(seconds: 5), (_) => _load());
  }

  @override
  void dispose() {
    _poll?.cancel();
    super.dispose();
  }

  Future<void> _load() async {
    final api = AppScope.read(context).api;
    try {
      final b = await api.booking(widget.bookingId);
      String? qr = _qr;
      if (b.hasQr && qr == null) qr = await api.qr(b.id);
      if (!mounted) return;
      if (_b?.status != b.status) {
        api.bookings().then(Reminders.instance.sync).catchError((_) {});
      }
      setState(() {
        _b = b;
        _qr = b.hasQr ? qr : null;
        _error = null;
      });
      if (!b.isLive) _poll?.cancel();
    } catch (e) {
      if (mounted) setState(() => _error = e.toString());
    }
  }

  Future<void> _act(Future<void> Function() fn) async {
    setState(() => _busy = true);
    try {
      await fn();
      await _load();
      if (mounted) AppScope.read(context).bookingsChanged();
    } catch (e) {
      if (mounted) showError(context, e);
    } finally {
      if (mounted) setState(() => _busy = false);
    }
  }

  Future<void> _directions(Booking b) async {
    final uri = Uri.parse('https://www.google.com/maps/dir/?api=1&destination=${b.latitude},${b.longitude}');
    await launchUrl(uri, mode: LaunchMode.externalApplication);
  }

  @override
  Widget build(BuildContext context) {
    final b = _b;
    return Scaffold(
      appBar: AppBar(title: const Text('Your parking')),
      body: b == null
          ? Center(child: _error != null ? ErrorText(_error) : const CircularProgressIndicator())
          : ListView(padding: const EdgeInsets.all(16), children: [
              if (widget.justBooked && b.status == 'reserved')
                Container(
                  margin: const EdgeInsets.only(bottom: 12),
                  padding: const EdgeInsets.all(12),
                  decoration: BoxDecoration(color: const Color(0xFFCCFBF1), borderRadius: BorderRadius.circular(12)),
                  child: const Row(children: [
                    Icon(Icons.check_circle, color: teal),
                    SizedBox(width: 8),
                    Expanded(child: Text('Booked and paid. Your space is held.', style: TextStyle(fontWeight: FontWeight.w600))),
                  ]),
                ),
              _TicketCard(booking: b, qr: _qr),
              const SizedBox(height: 12),
              _Guidance(booking: b),
              const SizedBox(height: 12),
              _Receipt(booking: b),
              const SizedBox(height: 16),
              if (b.isLive && b.latitude != 0)
                OutlinedButton.icon(
                  onPressed: () => _directions(b),
                  icon: const Icon(Icons.directions),
                  label: const Text('Directions to the mall'),
                  style: OutlinedButton.styleFrom(minimumSize: const Size.fromHeight(48)),
                ),
              if (b.overstayDue > 0) ...[
                const SizedBox(height: 12),
                FilledButton(
                  key: const Key('pay-overstay'),
                  onPressed: _busy ? null : () => _act(() => pay(AppScope.read(context).api, b.id, overstay: true)),
                  child: Text('Pay overstay ${rupees(b.overstayDue)}'),
                ),
              ],
              if (b.status == 'pending_payment') ...[
                const SizedBox(height: 12),
                if (widget.awaitingPayment)
                  const Padding(
                    padding: EdgeInsets.only(bottom: 8),
                    child: Text('Waiting for your payment. This page updates by itself once it goes through.',
                        textAlign: TextAlign.center, style: TextStyle(color: Colors.black54)),
                  ),
                FilledButton(
                  onPressed: _busy ? null : () => _act(() => pay(AppScope.read(context).api, b.id)),
                  child: Text(widget.awaitingPayment ? 'Open payment page again' : 'Pay ${rupees(b.totalPayable)}'),
                ),
                TextButton(
                  onPressed: _busy ? null : () => _act(() => AppScope.read(context).api.cancel(b.id)),
                  child: const Text('Cancel booking'),
                ),
              ],
            ]),
    );
  }
}

class _TicketCard extends StatelessWidget {
  const _TicketCard({required this.booking, required this.qr});

  final Booking booking;
  final String? qr;

  @override
  Widget build(BuildContext context) {
    final b = booking;
    return Card(
      child: Padding(
        padding: const EdgeInsets.all(20),
        child: Column(children: [
          Row(children: [
            Expanded(
              child: Column(crossAxisAlignment: CrossAxisAlignment.start, children: [
                Text(b.siteName, style: const TextStyle(fontSize: 17, fontWeight: FontWeight.w700)),
                Text(b.plate, style: const TextStyle(color: Colors.black54, letterSpacing: 1)),
              ]),
            ),
            StatusChip(b.status),
          ]),
          const SizedBox(height: 16),
          Row(children: [
            _Fact('Zone', b.zoneCode, big: true),
            _Fact('Level', b.levelName, big: true),
            _Fact('Park for', duration(b.durationMinutes)),
          ]),
          if (qr != null) ...[
            const SizedBox(height: 16),
            QrImageView(
              key: const Key('ticket-qr'),
              data: qr!,
              size: 220,
              backgroundColor: Colors.white,
              eyeStyle: const QrEyeStyle(eyeShape: QrEyeShape.square, color: Colors.black),
            ),
            const Text('Show at the scanner only if the gate does not open for your plate.',
                textAlign: TextAlign.center, style: TextStyle(color: Colors.black54, fontSize: 12)),
          ],
        ]),
      ),
    );
  }
}

class _Fact extends StatelessWidget {
  const _Fact(this.label, this.value, {this.big = false});

  final String label;
  final String value;
  final bool big;

  @override
  Widget build(BuildContext context) => Expanded(
        child: Column(crossAxisAlignment: CrossAxisAlignment.start, children: [
          Text(label, style: const TextStyle(color: Colors.black54, fontSize: 12)),
          Text(value, style: TextStyle(fontSize: big ? 22 : 16, fontWeight: FontWeight.w700, color: big ? teal : Colors.black87)),
        ]),
      );
}

class _Guidance extends StatelessWidget {
  const _Guidance({required this.booking});

  final Booking booking;

  @override
  Widget build(BuildContext context) {
    final b = booking;
    final (icon, text) = switch (b.status) {
      'reserved' => (
          Icons.login,
          'Arrive from ${clock(b.startAt)}. Your space is held until ${clock(b.holdUntil)}. '
              'Drive to the gate: the camera reads your number plate and the barrier opens. '
              'Then park in zone ${b.zoneCode}.'
        ),
      'active' => (
          Icons.local_parking,
          'You are parked in zone ${b.zoneCode}. Your time ends at ${clock(b.plannedEndAt)}; '
              'staying longer is charged at the mall\'s rates.'
        ),
      'completed' => (Icons.flag_outlined, 'You left at ${b.exitedAt == null ? '' : clock(b.exitedAt!)}. Thanks for parking with ParkAhead.'),
      'no_show' => (Icons.timer_off_outlined, 'Not used within the hold time, so the space was released. The fee is not refunded.'),
      'pending_payment' => (Icons.payment, 'Pay to confirm. Your space is not held until payment goes through.'),
      'payment_expired' => (Icons.timer_off_outlined, 'Payment was not completed in time, so this booking was released. If money was taken, it is refunded automatically.'),
      _ => (Icons.info_outline, statusLabel(b.status)),
    };
    return Card(
      child: Padding(
        padding: const EdgeInsets.all(16),
        child: Row(crossAxisAlignment: CrossAxisAlignment.start, children: [
          Icon(icon, color: teal),
          const SizedBox(width: 12),
          Expanded(child: Text(text, style: const TextStyle(height: 1.4))),
        ]),
      ),
    );
  }
}

class _Receipt extends StatelessWidget {
  const _Receipt({required this.booking});

  final Booking booking;

  @override
  Widget build(BuildContext context) {
    final b = booking;
    return Card(
      child: Padding(
        padding: const EdgeInsets.all(16),
        child: Column(crossAxisAlignment: CrossAxisAlignment.start, children: [
          LineItem('Booked for', '${when(b.startAt)} · ${duration(b.durationMinutes)}', muted: true),
          if (b.enteredAt != null) LineItem('Entered', when(b.enteredAt!), muted: true),
          const Divider(height: 20),
          LineItem('Parking', rupees(b.parkingFee)),
          LineItem('Booking fee', rupees(b.bookingFee)),
          LineItem('Paid', rupees(b.totalPayable), bold: true),
          if (b.overstayFee > 0) ...[
            const Divider(height: 20),
            LineItem('Overstay, ${duration(b.overstayMinutes)}', rupees(b.overstayFee), bold: true),
            if (b.overstayDue > 0) LineItem('Still to pay', rupees(b.overstayDue), muted: true),
          ],
        ]),
      ),
    );
  }
}
