import 'package:flutter/foundation.dart';
import 'package:url_launcher/url_launcher.dart';

import 'api/api.dart';

/// Pays for a booking (or its overstay). Returns true when payment finished right away
/// (demo mode), false when the Razorpay checkout page was opened and the ticket should wait.
Future<bool> pay(ParkAheadApi api, String bookingId, {bool overstay = false}) async {
  final start = overstay ? await api.startOverstayPayment(bookingId) : await api.startPayment(bookingId);
  if (start.mode == 'test') {
    if (overstay) throw ApiException(503, 'payments_unavailable');
    await api.payTest(bookingId);
    return true;
  }
  final url = Uri.parse(start.checkoutUrl!);
  final opened = await launchUrl(
    url,
    // An in-app browser tab keeps the driver in ParkAhead and lets UPI apps open from checkout.
    mode: kIsWeb ? LaunchMode.platformDefault : LaunchMode.inAppBrowserView,
    webOnlyWindowName: '_self',
  );
  if (!opened) throw ApiException(0, 'network');
  return false;
}
