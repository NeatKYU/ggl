// 자리 하나의 화면. 에이전트(Claude · Codex)는 대화 보기(chat.dart, 맥 채팅 보기와 같은 말풍선)와 터미널을 머리의 단추로 오간다
// (2026-12-17 폰 점검 MP1. 고른 쪽을 기억하고 처음은 대화. 맥이 `chat`을 모르면(예전 Skein) 터미널만).
// 터미널은 맥 키퍼에 붙어 화면을 받는다: 폰 크기로 자리 크기를 바꾸고, 나가거나 대화로 바꾸면 떨어진다(맥 Skein 화면이 제 크기로 돌아간다).
// 터미널은 보기만 한다 (폰 자판으로 터미널에 바로 치지 않는다: 한글 조합이 깨진다). 글은 아래 입력칸에 다 쓴 뒤 보내고
// (에이전트는 맥 채팅 보기와 같은 `say`: 사진도 같이, MP3), 허락을 기다리면 그 창의 보기를 단추로 (MD4). 키 줄 Esc · ↑ · ↓ · Enter는 터미널에서만.
import 'dart:async';
import 'dart:convert';

import 'package:flutter/foundation.dart';
import 'package:flutter/material.dart';
import 'package:image_picker/image_picker.dart';
import 'package:shared_preferences/shared_preferences.dart';
import 'package:xterm/xterm.dart';

import 'chat.dart';
import 'link.dart';
import 'theme.dart';

/// 에이전트 화면을 대화로 볼지 터미널로 볼지 (shared_preferences, 'chat' | 'term')
const _viewKey = 'agent_view';

/// 한 번에 보낼 수 있는 사진
const _maxPhotos = 4;

class AgentPage extends StatefulWidget {
  const AgentPage({super.key, required this.link, required this.id});
  final Link link;
  final String id;

  @override
  State<AgentPage> createState() => _AgentPageState();
}

class _AgentPageState extends State<AgentPage> {
  final input = TextEditingController();
  final focus = FocusNode();
  final sent = ValueNotifier<Sent?>(null);

  /// 대화로 본다 (기억한 값을 읽기 전엔 null)
  bool? _chatPref;

  /// 터미널이 알린 끝남 · 오류
  String? _ended;

  /// 마지막으로 본 자리 (끝나서 목록에서 빠져도 머리를 그린다)
  Pane? _last;
  String _status = '';
  String? _error;
  bool _sending = false;

  /// 보낼 사진 (고르면 바로 맥에 올린다, 한 번에 하나씩)
  final photos = <_Photo>[];
  Future<void> _uploads = Future.value();

  /// 허락 카드: 그 창의 보기와 기다리는 도구 (허락을 기다리는 동안 1.5초마다)
  List<Choice> _choices = const [];
  ChatTool? _tool;
  bool _choicesRead = false, _answering = false, _talkNext = false;
  Timer? _choiceTimer;

  Link get link => widget.link;

  @override
  void initState() {
    super.initState();
    SharedPreferences.getInstance().then((p) {
      if (mounted) setState(() => _chatPref = p.getString(_viewKey) != 'term');
    });
    link.addListener(_changed);
    _changed();
  }

  @override
  void dispose() {
    link.removeListener(_changed);
    _choiceTimer?.cancel();
    input.dispose();
    focus.dispose();
    sent.dispose();
    super.dispose();
  }

  /// 대화 보기를 쓸 수 있는 에이전트 (맥이 `chat`을 알고, 지금 Claude · Codex가 떠 있다)
  bool get _chatty => (_last?.chatty ?? false) && link.can.contains('chat');
  bool get _chatView => _chatty && (_chatPref ?? true);

  /// 자리가 끝났다: 터미널이 알렸거나, 목록에서 빠졌다
  bool get _gone => _ended != null || (link.state == LinkState.online && link.listed && link.pane(widget.id) == null);

  void _changed() {
    final p = link.pane(widget.id);
    if (p != null) _last = p;
    final s = p?.status ?? '';
    if (s == _status) return;
    final was = _status;
    _status = s;
    _choiceTimer?.cancel();
    _choices = const [];
    _tool = null;
    _choicesRead = false;
    if (s == 'blocked' && (p?.agent ?? false) && link.can.contains('choices')) {
      _readChoices();
      _choiceTimer = Timer.periodic(const Duration(milliseconds: 1500), (_) => _readChoices());
    }
    // 「거절」 뒤: 허락 기다림이 풀리면 입력칸으로
    if (was == 'blocked' && s != 'blocked' && _talkNext) {
      _talkNext = false;
      focus.requestFocus();
    }
  }

  Future<void> _readChoices() async {
    try {
      final (c, t) = await link.choices(widget.id);
      if (!mounted || _status != 'blocked') return;
      final changed = !_choicesRead || !listEquals(c, _choices) || t?.name != _tool?.name || t?.target != _tool?.target;
      if (changed) {
        setState(() {
          _choices = c;
          _tool = t ?? _tool;
          _choicesRead = true;
        });
      }
    } on LinkError {
      if (mounted && !_choicesRead) setState(() => _choicesRead = true);
    }
  }

  Future<void> _answer(Choice? c) async {
    if (_answering) return;
    setState(() {
      _answering = true;
      _error = null;
    });
    try {
      if (c == null) {
        await link.refuse(widget.id);
        _talkNext = true;
      } else {
        await link.pick(widget.id, c);
      }
      if (mounted) setState(() => _choices = const []);
    } on LinkError catch (e) {
      if (mounted) setState(() => _error = e.message);
      _readChoices();
    } finally {
      if (mounted) setState(() => _answering = false);
    }
  }

  void _setView(bool chat) {
    setState(() => _chatPref = chat);
    SharedPreferences.getInstance().then((p) => p.setString(_viewKey, chat ? 'chat' : 'term'));
  }

  bool get _photosBusy => photos.any((p) => p.path == null && p.error == null);

  Future<void> _send() async {
    final text = input.text.trim();
    final ready = [for (final p in photos) ?p.path];
    if ((text.isEmpty && ready.isEmpty) || _sending || _photosBusy) return;
    if (!_chatty) {
      link.sendText(text);
      input.clear();
      return;
    }
    setState(() {
      _sending = true;
      _error = null;
    });
    try {
      await link.say(widget.id, text, files: ready);
      input.clear();
      if (_chatView) sent.value = Sent(text, ready.length);
      if (mounted) setState(() => photos.clear());
    } on LinkError catch (e) {
      if (mounted) setState(() => _error = e.message);
    } finally {
      if (mounted) setState(() => _sending = false);
    }
  }

  Future<void> _stop() async {
    try {
      await link.interrupt(widget.id);
    } on LinkError catch (e) {
      if (mounted) setState(() => _error = e.message);
    }
  }

  Future<void> _pick() async {
    final room = _maxPhotos - photos.length;
    if (room <= 0) return;
    final picker = ImagePicker();
    final List<XFile> got;
    try {
      // 2000px 안으로 줄여 JPEG(HEIC는 JPEG로 바뀐다) · PNG(스크린숏)로 받는다
      if (room == 1) {
        final one = await picker.pickImage(
          source: ImageSource.gallery,
          maxWidth: 2000,
          maxHeight: 2000,
          imageQuality: 85,
          requestFullMetadata: false,
        );
        got = [?one];
      } else {
        got = await picker.pickMultiImage(
          maxWidth: 2000,
          maxHeight: 2000,
          imageQuality: 85,
          limit: room,
          requestFullMetadata: false,
        );
      }
    } catch (e) {
      if (mounted) setState(() => _error = '사진을 고르지 못했어요');
      return;
    }
    for (final x in got.take(room)) {
      final p = _Photo(x.name);
      setState(() => photos.add(p));
      _uploads = _uploads.then((_) => _upload(p, x));
    }
  }

  /// 맥에 올린다 (맥은 한 번에 사진 하나를 받아서 차례로)
  Future<void> _upload(_Photo p, XFile x) async {
    if (!photos.contains(p)) return;
    try {
      final bytes = await x.readAsBytes();
      if (mounted) setState(() => p.bytes = bytes);
      final path = await link.put(
        x.name,
        bytes,
        progress: (d) {
          if (mounted) setState(() => p.progress = d);
        },
      );
      if (mounted) setState(() => p.path = path);
    } on LinkError catch (e) {
      if (mounted) setState(() => p.error = e.message);
    } catch (_) {
      if (mounted) setState(() => p.error = '사진을 읽지 못했어요');
    }
  }

  @override
  Widget build(BuildContext context) {
    return ListenableBuilder(
      listenable: link,
      builder: (context, _) {
        final p = link.pane(widget.id) ?? _last;
        final online = link.state == LinkState.online;
        final gone = _gone;
        final blocked = !gone && p?.status == 'blocked' && (p?.agent ?? false);
        final chat = _chatView;
        return Scaffold(
          appBar: AppBar(
            titleSpacing: 0,
            title: Row(
              children: [
                if (p != null && p.agent && !gone)
                  Face(kind: p.kind, status: p.status, size: 28)
                else if (p != null && p.agent)
                  Face(kind: p.kind, status: 'unknown', size: 28)
                else
                  const ShellMark(size: 28),
                const SizedBox(width: 10),
                Expanded(
                  child: Column(
                    crossAxisAlignment: CrossAxisAlignment.start,
                    children: [
                      Text(
                        p?.name ?? '자리',
                        maxLines: 1,
                        overflow: TextOverflow.ellipsis,
                        style: const TextStyle(fontSize: 17, fontWeight: FontWeight.w600),
                      ),
                      const SizedBox(height: 1),
                      Text(
                        !online ? '맥과 연결하는 중…' : ((p?.agent ?? false) ? p!.folder : '터미널'),
                        maxLines: 1,
                        overflow: TextOverflow.ellipsis,
                        style: const TextStyle(fontSize: 12, color: C.muted),
                      ),
                    ],
                  ),
                ),
              ],
            ),
            actions: [
              if (_chatty && _chatPref != null && !gone)
                IconButton(
                  onPressed: () => _setView(!chat),
                  tooltip: chat ? '터미널로 보기' : '대화로 보기',
                  icon: Icon(chat ? Icons.terminal : Icons.chat_bubble_outline, size: 21),
                ),
            ],
          ),
          body: SafeArea(
            top: false,
            child: Column(
              children: [
                if (gone)
                  Container(
                    width: double.infinity,
                    color: C.surface2,
                    padding: const EdgeInsets.symmetric(horizontal: 16, vertical: 10),
                    child: Text(_ended ?? '이 자리가 끝났어요', style: const TextStyle(color: C.text2)),
                  ),
                Expanded(
                  child: AnimatedOpacity(
                    opacity: online ? 1 : .5,
                    duration: const Duration(milliseconds: 200),
                    child: _chatPref == null || p == null
                        ? const ColoredBox(color: C.bg)
                        : chat
                        ? ChatFeed(key: const ValueKey('chat'), link: link, pane: p, sent: sent, closed: gone)
                        : _TermView(
                            key: const ValueKey('term'),
                            link: link,
                            id: widget.id,
                            onEnded: (why) {
                              if (mounted && why != _ended) setState(() => _ended = why);
                            },
                          ),
                  ),
                ),
                if (blocked) _askCard(chat),
                if (_error != null)
                  Container(
                    width: double.infinity,
                    color: C.surface,
                    padding: const EdgeInsets.fromLTRB(16, 8, 8, 8),
                    child: Row(
                      children: [
                        Expanded(
                          child: Text(_error!, style: const TextStyle(color: C.ask, fontSize: 13, height: 1.35)),
                        ),
                        IconButton(
                          onPressed: () => setState(() => _error = null),
                          icon: const Icon(Icons.close, size: 18, color: C.muted),
                          tooltip: '닫기',
                        ),
                      ],
                    ),
                  ),
                if (gone)
                  // 끝난 자리: 키 · 입력칸 대신 목록으로 (MD7)
                  Padding(
                    padding: const EdgeInsets.fromLTRB(16, 10, 16, 10),
                    child: SizedBox(
                      width: double.infinity,
                      height: 48,
                      child: OutlinedButton(
                        onPressed: () => Navigator.of(context).maybePop(),
                        style: _outlined(),
                        child: const Text('목록으로', style: TextStyle(fontSize: 15)),
                      ),
                    ),
                  )
                else ...[
                  if (!chat) _Keys(onKey: online ? link.input : null),
                  _composer(p, online: online, blocked: blocked, chat: chat),
                ],
              ],
            ),
          ),
        );
      },
    );
  }

  /// 허락을 기다려요: 무엇을 허락하는지 한 줄 + 그 창의 보기 (MD4). 보기를 못 읽으면(예전 맥 · 다른 창) 터미널에서는
  /// 허락 = Enter, 거절 = Esc, 대화 보기에서는 「터미널에서 답하기」
  Widget _askCard(bool chat) {
    final tool = _tool;
    final can = link.can.contains('choices');
    final List<Widget> buttons;
    if (can && !_choicesRead) {
      buttons = const [
        Padding(
          padding: EdgeInsets.symmetric(vertical: 12),
          child: Center(
            child: SizedBox(width: 18, height: 18, child: CircularProgressIndicator(strokeWidth: 2, color: C.muted)),
          ),
        ),
      ];
    } else if (_choices.isNotEmpty) {
      buttons = [
        for (final c in _choices)
          () {
            final (label, kind) = choiceLabel(c);
            final child = Text(label, textAlign: TextAlign.center, maxLines: 2, overflow: TextOverflow.ellipsis);
            final go = _answering ? null : () => _answer(kind == 'no' ? null : c);
            return kind == 'yes'
                ? FilledButton(onPressed: go, style: _filled(), child: child)
                : OutlinedButton(onPressed: go, style: _outlined(), child: child);
          }(),
      ];
    } else if (chat) {
      // 대화 보기는 터미널에 붙어 있지 않아 Enter · Esc(`answer`)가 갈 곳이 없다: 맥 채팅 보기처럼 터미널에서 답한다
      buttons = [FilledButton(onPressed: () => _setView(false), style: _filled(), child: const Text('터미널에서 답하기'))];
    } else {
      buttons = [
        FilledButton(onPressed: () => link.answer(true), style: _filled(), child: const Text('허락')),
        OutlinedButton(onPressed: () => link.answer(false), style: _outlined(), child: const Text('거절')),
      ];
    }
    // 보기 단추가 있을 때만 머리에 「터미널 보기」 (없으면 단추가 그 일을 한다)
    final peek = chat && _choices.isNotEmpty;
    return Container(
      width: double.infinity,
      color: C.ask.withValues(alpha: .1),
      padding: const EdgeInsets.fromLTRB(16, 8, 16, 12),
      child: Column(
        crossAxisAlignment: CrossAxisAlignment.start,
        children: [
          Row(
            children: [
              const Expanded(
                child: Text(
                  '허락을 기다려요',
                  style: TextStyle(color: C.ask, fontWeight: FontWeight.w600),
                ),
              ),
              if (peek)
                TextButton(
                  onPressed: () => _setView(false),
                  style: TextButton.styleFrom(foregroundColor: C.text2, visualDensity: VisualDensity.compact),
                  child: const Text('터미널 보기', style: TextStyle(fontSize: 13)),
                ),
            ],
          ),
          if (tool != null)
            Padding(
              padding: const EdgeInsets.only(bottom: 2),
              child: Text(
                tool.target.isEmpty ? tool.name : '${tool.name} · ${tool.target}',
                maxLines: 3,
                overflow: TextOverflow.ellipsis,
                style: const TextStyle(color: C.text2, fontFamily: 'D2Coding', fontSize: 13, height: 1.4),
              ),
            ),
          const SizedBox(height: 8),
          if (buttons.length <= 3)
            Row(
              children: [
                for (var i = 0; i < buttons.length; i++) ...[
                  if (i > 0) const SizedBox(width: 8),
                  Expanded(child: buttons[i]),
                ],
              ],
            )
          else
            // 보기가 넷 이상이면 두 개씩
            LayoutBuilder(
              builder: (_, box) => Wrap(
                spacing: 8,
                runSpacing: 8,
                children: [for (final b in buttons) SizedBox(width: (box.maxWidth - 8) / 2, child: b)],
              ),
            ),
        ],
      ),
    );
  }

  Widget _composer(Pane? p, {required bool online, required bool blocked, required bool chat}) {
    final agent = p?.agent ?? false;
    // 에이전트가 허락을 기다리는 동안은 보내지 않는다 (보낸 Enter가 고르는 창의 보기를 고른다)
    final locked = blocked && _chatty;
    final who = p?.kind == 'codex' ? 'Codex' : 'Claude';
    final hint = locked
        ? '허락 · 거절 뒤에 보낼 수 있어요'
        : _chatty
        ? '$who에게 보내기'
        : (agent ? '에이전트에게 보낼 글' : '보낼 명령');
    final canPhoto = _chatty && link.can.contains('put');
    return Column(
      mainAxisSize: MainAxisSize.min,
      children: [
        if (photos.isNotEmpty)
          SizedBox(
            height: 68,
            child: ListView(
              scrollDirection: Axis.horizontal,
              padding: const EdgeInsets.fromLTRB(12, 10, 12, 0),
              children: [
                for (final ph in photos) _PhotoChip(photo: ph, onRemove: () => setState(() => photos.remove(ph))),
              ],
            ),
          ),
        Padding(
          padding: EdgeInsets.fromLTRB(canPhoto ? 2 : 12, 8, 8, 8),
          child: Row(
            children: [
              if (canPhoto)
                IconButton(
                  onPressed: online && !locked && photos.length < _maxPhotos ? _pick : null,
                  icon: const Icon(Icons.add_photo_alternate_outlined),
                  color: C.text2,
                  tooltip: '사진 보내기',
                ),
              Expanded(
                child: TextField(
                  controller: input,
                  focusNode: focus,
                  enabled: !locked,
                  minLines: 1,
                  maxLines: 4,
                  textInputAction: TextInputAction.send,
                  onSubmitted: (_) => _send(),
                  style: const TextStyle(color: C.text, fontSize: 15),
                  decoration: InputDecoration(hintText: hint),
                ),
              ),
              if (chat && p?.status == 'working')
                IconButton(
                  onPressed: online ? _stop : null,
                  icon: const Icon(Icons.stop_circle_outlined),
                  color: C.text2,
                  tooltip: '멈추기',
                ),
              // 보낼 것이 있을 때만 주황 (MF3)
              ListenableBuilder(
                listenable: input,
                builder: (_, _) {
                  final ready = input.text.trim().isNotEmpty || photos.any((x) => x.path != null);
                  final go = online && ready && !locked && !_sending && !_photosBusy;
                  return IconButton(
                    onPressed: go ? _send : null,
                    icon: _sending
                        ? const SizedBox(width: 20, height: 20, child: CircularProgressIndicator(strokeWidth: 2))
                        : const Icon(Icons.send_rounded),
                    color: C.brand,
                    disabledColor: C.muted,
                    iconSize: 24,
                    tooltip: '보내기',
                  );
                },
              ),
            ],
          ),
        ),
      ],
    );
  }
}

ButtonStyle _filled() => FilledButton.styleFrom(
  minimumSize: const Size(0, 44),
  padding: const EdgeInsets.symmetric(horizontal: 10),
  shape: RoundedRectangleBorder(borderRadius: BorderRadius.circular(10)),
);

ButtonStyle _outlined() => OutlinedButton.styleFrom(
  foregroundColor: C.text,
  side: const BorderSide(color: C.line),
  minimumSize: const Size(0, 44),
  padding: const EdgeInsets.symmetric(horizontal: 10),
  shape: RoundedRectangleBorder(borderRadius: BorderRadius.circular(10)),
);

/// 보낼 사진 하나: 맥에 올리는 중 · 올림(맥에 둔 경로) · 못 올림
class _Photo {
  _Photo(this.name);
  final String name;
  Uint8List? bytes;
  double progress = 0;
  String? path;
  String? error;
}

class _PhotoChip extends StatelessWidget {
  const _PhotoChip({required this.photo, required this.onRemove});
  final _Photo photo;
  final VoidCallback onRemove;

  @override
  Widget build(BuildContext context) {
    final b = photo.bytes;
    return Padding(
      padding: const EdgeInsets.only(right: 10),
      child: Tooltip(
        message: photo.error ?? photo.name,
        child: SizedBox(
          width: 58,
          height: 58,
          child: Stack(
            clipBehavior: Clip.none,
            children: [
              Positioned.fill(
                child: Container(
                  decoration: BoxDecoration(
                    color: C.surface,
                    borderRadius: BorderRadius.circular(10),
                    border: Border.all(color: photo.error != null ? C.ask : C.line),
                  ),
                  clipBehavior: Clip.antiAlias,
                  child: b == null ? null : Image.memory(b, fit: BoxFit.cover, cacheWidth: 160, gaplessPlayback: true),
                ),
              ),
              if (photo.error != null)
                const Center(child: Icon(Icons.error_outline, color: C.ask, size: 22))
              else if (photo.path == null)
                Center(
                  child: SizedBox(
                    width: 22,
                    height: 22,
                    child: CircularProgressIndicator(
                      value: photo.progress > 0 ? photo.progress : null,
                      strokeWidth: 2.4,
                      color: C.text,
                      backgroundColor: Colors.black38,
                    ),
                  ),
                ),
              Positioned(
                right: -6,
                top: -6,
                child: Semantics(
                  button: true,
                  label: '사진 빼기',
                  child: GestureDetector(
                    onTap: onRemove,
                    child: Container(
                      width: 22,
                      height: 22,
                      decoration: BoxDecoration(
                        color: C.surface2,
                        shape: BoxShape.circle,
                        border: Border.all(color: C.bg, width: 2),
                      ),
                      child: const Icon(Icons.close, size: 12, color: C.text),
                    ),
                  ),
                ),
              ),
            ],
          ),
        ),
      ),
    );
  }
}

/// 다시 붙을 때(키퍼가 지금 화면을 다시 보낸다) 먼저 비운다. xterm 4.0.0은 ESC c(처음 상태로)를 모르는 체해서
/// (2026-12-17 폰 점검 MF6: 셸 자리에 다시 붙으면 위로 넘긴 줄이 두 번 쌓였다) 하나씩: 대체 화면에서 나오기 · 글자 모양 ·
/// 마우스 알림 끄기 (끝난 Claude가 켜 둔 채면 셸에 휠 글자가 들어간다) · 커서 보이기 · 화면과 위로 넘긴 줄 지우기
const _fresh = '\x1b[?1049l\x1b[0m\x1b[?1000l\x1b[?1002l\x1b[?1003l\x1b[?1006l\x1b[?25h\x1b[H\x1b[2J\x1b[3J';

/// 터미널: 붙으면 지금 화면부터 받고, 내려가면(목록으로 · 대화로 바꿈) 떨어진다
class _TermView extends StatefulWidget {
  const _TermView({super.key, required this.link, required this.id, required this.onEnded});
  final Link link;
  final String id;

  /// 끝남 · 오류(그 말), 다시 붙음(null)
  final void Function(String? why) onEnded;

  @override
  State<_TermView> createState() => _TermViewState();
}

class _TermViewState extends State<_TermView> {
  late final terminal = Terminal(maxLines: 2000, onResize: _resized, onOutput: _scrolled);
  late final ByteConversionSink _utf8 = const Utf8Decoder(allowMalformed: true).startChunkedConversion(_Into(terminal));
  StreamSubscription? _out, _ev;
  bool _attached = false;

  Link get link => widget.link;

  @override
  void initState() {
    super.initState();
    _out = link.output.listen((d) {
      if (link.attached == widget.id) _utf8.add(d);
    });
    _ev = link.events.listen((m) {
      if (m['id'] != null && m['id'] != widget.id) return;
      switch (m['t']) {
        case 'attached':
          // 맥이 붙었다고 알린 뒤에 지금 화면을 보낸다 (중계로 다시 붙을 때 `Link`가 다시 붙여도 여기서 비운다)
          terminal.write(_fresh);
          widget.onEnded(null);
        case 'ended' when m['slow'] == true:
          _attach(); // 폰이 화면을 못 따라왔다: 지금 화면부터 다시
        case 'ended':
          widget.onEnded('이 자리가 끝났어요');
        case 'error':
          widget.onEnded(m['error'] as String? ?? '이 자리에 붙지 못했어요');
      }
    });
    // 첫 크기를 재고 붙는다 (크기가 처음과 같으면 onResize가 오지 않는다)
    WidgetsBinding.instance.addPostFrameCallback(
      (_) => Future.delayed(const Duration(milliseconds: 80), () {
        if (mounted && !_attached) _attach();
      }),
    );
  }

  void _attach() {
    _attached = true;
    link.attach(widget.id, terminal.viewHeight, terminal.viewWidth);
  }

  /// 터미널이 크기를 재는 도중(레이아웃 중)에 불린다. 그 자리에서 터미널에 쓰면 Flutter가 오류를 내고
  /// (붙기 요청도 못 가서 화면이 비었다), 붙기·크기 바꾸기는 그 화면을 다 그린 뒤에 한다.
  void _resized(int cols, int rows, int pw, int ph) {
    WidgetsBinding.instance.addPostFrameCallback((_) {
      if (!mounted) return;
      if (!_attached) {
        _attach();
      } else {
        link.resize(terminal.viewHeight, terminal.viewWidth);
      }
    });
  }

  /// 터미널이 내보내는 것 중 휠(위·아래로 넘기기)만 맥에 보낸다. 묻는 말의 답은 키퍼가 하고, 누르기는 보내지 않는다.
  static final _wheel = RegExp(r'^\x1b\[(<6[45];\d+;\d+[Mm]|M[`a])');

  void _scrolled(String data) {
    if (_wheel.hasMatch(data)) link.input(data);
  }

  @override
  void dispose() {
    _out?.cancel();
    _ev?.cancel();
    if (link.attached == widget.id) link.detach();
    super.dispose();
  }

  @override
  Widget build(BuildContext context) {
    return Container(
      color: termTheme.background,
      child: TerminalView(
        terminal,
        theme: termTheme,
        readOnly: true,
        autoResize: true,
        padding: const EdgeInsets.fromLTRB(6, 6, 6, 0),
        textStyle: const TerminalStyle(fontSize: 11.5, fontFamily: 'D2Coding'),
        cursorType: TerminalCursorType.verticalBar,
      ),
    );
  }
}

class _Keys extends StatelessWidget {
  const _Keys({required this.onKey});
  final void Function(String)? onKey;

  @override
  Widget build(BuildContext context) {
    Widget key(String label, String data) => Expanded(
      child: Padding(
        padding: const EdgeInsets.symmetric(horizontal: 3),
        child: OutlinedButton(
          onPressed: onKey == null ? null : () => onKey!(data),
          style: OutlinedButton.styleFrom(
            foregroundColor: C.text2,
            side: const BorderSide(color: C.line),
            minimumSize: const Size(0, 44),
            padding: EdgeInsets.zero,
            shape: RoundedRectangleBorder(borderRadius: BorderRadius.circular(10)),
          ),
          child: Text(label),
        ),
      ),
    );
    return Padding(
      padding: const EdgeInsets.fromLTRB(9, 8, 9, 0),
      child: Row(children: [key('Esc', '\x1b'), key('↑', '\x1b[A'), key('↓', '\x1b[B'), key('Enter', '\r')]),
    );
  }
}

/// D2Coding에 없어서 안드로이드가 이모지(노란 동그라미)·빈 네모로 그리는 Claude 기호를 D2Coding에 있는 한 칸짜리 글자로 바꾼다.
/// ⏺ 답 앞 점, ⏵⏵ 권한 건너뛰기, ⏸ 계획 모드, ⎿ 도구 결과 가지, ⧉ 고른 줄
const _swaps = {'⏺': '●', '⏵': '▸', '⏸': '‖', '⎿': '└', '⧉': '□'};
final _swapRe = RegExp('[⏺⏵⏸⎿⧉]');

String swapSymbols(String s) => _swapRe.hasMatch(s) ? s.replaceAllMapped(_swapRe, (m) => _swaps[m[0]]!) : s;

/// 풀린 글을 터미널에 넣는다
class _Into implements Sink<String> {
  _Into(this.t);
  final Terminal t;
  @override
  void add(String s) => t.write(swapSymbols(s));
  @override
  void close() {}
}
