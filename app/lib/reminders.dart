import 'package:flutter/foundation.dart';
import 'package:flutter_local_notifications/flutter_local_notifications.dart';
import 'package:timezone/data/latest.dart' as tzdata;
import 'package:timezone/timezone.dart' as tz;

import 'api/models.dart';
import 'format.dart';

/// On-device reminders, scheduled from the driver's bookings. No server or push service needed.
///   - booked: 15 minutes before the space is released
///   - parked: 15 minutes before the booked time ends, so overstay can be avoided
class Reminders {
  Reminders._();
  static final instance = Reminders._();

  static const lead = Duration(minutes: 15);
  final _plugin = FlutterLocalNotificationsPlugin();
  bool _ready = false;

  bool get supported => !kIsWeb && (defaultTargetPlatform == TargetPlatform.android || defaultTargetPlatform == TargetPlatform.iOS);

  Future<void> init() async {
    if (!supported || _ready) return;
    try {
      tzdata.initializeTimeZones();
      await _plugin.initialize(const InitializationSettings(
        android: AndroidInitializationSettings('@mipmap/ic_launcher'),
        iOS: DarwinInitializationSettings(requestAlertPermission: false, requestBadgePermission: false, requestSoundPermission: false),
      ));
      _ready = true;
    } catch (e) {
      debugPrint('Reminders unavailable: $e');
    }
  }

  /// Asks for permission to show notifications (Android 13+, iOS). Call when the driver books.
  Future<void> requestPermission() async {
    if (!supported) return;
    try {
      await init();
      await _plugin.resolvePlatformSpecificImplementation<AndroidFlutterLocalNotificationsPlugin>()?.requestNotificationsPermission();
      await _plugin.resolvePlatformSpecificImplementation<IOSFlutterLocalNotificationsPlugin>()
          ?.requestPermissions(alert: true, sound: true, badge: false);
    } catch (e) {
      debugPrint('Notification permission not requested: $e');
    }
  }

  /// Replaces all scheduled reminders with ones for these bookings.
  Future<void> clear() async {
    try {
      await _plugin.cancelAll();
    } catch (_) {}
  }

  Future<void> sync(List<Booking> bookings) async {
    if (!supported) return;
    try {
      await init();
      if (!_ready) return;
      await _plugin.cancelAll();
      final now = DateTime.now();
      for (final b in bookings) {
        for (final r in remindersFor(b)) {
          if (r.at.isBefore(now)) continue;
          await _plugin.zonedSchedule(
            r.id,
            r.title,
            r.body,
            tz.TZDateTime.from(r.at.toUtc(), tz.UTC),
            const NotificationDetails(
              android: AndroidNotificationDetails('parking', 'Parking reminders',
                  channelDescription: 'Before your space is released and before your parking time ends',
                  importance: Importance.high, priority: Priority.high),
              iOS: DarwinNotificationDetails(),
            ),
            androidScheduleMode: AndroidScheduleMode.inexactAllowWhileIdle,
          );
        }
      }
    } catch (e) {
      // Reminders are a convenience: never let them break the app.
      debugPrint('Reminders not scheduled: $e');
    }
  }
}

class Reminder {
  Reminder(this.id, this.at, this.title, this.body);

  final int id;
  final DateTime at;
  final String title;
  final String body;
}

/// The reminders a booking should have. Pure function, so it is easy to test.
List<Reminder> remindersFor(Booking b) {
  final base = b.id.hashCode & 0x3fffffff;
  if (b.status == 'reserved') {
    return [
      Reminder(base, b.holdUntil.subtract(Reminders.lead), 'Your space is held until ${clock(b.holdUntil)}',
          '${b.siteName}, zone ${b.zoneCode}. Arrive by then or the space is released.'),
    ];
  }
  if (b.status == 'active') {
    return [
      Reminder(base + 1, b.plannedEndAt.subtract(Reminders.lead), 'Parking time ends at ${clock(b.plannedEndAt)}',
          '${b.siteName}: leave by then to avoid an overstay charge.'),
    ];
  }
  return [];
}
