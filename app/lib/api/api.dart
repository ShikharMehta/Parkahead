import 'dart:convert';

import 'package:http/http.dart' as http;

import 'models.dart';

class ApiException implements Exception {
  ApiException(this.status, this.code);

  final int status;
  final String code;

  static const _messages = {
    'NO_SPACE': 'No app spaces left at this mall right now. Try again in a few minutes.',
    'PLATE_ALREADY_BOOKED': 'This vehicle already has a live booking here.',
    'TOO_FAR_AHEAD': 'You can only book a short time before you arrive.',
    'INVALID_PLATE': 'Enter a valid vehicle number, like UP16AB1234.',
    'INVALID_DURATION': 'Choose how long you will park.',
    'SITE_NOT_FOUND': 'This mall is not taking bookings right now.',
    'CANNOT_CANCEL': 'Only unpaid bookings can be cancelled.',
    'test_payments_disabled': 'Online payment is not switched on yet.',
    'payments_unavailable': 'Online payment is not switched on yet.',
    'BOOKING_NOT_PAYABLE': 'This booking can no longer be paid. Please book again.',
    'NOTHING_DUE': 'Nothing left to pay.',
    'ALREADY_PAID': 'This is already paid.',
    'RAZORPAY_ERROR': 'The payment service is busy. Please try again.',
    'LIVE_BOOKING': 'Finish or wait out your current booking before deleting your account.',
    'AMOUNT_DUE': 'Pay the overstay charge before deleting your account.',
    'unauthorized': 'Please sign in again.',
    'network': "Can't reach ParkAhead. Check your internet, or the server address in Settings.",
  };

  String get message => _messages[code] ?? 'Something went wrong ($code). Please try again.';

  @override
  String toString() => message;
}

/// Client for the ParkAhead app API (/functions/v1/app-api).
class ParkAheadApi {
  ParkAheadApi({required this.baseUrl, required this.headers, http.Client? client})
      : _client = client ?? http.Client();

  /// Server root, e.g. https://xyz.supabase.co or http://10.0.2.2:8787
  String baseUrl;
  final Future<Map<String, String>> Function() headers;
  final http.Client _client;

  Uri _uri(String path, [Map<String, String>? query]) {
    final root = baseUrl.replaceAll(RegExp(r'/+$'), '');
    return Uri.parse('$root/functions/v1/app-api$path').replace(queryParameters: query);
  }

  Future<dynamic> _send(String method, String path, {Object? body, Map<String, String>? query}) async {
    final req = http.Request(method, _uri(path, query))
      ..headers.addAll(await headers())
      ..headers['content-type'] = 'application/json';
    if (body != null) req.body = jsonEncode(body);
    http.Response res;
    try {
      res = await http.Response.fromStream(await _client.send(req)).timeout(const Duration(seconds: 20));
    } catch (_) {
      throw ApiException(0, 'network');
    }
    dynamic data;
    try {
      data = res.body.isEmpty ? null : jsonDecode(res.body);
    } catch (_) {
      data = null;
    }
    if (res.statusCode >= 400) {
      final code = data is Map && data['error'] is String ? data['error'] as String : 'http_${res.statusCode}';
      throw ApiException(res.statusCode, code);
    }
    return data;
  }

  Future<List<Site>> sites() async =>
      [for (final j in await _send('GET', '/sites') as List) Site.fromJson(j as Map<String, dynamic>)];

  Future<Quote> quote(String siteId, int minutes, int startIn) async => Quote.fromJson(await _send('GET', '/quote',
      query: {'site_id': siteId, 'minutes': '$minutes', 'start_in': '$startIn'}) as Map<String, dynamic>);

  Future<List<Booking>> bookings() async =>
      [for (final j in await _send('GET', '/bookings') as List) Booking.fromJson(j as Map<String, dynamic>)];

  Future<Booking> booking(String id) async =>
      Booking.fromJson(await _send('GET', '/bookings/$id') as Map<String, dynamic>);

  Future<Booking> createBooking({required String siteId, required String plate, required int minutes, required int startIn}) async =>
      Booking.fromJson(await _send('POST', '/bookings',
          body: {'site_id': siteId, 'plate': plate, 'minutes': minutes, 'start_in': startIn}) as Map<String, dynamic>);

  /// Starts paying for a booking: Razorpay checkout, or simulated payment on the demo server.
  Future<PaymentStart> startPayment(String id) async =>
      PaymentStart.fromJson(await _send('POST', '/bookings/$id/pay') as Map<String, dynamic>);

  /// Starts paying the overstay charge on a booking.
  Future<PaymentStart> startOverstayPayment(String id) async =>
      PaymentStart.fromJson(await _send('POST', '/bookings/$id/overstay/pay') as Map<String, dynamic>);

  /// Demo and test builds only: confirms the booking without a real payment.
  Future<Booking> payTest(String id) async =>
      Booking.fromJson(await _send('POST', '/bookings/$id/pay-test') as Map<String, dynamic>);

  Future<Booking> cancel(String id) async =>
      Booking.fromJson(await _send('POST', '/bookings/$id/cancel') as Map<String, dynamic>);

  /// Erases the driver's personal data and sign-in on the server.
  Future<void> deleteAccount() async => _send('DELETE', '/account');

  Future<String> qr(String id) async =>
      (await _send('POST', '/bookings/$id/qr') as Map<String, dynamic>)['qr'] as String;
}
