// 맥의 브리지와 이어진 줄 하나. 같은 Wi-Fi에서 맥에 바로 붙고(QR의 주소들, 안 되면 Bonjour로 찾는다),
// Noise로 암호화한 메시지를 [길이 2바이트][메시지] 틀로 주고받는다. 끊기면 다시 붙고, 보던 자리에도 다시 붙는다.
import 'dart:async';
import 'dart:convert';
import 'dart:io';
import 'dart:typed_data';

import 'package:cryptography/cryptography.dart';
import 'package:flutter/foundation.dart';

import 'noise.dart';

/// QR로 받은 맥
class MacInfo {
  MacInfo({required this.name, required this.key, required this.addrs, required this.port});

  final String name;

  /// 맥 공개 열쇠 (16진수)
  final String key;
  List<String> addrs;
  int port;

  Map<String, dynamic> toJson() => {'name': name, 'key': key, 'addrs': addrs, 'port': port};

  factory MacInfo.fromJson(Map<String, dynamic> j) => MacInfo(
    name: j['name'] as String? ?? 'Mac',
    key: j['key'] as String,
    addrs: (j['addrs'] as List? ?? const []).cast<String>(),
    port: j['port'] as int? ?? 0,
  );

  /// `skein://pair?v=1&n=<맥 이름>&a=<주소,주소>&p=<포트>&k=<공개 열쇠>&c=<한 번 쓰는 코드>` → (맥, 코드)
  static (MacInfo, String)? parseQr(String text) {
    final uri = Uri.tryParse(text.trim());
    if (uri == null || uri.scheme != 'skein' || uri.host != 'pair') return null;
    final q = uri.queryParameters;
    final key = q['k'] ?? '';
    final port = int.tryParse(q['p'] ?? '') ?? 0;
    final code = q['c'] ?? '';
    if (key.length != 64 || port == 0 || code.isEmpty) return null;
    final addrs = (q['a'] ?? '').split(',').where((a) => a.isNotEmpty).toList();
    return (MacInfo(name: q['n'] ?? 'Mac', key: key, addrs: addrs, port: port), code);
  }
}

/// 키퍼의 자리 하나 (에이전트나 터미널)
class Pane {
  Pane.fromJson(Map<String, dynamic> j)
    : id = j['id'] as String,
      kind = j['kind'] as String? ?? 'shell',
      name = j['name'] as String? ?? '',
      folder = j['folder'] as String? ?? '',
      status = j['status'] as String? ?? 'unknown',
      agent = j['agent'] as bool? ?? false,
      program = j['program'] as String?;

  final String id, kind, name, folder, status;
  final bool agent;
  final String? program;
}

enum LinkState { off, connecting, online, failed }

/// 맥 주소가 바뀌었을 때 Bonjour로 찾는다: 공개 열쇠 앞 16글자가 맞는 맥의 (주소들, 포트)
typedef Discover = Future<(List<String>, int)?> Function(String keyPrefix);

class Link extends ChangeNotifier {
  Link({required this.mac, required this.me, required this.phoneName, this.discover, this.onMacMoved});

  final MacInfo mac;
  final SimpleKeyPair me;
  final String phoneName;
  final Discover? discover;

  /// Bonjour로 찾은 새 주소를 저장하라고
  final void Function(MacInfo)? onMacMoved;

  LinkState state = LinkState.off;
  String? error;
  List<Pane> panes = const [];

  /// 지금 붙은 자리 (끊겼다 다시 붙으면 이 자리에 다시 붙는다)
  String? attached;
  int _rows = 40, _cols = 50;

  final _output = StreamController<Uint8List>.broadcast();
  final _events = StreamController<Map<String, dynamic>>.broadcast();

  /// 붙은 자리의 화면 출력
  Stream<Uint8List> get output => _output.stream;

  /// attached · ended · error
  Stream<Map<String, dynamic>> get events => _events.stream;

  Socket? _sock;
  NoiseCipher? _send, _recv;
  Future<void> _sending = Future.value();
  Future<void> _reading = Future.value();
  Timer? _ping, _retry;
  bool _want = false;
  int _tries = 0;
  DateTime _heard = DateTime.now();

  Pane? pane(String id) => panes.where((p) => p.id == id).firstOrNull;

  /// 붙는다. `code`가 있으면 처음 등록. 실패하면 이유 (맥이 거절했거나 찾지 못했거나).
  /// 등록은 한 번만 해 보고(실패하면 화면에 이유를 보이고 다시 찍게), 등록된 맥은 끊기면 저절로 다시 붙는다.
  Future<String?> start({String? code}) async {
    _want = code == null;
    final err = await _connect(code: code);
    if (err == null) _want = true;
    return err;
  }

  void stop() {
    _want = false;
    _retry?.cancel();
    _drop();
    state = LinkState.off;
    notifyListeners();
  }

  /// 앱이 다시 앞으로 왔다: 끊겼으면 바로 다시 붙는다
  void wake() {
    if (_want && state != LinkState.online && state != LinkState.connecting) {
      _retry?.cancel();
      _connect();
    } else if (_want && state == LinkState.online && DateTime.now().difference(_heard) > const Duration(seconds: 20)) {
      _drop();
      _connect();
    }
  }

  Future<Socket?> _dial() async {
    for (final a in mac.addrs) {
      try {
        return await Socket.connect(a, mac.port, timeout: const Duration(seconds: 3));
      } catch (_) {}
    }
    final found = await discover?.call(mac.key.substring(0, 16));
    if (found == null) return null;
    mac.addrs = found.$1;
    mac.port = found.$2;
    onMacMoved?.call(mac);
    for (final a in mac.addrs) {
      try {
        return await Socket.connect(a, mac.port, timeout: const Duration(seconds: 3));
      } catch (_) {}
    }
    return null;
  }

  Future<String?> _connect({String? code}) async {
    state = LinkState.connecting;
    error = null;
    notifyListeners();
    final sock = await _dial();
    if (sock == null) {
      return _fail(
        '${mac.name}을(를) 찾지 못했어요. 같은 Wi-Fi인지, Skein에서 폰 연결이 켜져 있는지 봐 주세요. '
        '공유 오피스·카페처럼 비밀번호 없는 Wi-Fi는 같은 Wi-Fi여도 기기끼리 못 붙게 막혀 있을 때가 많아요',
      );
    }
    sock.setOption(SocketOption.tcpNoDelay, true);
    _sock = sock;
    final frames = _Frames();
    final reply = Completer<Uint8List>();
    // 악수가 끝나 받을 암호가 생긴 뒤에 차례로 푼다 (답 바로 뒤에 목록이 같이 올 수 있다)
    final ready = Completer<void>();
    _reading = ready.future;
    sock.listen(
      (data) {
        for (final f in frames.add(data)) {
          if (!reply.isCompleted) {
            reply.complete(f);
          } else {
            _reading = _reading.then((_) => _onFrame(sock, f));
          }
        }
      },
      onError: (_) => _lost(sock),
      onDone: () => _lost(sock),
      cancelOnError: true,
    );
    try {
      final hs = Handshake(me, unhex(mac.key));
      final hello = utf8.encode(jsonEncode({'name': phoneName, 'code': ?code}));
      sock.add(_frame(await hs.first(hello)));
      final (payload, send, recv) = await hs.second(await reply.future.timeout(const Duration(seconds: 10)));
      final r = jsonDecode(utf8.decode(payload)) as Map<String, dynamic>;
      if (r['ok'] != true) {
        _want = false;
        _drop();
        return _fail(r['error'] as String? ?? '맥이 받아 주지 않았어요');
      }
      _send = send;
      _recv = recv;
    } catch (e) {
      _drop();
      return _fail(e is TimeoutException ? '맥이 답하지 않아요' : '연결을 맺지 못했어요 ($e)');
    } finally {
      ready.complete();
    }
    state = LinkState.online;
    _tries = 0;
    _heard = DateTime.now();
    _ping?.cancel();
    _ping = Timer.periodic(const Duration(seconds: 15), (_) {
      if (DateTime.now().difference(_heard) > const Duration(seconds: 40)) {
        _lost(sock);
      } else {
        _json({'op': 'ping'});
      }
    });
    notifyListeners();
    if (attached != null) attach(attached!, _rows, _cols);
    return null;
  }

  String _fail(String why) {
    state = LinkState.failed;
    error = why;
    notifyListeners();
    _again();
    return why;
  }

  void _lost(Socket sock) {
    if (_sock != sock) return;
    _drop();
    state = LinkState.connecting;
    notifyListeners();
    _again();
  }

  void _again() {
    if (!_want) return;
    _retry?.cancel();
    _tries++;
    _retry = Timer(Duration(seconds: _tries < 3 ? 1 : (_tries < 6 ? 3 : 10)), () {
      if (_want && state != LinkState.online) _connect();
    });
  }

  void _drop() {
    _ping?.cancel();
    final s = _sock;
    _sock = null;
    _send = _recv = null;
    _sending = Future.value();
    _reading = Future.value();
    s?.destroy();
  }

  Future<void> _onFrame(Socket sock, Uint8List f) async {
    final recv = _recv;
    if (recv == null || _sock != sock) return;
    final Uint8List plain;
    try {
      plain = await recv.decrypt(const [], f);
    } catch (_) {
      return _lost(sock);
    }
    _heard = DateTime.now();
    if (plain.isEmpty) return;
    if (plain[0] == 1) {
      _output.add(Uint8List.sublistView(plain, 1));
      return;
    }
    final m = jsonDecode(utf8.decode(plain)) as Map<String, dynamic>;
    switch (m['t']) {
      case 'panes':
        panes = (m['panes'] as List).map((p) => Pane.fromJson(p as Map<String, dynamic>)).toList();
        notifyListeners();
      case 'attached' || 'ended' || 'error':
        _events.add(m);
    }
  }

  void _json(Map<String, dynamic> v) {
    final send = _send, sock = _sock;
    if (send == null || sock == null) return;
    final plain = utf8.encode(jsonEncode(v));
    _sending = _sending.then((_) async {
      if (_send != send) return;
      final c = await send.encrypt(const [], plain);
      sock.add(_frame(c));
    });
  }

  void attach(String id, int rows, int cols) {
    attached = id;
    _rows = rows;
    _cols = cols;
    _json({'op': 'attach', 'id': id, 'rows': rows, 'cols': cols, 'dark': true});
  }

  void detach() {
    attached = null;
    _json({'op': 'detach'});
  }

  void resize(int rows, int cols) {
    _rows = rows;
    _cols = cols;
    _json({'op': 'resize', 'rows': rows, 'cols': cols});
  }

  /// 키 그대로 (Esc, 화살표 …)
  void input(String data) => _json({'op': 'input', 'data': data});

  /// 글을 넣고 Enter
  void sendText(String text) => _json({'op': 'send', 'text': text});

  /// 허락(true) · 거절(false)
  void answer(bool yes) => _json({'op': 'answer', 'yes': yes});

  @override
  void dispose() {
    stop();
    _output.close();
    _events.close();
    super.dispose();
  }
}

Uint8List _frame(List<int> b) => Uint8List.fromList([b.length >> 8, b.length & 0xff, ...b]);

/// 받은 바이트에서 [길이 2바이트][메시지] 틀을 꺼낸다
class _Frames {
  final _buf = BytesBuilder(copy: false);
  Uint8List _rest = Uint8List(0);

  List<Uint8List> add(List<int> data) {
    _buf.add(_rest);
    _buf.add(data);
    final all = _buf.takeBytes();
    final out = <Uint8List>[];
    var i = 0;
    while (all.length - i >= 2) {
      final n = (all[i] << 8) | all[i + 1];
      if (all.length - i - 2 < n) break;
      out.add(Uint8List.sublistView(all, i + 2, i + 2 + n));
      i += 2 + n;
    }
    _rest = Uint8List.sublistView(all, i);
    return out;
  }
}
