// 진짜 연결 다리와 붙어 보는 시험 (맥에서만): Rust의 snow(맥)와 이 앱의 Noise(폰)가 서로 알아듣는지,
// 등록 → 목록 → 붙기 → 글 보내기(한글 포함) → 화면에 나오는지.
//   cd office-tauri/src-tauri && cargo build
//   cd ../mobile && SKEIN_BIN=$PWD/../src-tauri/target/debug/skein flutter test test/bridge_test.dart
// 다리는 따로 둔 키퍼(GGL_KEEP_DIR)에 셸 창 하나를 띄우고, 시험이 끝나면 창과 키퍼를 끈다.
// 중계 서버로 (같은 Wi-Fi 길은 막고): relay 폴더에서 `npm run dev`를 띄우고 SKEIN_RELAY=ws://127.0.0.1:8787 도 준다.
import 'dart:async';
import 'dart:convert';
import 'dart:io';
import 'dart:typed_data';

import 'package:cryptography/cryptography.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:skein_mobile/link.dart';
import 'package:skein_mobile/noise.dart';

void main() {
  final bin = Platform.environment['SKEIN_BIN'];
  final relayUrl = Platform.environment['SKEIN_RELAY'];

  test(
    '맥의 연결 다리에 등록하고 셸 창에 붙어 글을 보낸다',
    () async {
      final tmp = await Directory.systemTemp.createTemp('skein-bridge-');
      final bridge = await Process.start(
        bin!,
        ['bridge-test', '${tmp.path}/mobile'],
        environment: {
          'GGL_KEEP_DIR': '${tmp.path}/keep',
          'GGL_KEEP_BIN': bin,
          // 폰이 보낸 사진은 시험 폴더에 (사용자 캐시 폴더에 쓰지 않는다)
          'SKEIN_PHONE_INBOX': '${tmp.path}/inbox',
        },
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
        // 이 시험은 같은 Wi-Fi 길만 (중계 서버에 안 붙는다)
        mac.relay = '';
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

        // 2026-12-17 폰 점검: 붙지 않고 묻는 말 (맥이 악수 답 `can`으로 알린다)
        expect(link.can, containsAll(['chat', 'choices', 'put']));
        // 셸 자리라 대화 기록 · 허락 창이 없고, 에이전트에게 보내기는 거절한다
        expect((await link.chat(shell.id, have: 0, epoch: 0)).found, isFalse);
        expect((await link.older(shell.id, 100)).items, isEmpty);
        final (choices, tool) = await link.choices(shell.id);
        expect(choices, isEmpty);
        expect(tool, isNull);
        await expectLater(link.say(shell.id, 'hi'), throwsA(isA<LinkError>()));
        await link.interrupt(shell.id);
        // 사진: 메시지 하나(64KB)보다 크면 조각으로 보내고, 맥은 받은 사진 폴더에 같은 바이트로 모은다
        final photo = Uint8List.fromList(List.generate(150000, (i) => i % 251));
        final done = <double>[];
        final path = await link.put('스크린샷 1.png', photo, progress: done.add);
        expect(path, startsWith('${tmp.path}/inbox/'));
        expect(path, endsWith('-_____1.png'));
        expect(await File(path).readAsBytes(), photo);
        expect(done.last, 1.0);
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

  test(
    '같은 Wi-Fi가 아니어도 중계 서버로 등록하고 붙어 글을 보낸다',
    () async {
      final tmp = await Directory.systemTemp.createTemp('skein-relay-');
      final bridge = await Process.start(
        bin!,
        ['bridge-test', '${tmp.path}/mobile'],
        environment: {'GGL_KEEP_DIR': '${tmp.path}/keep', 'GGL_KEEP_BIN': bin, 'SKEIN_RELAY': relayUrl!},
      );
      bridge.stderr.transform(utf8.decoder).listen((e) => stderr.write('[다리] $e'));
      try {
        final line = await bridge.stdout
            .transform(utf8.decoder)
            .transform(const LineSplitter())
            .first
            .timeout(const Duration(seconds: 20));
        final info = jsonDecode(line) as Map<String, dynamic>;
        expect(info['relay_up'], isTrue, reason: '맥이 중계 서버에 붙었다');
        final (mac, code) = MacInfo.parseQr(info['qr'] as String)!;
        expect(mac.relay, relayUrl);
        // 같은 Wi-Fi 길은 없다: 중계로만
        mac.addrs = [];
        final me = await X25519().newKeyPair();

        final link = Link(mac: mac, me: me, phoneName: '밖의 폰');
        expect(await link.start(code: code), isNull);
        expect(link.relayed, isTrue);
        await _until(() => link.panes.any((p) => p.id == info['pane']));
        final shell = link.pane(info['pane'] as String)!;

        final seen = StringBuffer();
        link.output.listen((d) => seen.write(utf8.decode(d, allowMalformed: true)));
        link.attach(shell.id, 24, 60);
        await Future<void>.delayed(const Duration(milliseconds: 1500));
        link.input('echo skein-\$((40+2))\r');
        await _until(() => seen.toString().contains('skein-42'));
        link.sendText('echo 한글-ok');
        await _until(() => RegExp(r'한글-ok\s*\r?\n').hasMatch(seen.toString()));
        // 메시지 하나(64KB)보다 큰 출력도 나눠서 온다
        link.input('seq 1 30000 | tail -c 200000; echo seq-\$((7*6))\r');
        await _until(() => seen.toString().contains('seq-42'), within: const Duration(seconds: 20));
        expect(seen.toString(), contains('29999'));
        link.detach();
        link.dispose();

        // 등록한 폰은 코드 없이 다시 붙는다 (이번에도 중계로)
        final again = Link(mac: mac, me: me, phoneName: '밖의 폰');
        expect(await again.start(), isNull);
        expect(again.relayed, isTrue);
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
    skip: bin == null || relayUrl == null ? 'SKEIN_BIN과 SKEIN_RELAY(relay 폴더에서 npm run dev)를 주면 돈다' : null,
    timeout: const Timeout(Duration(seconds: 90)),
  );

  test('중계 서버에 맥이 없으면 Wi-Fi 말고 그 까닭을 말한다', () async {
    final key = hex((await (await X25519().newKeyPair()).extractPublicKey()).bytes);
    final mac = MacInfo(name: '시험 맥', key: key, addrs: [], port: 1, relay: relayUrl);
    final link = Link(mac: mac, me: await X25519().newKeyPair(), phoneName: '시험 폰');
    final err = await link.start(code: 'ff');
    link.dispose();
    expect(err, contains('기다리고 있지 않아요'));
    expect(err, isNot(contains('Wi-Fi')));
  }, skip: relayUrl == null ? 'SKEIN_RELAY(relay 폴더에서 npm run dev)를 주면 돈다' : null);

  test('메시지 하나에 안 들어가 조각(2 … 3)으로 온 JSON을 이어 붙인다', () async {
    final mac = MacInfo(name: '시험 맥', key: '00' * 32, addrs: [], port: 1, relay: '');
    final link = Link(mac: mac, me: await X25519().newKeyPair(), phoneName: '시험 폰');
    final json = utf8.encode(
      jsonEncode({
        't': 'panes',
        'panes': [
          {'id': 'k1', 'kind': 'claude', 'name': '가' * 40000, 'folder': 'skein', 'status': 'idle', 'agent': true},
        ],
      }),
    );
    final cut = json.length ~/ 3;
    expect(link.listed, isFalse);
    link.take(Uint8List.fromList([2, ...json.sublist(0, cut)]));
    link.take(Uint8List.fromList([2, ...json.sublist(cut, cut * 2)]));
    expect(link.panes, isEmpty, reason: '마지막 조각 전에는 아무것도');
    link.take(Uint8List.fromList([3, ...json.sublist(cut * 2)]));
    expect(link.listed, isTrue);
    expect(link.pane('k1')!.name.length, 40000);
    expect(link.pane('k1')!.chatty, isTrue);
    // 그 뒤의 보통 메시지는 그대로
    link.take(Uint8List.fromList(utf8.encode('{"t":"panes","panes":[]}')));
    expect(link.panes, isEmpty);
    link.dispose();
  });

  test('중계 방 이름은 맥(relay.rs)과 같다', () async {
    expect(await relayRoom('00' * 32), 'a8f92123e48473f2d47d4ef3c361c000');
  });

  test('맥에 닿았는데 Skein이 안 기다리면 Wi-Fi 말고 그 까닭을 말한다', () async {
    // 비어 있는 포트를 하나 잡았다 놓아서 그 포트에는 아무도 없게 한다
    final spare = await ServerSocket.bind(InternetAddress.loopbackIPv4, 0);
    final port = spare.port;
    await spare.close();
    final mac = MacInfo(name: '시험 맥', key: '00' * 32, addrs: ['127.0.0.1'], port: port, relay: '');
    final link = Link(mac: mac, me: await X25519().newKeyPair(), phoneName: '시험 폰');
    final err = await link.start(code: 'ff');
    link.dispose();
    expect(err, contains('Skein이 받지 않아요'));
    expect(err, isNot(contains('Wi-Fi')));
  });

  test('QR 글을 읽는다', () {
    final k = 'ab' * 32;
    final (mac, code) = MacInfo.parseQr(
      'skein://pair?v=1&n=sun%EC%9D%98%20Mac&a=192.168.0.5,10.0.0.2&p=47821&k=$k&c=00ff&r=wss%3A%2F%2Fr.example.com',
    )!;
    expect(mac.name, 'sun의 Mac');
    expect(mac.relay, 'wss://r.example.com');
    expect(MacInfo.fromJson(mac.toJson()).relay, 'wss://r.example.com');
    // 중계 전에 등록한 맥 (r 없음) = 기본 중계 서버
    expect(MacInfo.parseQr('skein://pair?v=1&p=1&k=$k&c=1')!.$1.relay, isNull);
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
