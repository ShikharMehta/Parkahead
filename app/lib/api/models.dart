double _num(Object? v) => v is num ? v.toDouble() : double.tryParse('$v') ?? 0;
int _int(Object? v) => v is num ? v.toInt() : int.tryParse('$v') ?? 0;
DateTime? _date(Object? v) => v == null ? null : DateTime.tryParse('$v')?.toLocal();

class Site {
  Site({
    required this.id,
    required this.name,
    required this.address,
    required this.latitude,
    required this.longitude,
    required this.appCapacity,
    required this.appFree,
    required this.maxAdvanceMinutes,
    required this.holdMinutes,
  });

  factory Site.fromJson(Map<String, dynamic> j) => Site(
        id: j['id'] as String,
        name: j['name'] as String? ?? '',
        address: j['address'] as String? ?? '',
        latitude: _num(j['latitude']),
        longitude: _num(j['longitude']),
        appCapacity: _int(j['app_capacity']),
        appFree: _int(j['app_free']),
        maxAdvanceMinutes: _int(j['max_advance_minutes']),
        holdMinutes: _int(j['hold_minutes']),
      );

  final String id;
  final String name;
  final String address;
  final double latitude;
  final double longitude;
  final int appCapacity;
  final int appFree;
  final int maxAdvanceMinutes;
  final int holdMinutes;
}

class Quote {
  Quote({required this.parkingFee, required this.bookingFee, required this.totalPayable, required this.tariffName});

  factory Quote.fromJson(Map<String, dynamic> j) => Quote(
        parkingFee: _num(j['parking_fee']),
        bookingFee: _num(j['booking_fee']),
        totalPayable: _num(j['total_payable']),
        tariffName: j['tariff_name'] as String? ?? '',
      );

  final double parkingFee;
  final double bookingFee;
  final double totalPayable;
  final String tariffName;
}

class Booking {
  Booking({
    required this.id,
    required this.siteName,
    required this.siteAddress,
    required this.latitude,
    required this.longitude,
    required this.zoneCode,
    required this.levelName,
    required this.plate,
    required this.status,
    required this.startAt,
    required this.plannedEndAt,
    required this.holdUntil,
    required this.durationMinutes,
    required this.parkingFee,
    required this.bookingFee,
    required this.totalPayable,
    required this.overstayMinutes,
    required this.overstayFee,
    this.overstayDue = 0,
    this.enteredAt,
    this.exitedAt,
  });

  factory Booking.fromJson(Map<String, dynamic> j) => Booking(
        id: j['id'] as String,
        siteName: j['site_name'] as String? ?? '',
        siteAddress: j['site_address'] as String? ?? '',
        latitude: _num(j['latitude']),
        longitude: _num(j['longitude']),
        zoneCode: j['zone_code'] as String? ?? '',
        levelName: j['level_name'] as String? ?? '',
        plate: j['vehicle_plate'] as String? ?? '',
        status: j['status'] as String? ?? '',
        startAt: _date(j['start_at']) ?? DateTime.now(),
        plannedEndAt: _date(j['planned_end_at']) ?? DateTime.now(),
        holdUntil: _date(j['hold_until']) ?? DateTime.now(),
        enteredAt: _date(j['entered_at']),
        exitedAt: _date(j['exited_at']),
        durationMinutes: _int(j['duration_minutes']),
        parkingFee: _num(j['parking_fee']),
        bookingFee: _num(j['booking_fee']),
        totalPayable: _num(j['total_payable']),
        overstayMinutes: _int(j['overstay_minutes']),
        overstayFee: _num(j['overstay_fee']),
        overstayDue: _num(j['overstay_due']),
      );

  final String id;
  final String siteName;
  final String siteAddress;
  final double latitude;
  final double longitude;
  final String zoneCode;
  final String levelName;
  final String plate;
  final String status;
  final DateTime startAt;
  final DateTime plannedEndAt;
  final DateTime holdUntil;
  final DateTime? enteredAt;
  final DateTime? exitedAt;
  final int durationMinutes;
  final double parkingFee;
  final double bookingFee;
  final double totalPayable;
  final int overstayMinutes;
  final double overstayFee;
  final double overstayDue;

  bool get isLive => status == 'pending_payment' || status == 'reserved' || status == 'active';
  bool get hasQr => status == 'reserved' || status == 'active';
}

/// How a payment continues: 'test' (demo, confirm directly) or 'razorpay' (open [checkoutUrl]).
class PaymentStart {
  PaymentStart({required this.mode, this.checkoutUrl});

  factory PaymentStart.fromJson(Map<String, dynamic> j) =>
      PaymentStart(mode: j['mode'] as String? ?? 'test', checkoutUrl: j['checkout_url'] as String?);

  final String mode;
  final String? checkoutUrl;
}
