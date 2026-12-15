import 'package:intl/intl.dart';

final _money = NumberFormat.currency(locale: 'en_IN', symbol: '₹', decimalDigits: 0);
final _moneyPaise = NumberFormat.currency(locale: 'en_IN', symbol: '₹', decimalDigits: 2);
final _time = DateFormat('h:mm a');
final _day = DateFormat('d MMM, h:mm a');

String rupees(double v) => v == v.roundToDouble() ? _money.format(v) : _moneyPaise.format(v);

String clock(DateTime t) => _time.format(t);

String when(DateTime t) {
  final now = DateTime.now();
  final sameDay = t.year == now.year && t.month == now.month && t.day == now.day;
  return sameDay ? 'Today, ${_time.format(t)}' : _day.format(t);
}

String duration(int minutes) {
  if (minutes < 60) return '$minutes min';
  final h = minutes ~/ 60;
  final m = minutes % 60;
  final hrs = h == 1 ? '1 hr' : '$h hrs';
  return m == 0 ? hrs : '$hrs $m min';
}

String statusLabel(String status) => switch (status) {
      'pending_payment' => 'Awaiting payment',
      'reserved' => 'Booked',
      'active' => 'Parked',
      'completed' => 'Completed',
      'no_show' => 'Not used',
      'cancelled' => 'Cancelled',
      'payment_expired' => 'Payment timed out',
      _ => status,
    };
