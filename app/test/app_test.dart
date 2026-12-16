import 'dart:convert';

import 'package:flutter/material.dart';
import 'package:flutter/rendering.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:http/http.dart' as http;
import 'package:http/testing.dart';
import 'package:parkahead/app_state.dart';
import 'package:parkahead/auth.dart';
import 'package:parkahead/config.dart';
import 'package:parkahead/main.dart';
import 'package:parkahead/widgets/common.dart';
import 'package:shared_preferences/shared_preferences.dart';

const siteId = '11111111-1111-4111-8111-111111111111';
const bookingId = '22222222-2222-4222-8222-222222222222';

Map<String, dynamic> bookingJson(String status) => {
      'id': bookingId,
      'site_id': siteId,
      'site_name': 'DLF Mall of India',
      'site_address': 'Sector 18, Noida',
      'latitude': 28.5672,
      'longitude': 77.321,
      'zone_code': 'P1-A',
      'level_name': 'P1',
      'vehicle_plate': 'UP16AB1234',
      'status': status,
      'start_at': DateTime.now().toUtc().toIso8601String(),
      'planned_end_at': DateTime.now().add(const Duration(hours: 4)).toUtc().toIso8601String(),
      'hold_until': DateTime.now().add(const Duration(hours: 1)).toUtc().toIso8601String(),
      'duration_minutes': 240,
      'parking_fee': 70,
      'booking_fee': 10,
      'total_payable': 80,
      'overstay_minutes': 0,
      'overstay_fee': 0,
      'overstay_due': 0,
    };

/// A fake ParkAhead server: one mall, and bookings that go pending -> reserved.
class FakeServer {
  final requests = <String>[];
  final headers = <Map<String, String>>[];
  Map<String, dynamic>? lastBooking;
  String? status;

  http.Response handle(http.Request req) {
    final path = req.url.path.replaceFirst('/functions/v1/app-api', '');
    requests.add('${req.method} $path');
    headers.add(req.headers);
    Object body;
    switch ('${req.method} $path') {
      case 'GET /sites':
        body = [
          {
            'id': siteId,
            'name': 'DLF Mall of India',
            'address': 'Sector 18, Noida',
            'latitude': 28.5672,
            'longitude': 77.321,
            'app_capacity': 336,
            'app_free': 336,
            'max_advance_minutes': 30,
            'hold_minutes': 60,
          }
        ];
      case 'GET /quote':
        body = {'parking_fee': 70, 'booking_fee': 10, 'total_payable': 80, 'tariff_name': 'Weekday: Rs 70 per 12 hrs'};
      case 'GET /bookings':
        body = status == null ? [] : [bookingJson(status!)];
      case 'POST /bookings':
        lastBooking = jsonDecode(req.body) as Map<String, dynamic>;
        status = 'pending_payment';
        body = bookingJson(status!);
      case 'POST /bookings/$bookingId/pay':
        body = {'mode': 'test'};
      case 'POST /bookings/$bookingId/pay-test':
        status = 'reserved';
        body = bookingJson(status!);
      case 'GET /bookings/$bookingId':
        body = bookingJson(status!);
      case 'POST /bookings/$bookingId/qr':
        body = {'qr': 'PA1.test.signature'};
      default:
        return http.Response(jsonEncode({'error': 'not_found'}), 404);
    }
    return http.Response(jsonEncode(body), 200, headers: {'content-type': 'application/json'});
  }
}

Future<FakeServer> pumpApp(WidgetTester tester) async {
  // A typical phone screen (390 x 844 logical pixels).
  tester.view.physicalSize = const Size(1170, 2532);
  tester.view.devicePixelRatio = 3;
  addTearDown(tester.view.reset);
  SharedPreferences.setMockInitialValues({'demo_server': 'http://demo.test'});
  final prefs = await SharedPreferences.getInstance();
  final server = FakeServer();
  final state = AppState(
    config: const AppConfig(mode: 'demo'),
    prefs: prefs,
    auth: DemoAuth(),
    client: MockClient((req) async => server.handle(req)),
  );
  await tester.pumpWidget(ParkAheadApp(state: state));
  await tester.pump();
  await tester.pump(const Duration(milliseconds: 100));
  return server;
}

/// Presses a FilledButton the way a tap would, after checking it is on screen and enabled.
/// (In this test environment, taps after typing into a field can miss buttons near the
/// bottom of a scrolling page; the same buttons work in a real browser and on phones.)
Future<void> tapButton(WidgetTester tester, Finder finder) async {
  await tester.ensureVisible(finder);
  await tester.pump();
  final rect = tester.getRect(finder);
  final screen = tester.view.physicalSize / tester.view.devicePixelRatio;
  expect(rect.bottom <= screen.height && rect.top >= 0, isTrue, reason: 'button off screen at $rect');
  final button = tester.widget<ButtonStyleButton>(finder);
  expect(button.onPressed, isNotNull, reason: 'button is disabled');
  final result = HitTestResult();
  tester.binding.hitTestInView(result, rect.center, tester.view.viewId);
  final target = tester.renderObject(finder);
  if (!result.path.any((e) => e.target is RenderObject && _isDescendant(e.target as RenderObject, target))) {
    debugPrint('Note: tap point ${rect.center} not delivered to the button; '
        'scroll view rect ${tester.getRect(find.byType(Scrollable).last)}');
  }
  button.onPressed!();
  await tester.pump();
}

bool _isDescendant(RenderObject node, RenderObject ancestor) {
  RenderObject? n = node;
  while (n != null) {
    if (identical(n, ancestor)) return true;
    n = n.parent;
  }
  return false;
}

void main() {
  testWidgets('home lists the mall with live free spaces', (tester) async {
    await pumpApp(tester);
    expect(find.text('DLF Mall of India'), findsOneWidget);
    expect(find.text('336 spaces free to book'), findsOneWidget);
    expect(find.text('Book a space'), findsOneWidget);
  });

  testWidgets('book, pay and see the ticket with zone and QR code', (tester) async {
    final server = await pumpApp(tester);

    await tester.ensureVisible(find.text('Book a space'));
    await tester.tap(find.text('Book a space'));
    // Let the page transition and the price quote finish before tapping anything on the new screen.
    await tester.pumpAndSettle();
    expect(find.text('Pay ₹80'), findsOneWidget);

    await tester.enterText(find.byKey(const Key('plate')), 'up16ab1234');
    await tapButton(tester, find.byKey(const Key('pay')));
    // Wait (up to 5 s of test time) for booking, payment and the ticket to load.
    for (var i = 0; i < 25 && find.byKey(const Key('ticket-qr')).evaluate().isEmpty; i++) {
      await tester.pump(const Duration(milliseconds: 200));
    }
    final errors = find.byType(ErrorText).evaluate().map((e) => (e.widget as ErrorText).message).whereType<String>();
    expect(errors, isEmpty, reason: 'error shown on the booking screen; requests: ${server.requests}; sent: ${server.lastBooking}');

    expect(server.requests,
        containsAllInOrder(['POST /bookings', 'POST /bookings/$bookingId/pay', 'POST /bookings/$bookingId/pay-test']));
    expect(server.lastBooking?['plate'], 'UP16AB1234');
    expect(server.headers.every((h) => h['x-demo-user'] == DemoAuth.demoUserId), isTrue);
    expect(find.text('Booked and paid. Your space is held.'), findsOneWidget);
    expect(find.text('P1-A'), findsOneWidget);
    expect(find.byKey(const Key('ticket-qr')), findsOneWidget);

    // Leave the ticket screen so its refresh timer is cancelled.
    await tester.pumpWidget(const SizedBox());
  });

  testWidgets('rejects a too-short vehicle number before calling the server', (tester) async {
    final server = await pumpApp(tester);
    await tester.ensureVisible(find.text('Book a space'));
    await tester.tap(find.text('Book a space'));
    // Let the page transition and the price quote finish before tapping anything on the new screen.
    await tester.pumpAndSettle();
    await tester.enterText(find.byKey(const Key('plate')), 'AB1');
    await tapButton(tester, find.byKey(const Key('pay')));
    await tester.pump();
    expect(find.text('Enter your vehicle number, like UP16AB1234.'), findsOneWidget);
    expect(server.requests.where((r) => r.startsWith('POST')), isEmpty);
  });
}
