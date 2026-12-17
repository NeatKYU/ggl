// 맥의 브리지와 이어진 줄 하나. 같은 Wi-Fi면 맥에 바로 붙고(QR의 주소들, 안 되면 Bonjour로 찾는다),
// 아니면 중계 서버(office-tauri/relay, 2026-12-17)를 거친다: 같은 Wi-Fi를 먼저 걸어 보고 0.7초 안에 안 되면 중계도 같이 걸어
// 먼저 붙은 쪽을 쓴다. 어느 길이든 Noise로 암호화한 메시지를 주고받는다 (같은 Wi-Fi는 [길이 2바이트][메시지] 틀,
// 중계는 WebSocket 메시지 하나가 메시지 하나). 끊기면 다시 붙고, 보던 자리에도 다시 붙는다.
import 'dart:async';
import 'dart:convert';
import 'dart:io';
import 'dart:typed_data';

import 'package:cryptography/cryptography.dart';
import 'package:flutter/foundation.dart';

import 'chat.dart';
import 'noise.dart';

/// 기본 중계 서버 (맥의 `mobile.rs` DEFAULT_RELAY와 같다). 맥이 QR · 악수 답으로 다른 주소를 알려 주면 그것을 쓴다
const defaultRelay = 'wss://skein-relay.skein-relay.workers.dev';

/// 같은 Wi-Fi로 이만큼 안에 못 붙으면 중계도 같이 걸어 본다
const _relayAfter = Duration(milliseconds: 700);

/// QR로 받은 맥
class MacInfo {
  MacInfo({required this.name, required this.key, required this.addrs, required this.port, this.relay});

  final String name;

  /// 맥 공개 열쇠 (16진수)
  final String key;
  List<String> addrs;
  int port;

  /// 중계 서버: null = 기본(`defaultRelay`), 빈 글 = 맥이 중계를 안 씀
  String? relay;

  Map<String, dynamic> toJson() => {'name': name, 'key': key, 'addrs': addrs, 'port': port, 'relay': ?relay};

  factory MacInfo.fromJson(Map<String, dynamic> j) => MacInfo(
    name: j['name'] as String? ?? 'Mac',
    key: j['key'] as String,
    addrs: (j['addrs'] as List? ?? const []).cast<String>(),
    port: j['port'] as int? ?? 0,
    relay: j['relay'] as String?,
  );

  /// `skein://pair?v=1&n=<맥 이름>&a=<주소,주소>&p=<포트>&k=<공개 열쇠>&c=<한 번 쓰는 코드>&r=<중계 서버>` → (맥, 코드)
  static (MacInfo, String)? parseQr(String text) {
    final uri = Uri.tryParse(text.trim());
    if (uri == null || uri.scheme != 'skein' || uri.host != 'pair') return null;
    final q = uri.queryParameters;
    final key = q['k'] ?? '';
    final port = int.tryParse(q['p'] ?? '') ?? 0;
    final code = q['c'] ?? '';
    if (key.length != 64 || port == 0 || code.isEmpty) return null;
    final addrs = (q['a'] ?? '').split(',').where((a) => a.isNotEmpty).toList();
    return (MacInfo(name: q['n'] ?? 'Mac', key: key, addrs: addrs, port: port, relay: q['r']), code);
  }
}

/// 중계 서버의 방 이름: 맥 공개 열쇠에서 (맥 `relay.rs`의 room과 같다)
Future<String> relayRoom(String macKey) async {
  final h = await Sha256().hash([...utf8.encode('skein-room/1'), ...unhex(macKey)]);
  return hex(h.bytes.sublist(0, 16));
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

  /// 대화 기록을 말풍선으로 읽을 수 있는 에이전트 (맥 채팅 보기와 같다: Claude · Codex)
  bool get chatty => agent && (kind == 'claude' || kind == 'codex');
}

/// 맥이 거절했거나 답하지 않았다 (화면에 그 말을 보인다)
class LinkError implements Exception {
  const LinkError(this.message);
  final String message;

  @override
  String toString() => message;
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

  /// 지금 중계 서버로 붙어 있다 (밖에서)
  bool relayed = false;

  /// 이 맥의 브리지가 아는 것 (악수 답의 `can`: chat · choices · put, 2026-12-17). 예전 맥은 비어 있어서 예전 화면만 쓴다
  Set<String> can = const {};

  /// 맥에서 목록을 한 번이라도 받았다 (받기 전에는 「불러오는 중」, 받았는데 비면 「에이전트가 없어요」)
  bool listed = false;

  /// 지금 붙은 자리 (끊겼다 다시 붙으면 이 자리에 다시 붙는다)
  String? attached;
  int _rows = 40, _cols = 50;

  final _output = StreamController<Uint8List>.broadcast();
  final _events = StreamController<Map<String, dynamic>>.broadcast();

  /// 붙은 자리의 화면 출력
  Stream<Uint8List> get output => _output.stream;

  /// attached · ended · error
  Stream<Map<String, dynamic>> get events => _events.stream;

  _Pipe? _pipe;
  NoiseCipher? _send, _recv;
  Future<void> _sending = Future.value();
  Future<void> _reading = Future.value();
  Timer? _ping, _retry;
  bool _want = false;
  int _tries = 0;
  DateTime _heard = DateTime.now();

  /// 묻고 답을 기다리는 것 (`ask`, 맥이 답에 `q`를 그대로 넣는다)
  int _q = 0;
  final _asks = <int, Completer<Map<String, dynamic>>>{};

  /// 메시지 하나에 안 들어가 조각으로 온 JSON (`PART` … `PART_END`)
  final _parts = BytesBuilder(copy: false);

  /// 마지막으로 맥에 못 닿은 까닭 (`_dial`이 매긴다): 같은 Wi-Fi 쪽, 중계 쪽 (중계를 안 걸어 봤으면 null)
  _Miss _miss = _Miss.notFound;
  _RelayMiss? _relayMiss;

  Pane? pane(String id) => panes.where((p) => p.id == id).firstOrNull;

  /// 붙는다. `code`가 있으면 처음 등록. 실패하면 이유 (맥이 거절했거나 찾지 못했거나).
  /// 등록은 한 번만 해 보고(실패하면 화면에 이유를 보이고 다시 찍게), 등록된 맥은 끊기면 저절로 다시 붙는다.
  /// 다만 아이폰이 로컬 네트워크를 막고 있으면(처음 붙을 때 뜨는 허락 창에 아직 답하지 않았을 때도) 30초 동안 다시 해 본다:
  /// 코드는 맥에 닿지 않아 그대로 쓸 수 있어서, 허락하면 QR을 다시 찍지 않고 이어서 등록한다. 그동안 `waiting`에 안내.
  Future<String?> start({String? code, void Function(String)? waiting}) async {
    _want = code == null;
    var err = await _connect(code: code);
    final until = DateTime.now().add(const Duration(seconds: 30));
    while (err != null && code != null && _miss == _Miss.blocked && DateTime.now().isBefore(until)) {
      waiting?.call('아이폰이 「로컬 네트워크」 허락을 기다려요. 뜬 창에서 「허용」을 누르면 바로 이어서 등록해요');
      await Future<void>.delayed(const Duration(seconds: 1));
      err = await _connect(code: code);
    }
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

  /// 같은 Wi-Fi(맥 주소들)와 중계 서버를 같이 걸어 먼저 붙은 쪽 (같은 Wi-Fi가 0.7초 먼저 시작한다).
  /// 둘 다 안 되면 Bonjour로 맥의 새 주소를 찾아 다시. 못 붙으면 `_miss` · `_relayMiss`에 까닭.
  Future<_Pipe?> _dial() async {
    _miss = _Miss.notFound;
    _relayMiss = null;
    final relay = mac.relay ?? defaultRelay;
    final done = Completer<_Pipe?>();
    var going = 0;
    void race(Future<_Pipe?> f) {
      going++;
      f.then((p) {
        going--;
        if (p != null && !done.isCompleted) {
          done.complete(p);
        } else if (p != null) {
          // 늦게 붙은 쪽은 닫는다
          p.close();
        }
        if (going == 0 && !done.isCompleted) done.complete(null);
      });
    }

    race(_dialLan());
    if (relay.isNotEmpty) {
      race(Future.delayed(_relayAfter, () => done.isCompleted ? null : _dialRelay(relay)));
    }
    final p = await done.future;
    // 로컬 네트워크가 막혀 있으면 Bonjour도 막혀 있다
    if (p != null || _miss == _Miss.blocked) return p;
    final found = await discover?.call(mac.key.substring(0, 16));
    if (found == null) return null;
    mac.addrs = found.$1;
    mac.port = found.$2;
    onMacMoved?.call(mac);
    return _dialLan();
  }

  Future<_Pipe?> _dialLan() async {
    for (final a in mac.addrs) {
      final s = await _knock(a);
      if (s != null) return _TcpPipe(s);
    }
    return null;
  }

  /// 중계 서버의 이 맥 방에 폰으로 붙는다. 맥이 거기 있으면 (서버의 ok) 줄을 돌려준다.
  Future<_Pipe?> _dialRelay(String url) async {
    _RelayPipe? p;
    try {
      final room = await relayRoom(mac.key);
      final ws = await WebSocket.connect('$url/v1/$room?side=phone').timeout(const Duration(seconds: 8));
      ws.pingInterval = const Duration(seconds: 20);
      p = _RelayPipe(ws);
      switch (await p.first.timeout(const Duration(seconds: 5))) {
        case 'ok':
          return p;
        case 'nomac':
          _relayMiss = _RelayMiss.noMac;
        case 'full':
          _relayMiss = _RelayMiss.full;
        default:
          _relayMiss = _RelayMiss.offline;
      }
    } catch (_) {
      _relayMiss = _RelayMiss.offline;
    }
    p?.close();
    return null;
  }

  Future<Socket?> _knock(String addr) async {
    final t = DateTime.now();
    try {
      return await Socket.connect(addr, mac.port, timeout: const Duration(seconds: 3));
    } on SocketException catch (e) {
      final code = e.osError?.errorCode;
      if (code == 61 || code == 111) {
        // ECONNREFUSED (iOS 61, 안드로이드 111): 맥까지는 닿았는데 그 포트에서 아무도 안 기다린다
        _miss = _Miss.refused;
      } else if (Platform.isIOS &&
          (code == 65 || code == 51 || code == 50) &&
          DateTime.now().difference(t) < const Duration(seconds: 1) &&
          _miss != _Miss.refused) {
        // 아이폰이 로컬 네트워크를 막으면 같은 Wi-Fi 주소에도 곧바로 No route to host (65)·Network is unreachable (51)가 난다.
        // 정말 다른 네트워크면 주소를 찾느라 몇 초 걸린다
        _miss = _Miss.blocked;
      }
    } catch (_) {}
    return null;
  }

  Future<String?> _connect({String? code}) async {
    state = LinkState.connecting;
    error = null;
    notifyListeners();
    final pipe = await _dial();
    if (pipe == null) return _fail(_why());
    _pipe = pipe;
    relayed = pipe.relayed;
    final reply = Completer<Uint8List>();
    // 악수가 끝나 받을 암호가 생긴 뒤에 차례로 푼다 (답 바로 뒤에 목록이 같이 올 수 있다)
    final ready = Completer<void>();
    _reading = ready.future;
    pipe.messages.listen((f) {
      if (!reply.isCompleted) {
        reply.complete(f);
      } else {
        _reading = _reading.then((_) => _onFrame(pipe, f));
      }
    }, onDone: () => _lost(pipe));
    try {
      final hs = Handshake(me, unhex(mac.key));
      final hello = utf8.encode(jsonEncode({'name': phoneName, 'code': ?code}));
      pipe.send(await hs.first(hello));
      final (payload, send, recv) = await hs.second(await reply.future.timeout(const Duration(seconds: 10)));
      final r = jsonDecode(utf8.decode(payload)) as Map<String, dynamic>;
      if (r['ok'] != true) {
        _want = false;
        _drop();
        return _fail(r['error'] as String? ?? '맥이 받아 주지 않았어요');
      }
      can = (r['can'] as List? ?? const []).whereType<String>().toSet();
      // 맥이 쓰는 중계 서버를 기억한다 (null = 맥이 중계를 안 씀)
      if (r.containsKey('relay')) {
        final relay = r['relay'] as String? ?? '';
        if (relay != (mac.relay ?? defaultRelay)) {
          mac.relay = relay;
          onMacMoved?.call(mac);
        }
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
        _lost(pipe);
      } else {
        _json({'op': 'ping'});
      }
    });
    notifyListeners();
    if (attached != null) attach(attached!, _rows, _cols);
    return null;
  }

  /// 맥에 못 닿은 까닭을 사람 말로. 맥까지는 닿은 쪽(같은 Wi-Fi에서 거절, 중계에 맥이 없음)을 먼저 말한다.
  String _why() {
    if (_miss == _Miss.refused) {
      return '맥(${mac.name})은 찾았는데 Skein이 받지 않아요. 맥에서 Skein이 켜져 있는지, 설정 › 폰 연결이 켜져 있는지 봐 주세요';
    }
    switch (_relayMiss) {
      case _RelayMiss.noMac:
        return '맥(${mac.name})이 연결을 기다리고 있지 않아요. 맥에서 Skein이 켜져 있는지, 설정 › 폰 연결이 켜져 있는지, '
            '맥이 잠자기 중은 아닌지 봐 주세요';
      case _RelayMiss.full:
        return '오늘 중계 서버로 넘길 수 있는 양을 다 썼어요. 맥과 같은 Wi-Fi에서는 그대로 붙어요';
      case _RelayMiss.offline when _miss != _Miss.blocked:
        return '맥(${mac.name})을 찾지 못했어요. 폰이 인터넷에 연결돼 있는지 봐 주세요';
      default:
    }
    return switch (_miss) {
      _Miss.blocked =>
        '아이폰이 로컬 네트워크를 막고 있어서 맥에 붙지 못했어요. 처음이면 뜬 창에서 「허용」을 눌러 주세요. '
            '전에 막았다면 설정 › 개인정보 보호 및 보안 › 로컬 네트워크에서 Skein을 켜 주세요',
      _ =>
        '맥(${mac.name})을 찾지 못했어요. 같은 Wi-Fi인지, Skein에서 폰 연결이 켜져 있는지 봐 주세요. '
            '공유 오피스·카페처럼 비밀번호 없는 Wi-Fi는 같은 Wi-Fi여도 기기끼리 못 붙게 막혀 있을 때가 많아요',
    };
  }

  String _fail(String why) {
    state = LinkState.failed;
    error = why;
    notifyListeners();
    _again();
    return why;
  }

  void _lost(_Pipe pipe) {
    if (_pipe != pipe) return;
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
    final p = _pipe;
    _pipe = null;
    _send = _recv = null;
    _sending = Future.value();
    _reading = Future.value();
    _parts.clear();
    final asks = _asks.values.toList();
    _asks.clear();
    for (final a in asks) {
      a.completeError(const LinkError('맥과 연결이 끊겼어요'));
    }
    p?.close();
  }

  Future<void> _onFrame(_Pipe pipe, Uint8List f) async {
    final recv = _recv;
    if (recv == null || _pipe != pipe) return;
    final Uint8List plain;
    try {
      plain = await recv.decrypt(const [], f);
    } catch (_) {
      return _lost(pipe);
    }
    _heard = DateTime.now();
    take(plain);
  }

  /// 푼 메시지 하나: 첫 바이트 1 = 화면 출력, 2 · 3 = 큰 JSON 조각, `{` = JSON (시험은 여기에 바로 넣는다)
  @visibleForTesting
  void take(Uint8List plain) {
    if (plain.isEmpty) return;
    if (plain[0] == 1) {
      _output.add(Uint8List.sublistView(plain, 1));
      return;
    }
    // 큰 JSON(채팅 줄)의 조각: 마지막 조각(3)까지 이어 붙인다
    if (plain[0] == 2) {
      _parts.add(Uint8List.sublistView(plain, 1));
      return;
    }
    final Uint8List text;
    if (plain[0] == 3) {
      _parts.add(Uint8List.sublistView(plain, 1));
      text = _parts.takeBytes();
    } else {
      text = plain;
    }
    final Map<String, dynamic> m;
    try {
      m = jsonDecode(utf8.decode(text)) as Map<String, dynamic>;
    } catch (_) {
      return;
    }
    final q = m['q'];
    if (q is int) {
      _asks.remove(q)?.complete(m);
      return;
    }
    switch (m['t']) {
      case 'panes':
        panes = (m['panes'] as List).map((p) => Pane.fromJson(p as Map<String, dynamic>)).toList();
        listed = true;
        notifyListeners();
      case 'attached' || 'ended' || 'error':
        _events.add(m);
    }
  }

  void _json(Map<String, dynamic> v) {
    final send = _send, pipe = _pipe;
    if (send == null || pipe == null) return;
    final plain = utf8.encode(jsonEncode(v));
    _sending = _sending.then((_) async {
      if (_send != send) return;
      final c = await send.encrypt(const [], plain);
      pipe.send(c);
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

  // ── 붙지 않고 묻는 것 (2026-12-17 폰 점검, 맥이 `can`으로 알린 것만) ──

  /// 맥에 묻고 답을 기다린다 (`q`로 짝짓는다). 끊겨 있거나 `wait` 안에 답이 없거나 맥이 거절하면 `LinkError`
  Future<Map<String, dynamic>> ask(Map<String, dynamic> op, {Duration wait = const Duration(seconds: 15)}) async {
    if (_send == null) throw const LinkError('맥과 연결돼 있지 않아요');
    final q = ++_q;
    final c = Completer<Map<String, dynamic>>();
    _asks[q] = c;
    _json({...op, 'q': q});
    final r = await c.future.timeout(
      wait,
      onTimeout: () {
        _asks.remove(q);
        throw const LinkError('맥이 답하지 않아요');
      },
    );
    final err = r['error'];
    if (err is String && err.isNotEmpty) throw LinkError(err);
    return r;
  }

  /// 대화 기록의 말풍선 줄: 가진 줄 수(`have`) 뒤 (맥 채팅 보기의 `agent_chat`과 같다)
  Future<ChatPage> chat(String id, {required int have, required int epoch}) async {
    final r = await ask({'op': 'chat', 'id': id, 'have': have, 'epoch': epoch});
    return ChatPage.fromJson(r['chat'] as Map<String, dynamic>? ?? const {});
  }

  /// 앞 대화 더 보기: 기록의 `before` 바이트 앞
  Future<ChatPage> older(String id, int before) async {
    final r = await ask({'op': 'older', 'id': id, 'before': before});
    return ChatPage.fromJson(r['older'] as Map<String, dynamic>? ?? const {});
  }

  /// 에이전트에게 보낸다 (붙지 않고, 사진 경로는 글보다 먼저 따로 붙여 넣는다)
  Future<void> say(String id, String text, {List<String> files = const []}) =>
      ask({'op': 'say', 'id': id, 'text': text, 'files': files});

  /// 하던 일 멈추기 (Esc)
  Future<void> interrupt(String id) => ask({'op': 'stop', 'id': id});

  /// 허락 · 고르기 창의 보기와 기다리는 도구
  Future<(List<Choice>, ChatTool?)> choices(String id) async {
    final r = await ask({'op': 'choices', 'id': id});
    final list = (r['choices'] as List? ?? const []).map((c) => Choice.fromJson(c as Map<String, dynamic>)).toList();
    final tool = r['tool'] is Map<String, dynamic> ? ChatTool.fromJson(r['tool'] as Map<String, dynamic>) : null;
    return (list, tool);
  }

  /// 보기 하나를 고른다 (화면이 바뀌었으면 맥이 거절한다)
  Future<void> pick(String id, Choice c) => ask({'op': 'pick', 'id': id, 'n': c.n, 'text': c.text});

  /// 거절 (Esc)
  Future<void> refuse(String id) => ask({'op': 'refuse', 'id': id});

  /// 사진 하나를 맥에 보낸다 (45KB 조각, 답을 기다리지 않고 넷까지 먼저 보낸다). 맥에 둔 파일 경로
  Future<String> put(String name, Uint8List bytes, {void Function(double done)? progress}) async {
    const size = 45000;
    final n = bytes.isEmpty ? 1 : (bytes.length + size - 1) ~/ size;
    final going = <Future<Map<String, dynamic>>>[];
    String? path;
    for (var i = 0; i < n; i++) {
      final part = Uint8List.sublistView(
        bytes,
        i * size,
        (i + 1) * size > bytes.length ? bytes.length : (i + 1) * size,
      );
      final answer = ask({
        'op': 'put',
        'seq': i,
        'name': ?(i == 0 ? name : null),
        'data': base64Encode(part),
        'last': i == n - 1,
      }, wait: const Duration(seconds: 30));
      // 앞 조각을 기다리는 동안 끊기면 뒤 조각들도 오류로 끝난다: 「처리 안 한 오류」로 새지 않게 (기다릴 때는 그대로 받는다,
      // 앞 조각에서 그만두면 남은 답은 버린다)
      answer.ignore();
      going.add(answer);
      if (going.length >= 4) {
        final r = await going.removeAt(0);
        path = r['path'] as String? ?? path;
        progress?.call((i - going.length + 1) / n);
      }
    }
    while (going.isNotEmpty) {
      final r = await going.removeAt(0);
      path = r['path'] as String? ?? path;
      progress?.call((n - going.length) / n);
    }
    if (path == null) throw const LinkError('맥이 사진을 받지 못했어요');
    return path;
  }

  @override
  void dispose() {
    stop();
    _output.close();
    _events.close();
    super.dispose();
  }
}

Uint8List _frame(List<int> b) => Uint8List.fromList([b.length >> 8, b.length & 0xff, ...b]);

/// 맥과 이어진 줄 하나: 같은 Wi-Fi의 TCP 또는 중계 서버의 WebSocket. Noise 메시지를 하나씩 주고받는다.
abstract class _Pipe {
  /// 받은 메시지들 (끊기면 끝난다)
  Stream<Uint8List> get messages;
  void send(List<int> msg);
  void close();
  bool get relayed;
}

/// 같은 Wi-Fi: [길이 2바이트][메시지] 틀
class _TcpPipe implements _Pipe {
  _TcpPipe(this._sock) {
    _sock.setOption(SocketOption.tcpNoDelay, true);
    final frames = _Frames();
    _sock.listen(
      (data) {
        // 닫은 뒤에도 이미 받은 것이 올 수 있다
        if (!_in.isClosed) frames.add(data).forEach(_in.add);
      },
      onError: (_) => _end(),
      onDone: _end,
      cancelOnError: true,
    );
  }

  final Socket _sock;
  final _in = StreamController<Uint8List>();

  void _end() {
    if (!_in.isClosed) _in.close();
  }

  @override
  Stream<Uint8List> get messages => _in.stream;

  @override
  void send(List<int> msg) => _sock.add(_frame(msg));

  @override
  void close() {
    _sock.destroy();
    _end();
  }

  @override
  bool get relayed => false;
}

/// 중계 서버: 바이너리 메시지 하나 = Noise 메시지 하나. 글 메시지는 서버의 알림 (relay/src/index.js 맨 위):
/// 처음 하나(`first`)는 ok · nomac · full, 그 뒤 bye · full이 오면 서버가 곧 닫으니 스스로 닫는다.
class _RelayPipe implements _Pipe {
  _RelayPipe(this._ws) {
    _ws.listen(
      (m) {
        if (m is String) return _note(m);
        // 닫은 뒤에도 이미 받은 것이 올 수 있다
        if (!_in.isClosed) _in.add(m is Uint8List ? m : Uint8List.fromList(m as List<int>));
      },
      onError: (_) => _end(),
      onDone: _end,
      cancelOnError: true,
    );
  }

  final WebSocket _ws;
  final _in = StreamController<Uint8List>();
  final _first = Completer<String>();

  Future<String> get first => _first.future;

  void _note(String text) {
    String? t;
    try {
      t = (jsonDecode(text) as Map<String, dynamic>)['t'] as String?;
    } catch (_) {}
    if (!_first.isCompleted) {
      _first.complete(t ?? '');
    } else if (t == 'bye' || t == 'full') {
      close();
    }
  }

  void _end() {
    if (!_first.isCompleted) _first.complete('');
    if (!_in.isClosed) _in.close();
  }

  @override
  Stream<Uint8List> get messages => _in.stream;

  @override
  void send(List<int> msg) => _ws.add(msg is Uint8List ? msg : Uint8List.fromList(msg));

  @override
  void close() {
    _ws.close(1000).catchError((_) {});
    _end();
  }

  @override
  bool get relayed => true;
}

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

/// 중계 서버로 못 붙은 까닭
enum _RelayMiss {
  /// 서버는 있는데 맥이 안 붙어 있음 (Skein이나 폰 연결이 꺼짐, 맥이 잠듦)
  noMac,

  /// 그 방이 오늘 쓸 양을 다 씀
  full,

  /// 서버에 못 닿음 (인터넷이 없거나 주소가 틀림)
  offline,
}

/// 같은 Wi-Fi로 맥에 못 닿은 까닭
enum _Miss {
  /// 주소로도 Bonjour로도 못 찾음 (다른 Wi-Fi, 맥이 꺼짐, 기기끼리 막힌 Wi-Fi)
  notFound,

  /// 맥까지는 닿았는데 그 포트에서 Skein이 기다리지 않음 (Skein이 꺼졌거나 폰 연결을 껐다)
  refused,

  /// 아이폰이 로컬 네트워크를 막음 (허락 창에 아직 답하지 않았거나 거절했다)
  blocked,
}
