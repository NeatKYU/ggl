// Skein 폰 앱: 맥의 Skein(키퍼) 에이전트를 같은 Wi-Fi에서 보고, 글을 보내고, 허락·거절한다.
// 처음에는 맥의 Skein 설정 › 폰 연결에서 띄운 QR을 찍어 등록한다 (pair_page.dart).
// QR과 같은 글의 링크(skein://pair?…)를 열어도 등록한다 (카메라가 없거나 맥 화면을 못 찍는 폰, 메신저로 받은 링크).
// 연결은 link.dart, 암호화는 noise.dart, 저장은 store.dart.
import 'dart:async';

import 'package:app_links/app_links.dart';
import 'package:cryptography/cryptography.dart';
import 'package:flutter/material.dart';

import 'agents_page.dart';
import 'link.dart';
import 'pair_page.dart';
import 'store.dart';
import 'theme.dart';

void main() {
  WidgetsFlutterBinding.ensureInitialized();
  runApp(const SkeinApp());
}

/// 등록한 맥과 그 줄. 맥이 없으면 등록 화면.
class AppModel extends ChangeNotifier {
  SimpleKeyPair? me;
  MacInfo? mac;
  Link? link;
  bool loaded = false;

  /// 등록하는 중, 등록하지 못한 이유, 기다리는 동안의 안내 (등록 화면에 보인다. 안내는 오류가 아니라 회색 상자)
  bool pairing = false;
  String? pairError, pairHint;
  late final Future<void> _loading = load();

  /// QR 글이나 링크로 등록한다
  Future<void> pairText(String text) async {
    await _loading;
    final qr = MacInfo.parseQr(text);
    if (qr == null) {
      pairError = 'Skein QR이 아니에요. 맥의 Skein 설정 › 폰 연결에서 띄운 QR을 찍어 주세요';
      notifyListeners();
      return;
    }
    pairing = true;
    pairError = null;
    pairHint = null;
    notifyListeners();
    final err = await pair(qr.$1, qr.$2);
    pairing = false;
    pairError = err;
    pairHint = null;
    notifyListeners();
  }

  Future<void> load() async {
    me = await phoneKey();
    mac = await savedMac();
    if (mac != null) _open(mac!).start();
    loaded = true;
    notifyListeners();
  }

  Link _open(MacInfo m) {
    link?.dispose();
    return link = Link(mac: m, me: me!, phoneName: phoneName(), discover: discoverMac, onMacMoved: saveMac);
  }

  /// QR로 등록. 실패하면 이유
  Future<String?> pair(MacInfo m, String code) async {
    final old = mac;
    final l = _open(m);
    final err = await l.start(
      code: code,
      waiting: (hint) {
        pairHint = hint;
        notifyListeners();
      },
    );
    if (err != null) {
      l.dispose();
      link = null;
      // 이미 등록한 맥이 있었으면 그 맥으로 돌아간다
      if (old != null) _open(old).start();
      notifyListeners();
      return err;
    }
    await saveMac(m);
    mac = m;
    notifyListeners();
    return null;
  }

  Future<void> forget() async {
    link?.dispose();
    link = null;
    mac = null;
    await forgetMac();
    notifyListeners();
  }
}

class SkeinApp extends StatefulWidget {
  const SkeinApp({super.key});

  @override
  State<SkeinApp> createState() => _SkeinAppState();
}

class _SkeinAppState extends State<SkeinApp> with WidgetsBindingObserver {
  final model = AppModel();
  StreamSubscription<String>? _links;

  @override
  void initState() {
    super.initState();
    WidgetsBinding.instance.addObserver(this);
    model._loading;
    // 앱을 연 링크와 켜져 있는 동안 받은 링크
    _links = AppLinks().stringLinkStream.listen((t) {
      if (t.startsWith('skein://')) model.pairText(t);
    });
  }

  @override
  void dispose() {
    _links?.cancel();
    WidgetsBinding.instance.removeObserver(this);
    super.dispose();
  }

  @override
  void didChangeAppLifecycleState(AppLifecycleState s) {
    // 앱이 뒤로 가면 iOS가 소켓을 끊는다. 다시 앞으로 오면 바로 다시 붙는다.
    if (s == AppLifecycleState.resumed) model.link?.wake();
  }

  @override
  Widget build(BuildContext context) {
    return MaterialApp(
      title: 'Skein',
      debugShowCheckedModeBanner: false,
      theme: skeinTheme(),
      home: ListenableBuilder(
        listenable: model,
        builder: (context, _) {
          if (!model.loaded) return const Scaffold();
          final link = model.link;
          if (model.mac == null || link == null || model.pairing) {
            return PairPage(busy: model.pairing, error: model.pairError, hint: model.pairHint, onText: model.pairText);
          }
          return AgentsPage(link: link, onForget: model.forget);
        },
      ),
    );
  }
}
