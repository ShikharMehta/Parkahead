import 'dart:convert';

import 'package:flutter_test/flutter_test.dart';
import 'package:http/http.dart' as http;
import 'package:http/testing.dart';
import 'package:parkahead/api/api.dart';

void main() {
  test('deleteAccount sends DELETE /account with the sign-in header', () async {
    final seen = <String>[];
    final api = ParkAheadApi(
      baseUrl: 'https://x.supabase.co',
      headers: () async => {'authorization': 'Bearer t'},
      client: MockClient((req) async {
        seen.add('${req.method} ${req.url.path} ${req.headers['authorization']}');
        return http.Response(jsonEncode({'deleted': true}), 200, headers: {'content-type': 'application/json'});
      }),
    );
    await api.deleteAccount();
    expect(seen, ['DELETE /functions/v1/app-api/account Bearer t']);
  });

  test('a live booking blocks deletion with a clear message', () async {
    final api = ParkAheadApi(
      baseUrl: 'https://x.supabase.co',
      headers: () async => {},
      client: MockClient((_) async => http.Response(jsonEncode({'error': 'LIVE_BOOKING'}), 400)),
    );
    await expectLater(api.deleteAccount(), throwsA(predicate((e) => e.toString().contains('current booking'))));
  });
}
