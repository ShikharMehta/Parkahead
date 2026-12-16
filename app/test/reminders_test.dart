import 'package:flutter_test/flutter_test.dart';
import 'package:parkahead/api/models.dart';
import 'package:parkahead/reminders.dart';

Booking booking(String status) {
  final now = DateTime(2026, 12, 17, 10, 0);
  return Booking(
    id: 'b1', siteName: 'DLF Mall of India', siteAddress: '', latitude: 0, longitude: 0, zoneCode: 'P1-A',
    levelName: 'P1', plate: 'UP16AB1234', status: status, startAt: now, plannedEndAt: now.add(const Duration(hours: 4)),
    holdUntil: now.add(const Duration(hours: 1)), durationMinutes: 240, parkingFee: 70, bookingFee: 10,
    totalPayable: 80, overstayMinutes: 0, overstayFee: 0,
  );
}

void main() {
  test('a booked space reminds 15 minutes before it is released', () {
    final r = remindersFor(booking('reserved'));
    expect(r, hasLength(1));
    expect(r.single.at, DateTime(2026, 12, 17, 10, 45));
    expect(r.single.body, contains('zone P1-A'));
  });

  test('a parked car reminds 15 minutes before its time ends', () {
    final r = remindersFor(booking('active'));
    expect(r.single.at, DateTime(2026, 12, 17, 13, 45));
    expect(r.single.body, contains('overstay'));
  });

  test('finished bookings have no reminders', () {
    for (final s in ['completed', 'no_show', 'cancelled', 'pending_payment']) {
      expect(remindersFor(booking(s)), isEmpty, reason: s);
    }
  });
}
