// 폰에 남기는 것: 폰 열쇠(키체인·키스토어), 등록한 맥(이름·주소·포트·공개 열쇠).
import 'dart:convert';
import 'dart:io';

import 'package:cryptography/cryptography.dart';
import 'package:flutter_secure_storage/flutter_secure_storage.dart';
import 'package:nsd/nsd.dart' as nsd;
import 'package:shared_preferences/shared_preferences.dart';

import 'link.dart';
import 'noise.dart';

const _secure = FlutterSecureStorage();

/// 폰 열쇠: 처음이면 만들어 키체인(안드로이드는 키스토어)에 둔다
Future<SimpleKeyPair> phoneKey() async {
  final x = X25519();
  final saved = await _secure.read(key: 'phone_key');
  if (saved != null && saved.length == 64) return x.newKeyPairFromSeed(unhex(saved));
  final kp = await x.newKeyPair();
  await _secure.write(key: 'phone_key', value: hex(await kp.extractPrivateKeyBytes()));
  return kp;
}

Future<MacInfo?> savedMac() async {
  final p = await SharedPreferences.getInstance();
  final s = p.getString('mac');
  if (s == null) return null;
  try {
    return MacInfo.fromJson(jsonDecode(s) as Map<String, dynamic>);
  } catch (_) {
    return null;
  }
}

Future<void> saveMac(MacInfo mac) async =>
    (await SharedPreferences.getInstance()).setString('mac', jsonEncode(mac.toJson()));

Future<void> forgetMac() async => (await SharedPreferences.getInstance()).remove('mac');

/// 맥에 보일 이 폰 이름
String phoneName() => Platform.isIOS ? 'iPhone' : 'Android 폰';

/// Bonjour로 맥을 찾는다 (같은 Wi-Fi에서 맥 주소가 바뀌었을 때). TXT의 k가 공개 열쇠 앞 16글자와 같은 것.
Future<(List<String>, int)?> discoverMac(String keyPrefix) async {
  nsd.Discovery? d;
  try {
    d = await nsd.startDiscovery('_skein._tcp', ipLookupType: nsd.IpLookupType.v4);
    final until = DateTime.now().add(const Duration(seconds: 4));
    while (DateTime.now().isBefore(until)) {
      for (final s in d.services) {
        final k = s.txt?['k'];
        final addrs = s.addresses?.map((a) => a.address).toList() ?? const <String>[];
        if (k != null && utf8.decode(k) == keyPrefix && addrs.isNotEmpty && s.port != null) return (addrs, s.port!);
      }
      await Future<void>.delayed(const Duration(milliseconds: 200));
    }
  } catch (_) {
    // Bonjour를 못 쓰면 (권한을 거절했거나) 주소로만
  } finally {
    if (d != null) await nsd.stopDiscovery(d).catchError((_) {});
  }
  return null;
}
