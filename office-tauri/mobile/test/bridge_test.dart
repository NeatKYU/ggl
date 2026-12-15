// 진짜 연결 다리와 붙어 보는 시험 (맥에서만): Rust의 snow(맥)와 이 앱의 Noise(폰)가 서로 알아듣는지,
// 등록 → 목록 → 붙기 → 글 보내기(한글 포함) → 화면에 나오는지.
//   cd office-tauri/src-tauri && cargo build
//   cd ../mobile && SKEIN_BIN=$PWD/../src-tauri/target/debug/skein flutter test test/bridge_test.dart
// 다리는 따로 둔 키퍼(GGL_KEEP_DIR)에 셸 창 하나를 띄우고, 시험이 끝나면 창과 키퍼를 끈다.
import 'dart:async';
import 'dart:convert';
import 'dart:io';

import 'package:cryptography/cryptography.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:skein_mobile/link.dart';

void main() {
  final bin = Platform.environment['SKEIN_BIN'];

  test(
    '맥의 연결 다리에 등록하고 셸 창에 붙어 글을 보낸다',
    () async {
      final tmp = await Directory.systemTemp.createTemp('skein-bridge-');
      final bridge = await Process.start(
        bin!,
        ['bridge-test', '${tmp.path}/mobile'],
        environment: {'GGL_KEEP_DIR': '${tmp.path}/keep', 'GGL_KEEP_BIN': bin},
      );
      bridge.stderr.transform(utf8.decoder).listen((e) => stderr.write('[다리] $e'));
      try {
        final line = await bridge.stdout
            .transform(utf8.decoder)
            .transform(const LineSplitter())
            .first
            .timeout(const Duration(seconds: 20));
        final info = jsonDecode(line) as Map<String, dynamic>;
        final (mac, code) = MacInfo.parseQr(info['qr'] as String)!;
        mac.addrs = ['127.0.0.1'];
        final me = await X25519().newKeyPair();

        // 틀린 코드는 거절
        final bad = Link(mac: mac, me: me, phoneName: '시험 폰');
        expect(await bad.start(code: 'ff'), contains('QR'));
        bad.dispose();

        final link = Link(mac: mac, me: me, phoneName: '시험 폰');
        expect(await link.start(code: code), isNull);
        expect(link.state, LinkState.online);
        await _until(() => link.panes.any((p) => p.id == info['pane']));
        final shell = link.pane(info['pane'] as String)!;
        expect(shell.agent, isFalse);

        final seen = StringBuffer();
        link.output.listen((d) => seen.write(utf8.decode(d, allowMalformed: true)));
        link.attach(shell.id, 24, 60);
        await Future<void>.delayed(const Duration(milliseconds: 1500));
        link.input('echo skein-\$((40+2))\r');
        await _until(() => seen.toString().contains('skein-42'));
        link.sendText('echo 한글-ok');
        await _until(() => seen.toString().contains('한글-ok\r\n') || RegExp(r'한글-ok\s*\r?\n').hasMatch(seen.toString()));
        link.resize(30, 70);
        link.detach();
        link.dispose();

        // 등록한 폰은 코드 없이 다시 붙는다
        final again = Link(mac: mac, me: me, phoneName: '시험 폰');
        expect(await again.start(), isNull);
        again.dispose();
        // 다른 폰은 코드 없이 못 붙는다
        final other = Link(mac: mac, me: await X25519().newKeyPair(), phoneName: '남의 폰');
        expect(await other.start(), contains('등록되지 않았어요'));
        other.dispose();
      } finally {
        await bridge.stdin.close();
        await bridge.exitCode.timeout(
          const Duration(seconds: 10),
          onTimeout: () {
            bridge.kill();
            return -1;
          },
        );
        await tmp.delete(recursive: true).catchError((_) => tmp);
      }
    },
    skip: bin == null ? 'SKEIN_BIN=<target/debug/skein>을 주면 돈다' : null,
    timeout: const Timeout(Duration(seconds: 60)),
  );

  test('맥에 닿았는데 Skein이 안 기다리면 Wi-Fi 말고 그 까닭을 말한다', () async {
    // 비어 있는 포트를 하나 잡았다 놓아서 그 포트에는 아무도 없게 한다
    final spare = await ServerSocket.bind(InternetAddress.loopbackIPv4, 0);
    final port = spare.port;
    await spare.close();
    final mac = MacInfo(name: '시험 맥', key: '00' * 32, addrs: ['127.0.0.1'], port: port);
    final link = Link(mac: mac, me: await X25519().newKeyPair(), phoneName: '시험 폰');
    final err = await link.start(code: 'ff');
    link.dispose();
    expect(err, contains('Skein이 받지 않아요'));
    expect(err, isNot(contains('Wi-Fi')));
  });

  test('QR 글을 읽는다', () {
    final k = 'ab' * 32;
    final (mac, code) = MacInfo.parseQr(
      'skein://pair?v=1&n=sun%EC%9D%98%20Mac&a=192.168.0.5,10.0.0.2&p=47821&k=$k&c=00ff',
    )!;
    expect(mac.name, 'sun의 Mac');
    expect(mac.addrs, ['192.168.0.5', '10.0.0.2']);
    expect(mac.port, 47821);
    expect(code, '00ff');
    expect(MacInfo.parseQr('https://example.com'), isNull);
    expect(MacInfo.parseQr('skein://pair?k=short&p=1&c=1'), isNull);
  });
}

Future<void> _until(bool Function() ok, {Duration within = const Duration(seconds: 8)}) async {
  final end = DateTime.now().add(within);
  while (!ok()) {
    if (DateTime.now().isAfter(end)) throw TimeoutException('기다린 것이 오지 않았어요');
    await Future<void>.delayed(const Duration(milliseconds: 50));
  }
}
