// 대화 보기 (2026-12-17 폰 점검 MP1): 맥 Skein 채팅 보기(ChatView.tsx)와 같은 말풍선. 대화 기록은 맥의 chat.rs가 읽어
// 브리지(`chat` · `older`)로 보낸다. 시킨 일마다 답 하나: 끝난 일은 「작업 과정」 한 줄(누르면 그 자리에 펼침) + 마지막 도구 뒤의 답,
// 하는 중인 마지막 일은 「작업 중 · 지금 하는 일」 말풍선 하나. 일하거나 허락을 기다리는 동안 1초마다 새 줄만 받는다.
import 'dart:async';

import 'package:flutter/material.dart';
import 'package:flutter/services.dart';

import 'link.dart';
import 'theme.dart';

/// 도구 사용 하나 (`chat.rs`의 Tool)
class ChatTool {
  ChatTool.fromJson(Map<String, dynamic> j)
    : name = j['name'] as String? ?? '',
      group = j['group'] as String? ?? 'other',
      target = j['target'] as String? ?? '',
      add = (j['add'] as num?)?.toInt() ?? 0,
      del = (j['del'] as num?)?.toInt() ?? 0,
      done = j['done'] as bool? ?? false,
      failed = j['failed'] as bool? ?? false;

  final String name, group, target;
  final int add, del;
  final bool done, failed;
}

/// 말풍선 줄 하나: me(시킨 일) · ai(답, 마크다운) · tools(답 사이의 도구 묶음) · note(멈춤 · 자동 압축)
class ChatItem {
  ChatItem.fromJson(Map<String, dynamic> j)
    : kind = j['kind'] as String? ?? 'note',
      text = j['text'] as String? ?? '',
      time = (j['time'] as num?)?.toInt() ?? 0,
      tools = (j['tools'] as List? ?? const []).map((t) => ChatTool.fromJson(t as Map<String, dynamic>)).toList(),
      _sig = j.toString();

  final String kind, text;

  /// 밀리초 (0 = 모름)
  final int time;
  final List<ChatTool> tools;

  /// 같은 줄인지 견줄 때 (같으면 예전 것을 그대로 둬서 다시 그리지 않는다)
  final String _sig;

  bool same(ChatItem o) => _sig == o._sig;
}

/// 맥이 보낸 말풍선 줄: 화면이 가진 줄(`have`) 뒤, 바뀐 줄이 있으면 그 줄부터 (`from`)
class ChatPage {
  ChatPage.fromJson(Map<String, dynamic> j)
    : found = j['found'] as bool? ?? false,
      epoch = (j['epoch'] as num?)?.toInt() ?? 0,
      from = (j['from'] as num?)?.toInt() ?? 0,
      start = (j['start'] as num?)?.toInt() ?? 0,
      items = (j['items'] as List? ?? const []).map((i) => ChatItem.fromJson(i as Map<String, dynamic>)).toList();

  final bool found;
  final int epoch, from, start;
  final List<ChatItem> items;
}

/// 허락 · 고르기 창의 보기 하나 (`prompt.rs`의 Choice)
class Choice {
  Choice.fromJson(Map<String, dynamic> j)
    : n = (j['n'] as num?)?.toInt() ?? 0,
      text = j['text'] as String? ?? '',
      on = j['on'] as bool? ?? false;

  final int n;
  final String text;
  final bool on;

  @override
  bool operator ==(Object other) => other is Choice && other.n == n && other.text == text && other.on == on;

  @override
  int get hashCode => Object.hash(n, text, on);
}

/// 보기의 이름과 종류 (yes · always · no · other): 맥 채팅 보기의 `choiceLabel`과 같다. 모르는 보기는 그 글 그대로
(String, String) choiceLabel(Choice c) {
  final t = c.text;
  bool m(String re) => RegExp(re, caseSensitive: false).hasMatch(t);
  if (m(r'^yes(, proceed)?( \(y\))?$')) return ('허락', 'yes');
  if (m(r"^no( \(esc\))?$|^no, and tell (claude|codex)")) return ('거절', 'no');
  if (m(r'^yes, allow all edits')) return ('이번 대화에서 고치기 모두 허락', 'always');
  if (m(r'^yes, and always allow access to')) return ('이 폴더는 늘 허락', 'always');
  if (m(r"^yes, and don'?t ask again")) return (m('command') ? '이 명령은 다시 묻지 않기' : '다시 묻지 않기', 'always');
  if (m(r'^yes, and switch to auto mode')) return ('허락하고 자동 모드로', 'always');
  return (t, 'other');
}

const _word = {'read': '읽음', 'write': '고침', 'shell': '명령', 'web': '웹', 'agent': '팀원', 'mcp': 'MCP', 'other': '기타'};
const _fileTools = {'Read', 'Edit', 'MultiEdit', 'Write', 'NotebookEdit', 'NotebookRead'};

String _base(String p) => p.substring(p.lastIndexOf('/') + 1).isEmpty ? p : p.substring(p.lastIndexOf('/') + 1);

/// 지금 하는 일 한 마디 (작업 중 말풍선 · 허락 카드): 맥 채팅 보기의 `doing`과 같다
String doing(ChatTool t) {
  final target = t.target.isEmpty ? '' : (_fileTools.contains(t.name) ? _base(t.target) : t.target);
  final verb = t.name == 'Grep' || t.name == 'Glob'
      ? '찾는 중'
      : switch (t.group) {
          'read' => '읽는 중',
          'write' => '고치는 중',
          'shell' => '명령 실행 중',
          'web' => '웹에서 찾는 중',
          'agent' => '팀원에게 맡기는 중',
          'mcp' => '도구 쓰는 중',
          _ => '${t.name} 쓰는 중',
        };
  return target.isEmpty ? verb : '$verb · $target';
}

String _span(int ms) {
  final s = (ms / 1000).round();
  if (s < 60) return '$s초';
  if (s < 3600) return '${(s / 60).round()}분';
  return '${s ~/ 3600}시간 ${((s % 3600) / 60).round()}분';
}

String _hhmm(int t) {
  if (t <= 0) return '';
  final d = DateTime.fromMillisecondsSinceEpoch(t);
  return '${d.hour.toString().padLeft(2, '0')}:${d.minute.toString().padLeft(2, '0')}';
}

/// 방금 보낸 말 (대화 기록에 오기 전까지 내 말풍선으로 먼저 보인다)
class Sent {
  Sent(this.text, this.photos) : at = DateTime.now().millisecondsSinceEpoch;
  final String text;
  final int photos;
  final int at;
}

/// 대화 보기. 상태(`pane.status`)가 바뀔 때와 맥에 다시 붙었을 때 한 번, 일하거나 허락을 기다리는 동안은 1초마다 새 줄을 받는다
class ChatFeed extends StatefulWidget {
  const ChatFeed({super.key, required this.link, required this.pane, required this.sent, this.closed = false});
  final Link link;
  final Pane pane;
  final ValueNotifier<Sent?> sent;

  /// 자리가 끝났다: 더 묻지 않고 받아 둔 대화만 보인다 (끝난 자리는 맥이 「대화 없음」으로 답해서 물으면 다 지워진다)
  final bool closed;

  @override
  State<ChatFeed> createState() => _ChatFeedState();
}

class _ChatFeedState extends State<ChatFeed> {
  /// 화면이 가진 줄: `items[0]`의 번호(`base`)와 받은 따라 읽기(`epoch`). 「앞 대화」(`older`)는 따로
  int epoch = 0, base = 0, start = 0;
  List<ChatItem> items = [], older = [];
  bool? found;

  /// 펼친 작업 과정 · 도구 묶음
  final open = <String>{};
  Timer? _poll, _clock, _sentOff;
  bool _loading = false, _more = false;

  Link get link => widget.link;
  String get status => widget.pane.status;
  bool get _busy => status == 'working' || status == 'blocked';

  /// 맥과 붙어 있었다 (끊겼다 다시 붙으면 한 번 새로 읽는다: 쉬는 에이전트는 1초마다 읽지 않는다)
  bool _online = false;

  @override
  void initState() {
    super.initState();
    widget.sent.addListener(_onSent);
    link.addListener(_linkChanged);
    _online = link.state == LinkState.online;
    _load();
    _follow();
  }

  @override
  void didUpdateWidget(ChatFeed old) {
    super.didUpdateWidget(old);
    if (old.pane.status != status || old.closed != widget.closed) {
      _load();
      _follow();
    }
  }

  @override
  void dispose() {
    _poll?.cancel();
    _clock?.cancel();
    _sentOff?.cancel();
    widget.sent.removeListener(_onSent);
    link.removeListener(_linkChanged);
    super.dispose();
  }

  void _linkChanged() {
    final now = link.state == LinkState.online;
    if (now && !_online) _load();
    _online = now;
  }

  void _follow() {
    _poll?.cancel();
    _clock?.cancel();
    if (!_busy || widget.closed) return;
    _poll = Timer.periodic(const Duration(seconds: 1), (_) => _load());
    // 지난 시간 칸 (작업 중 말풍선)
    if (status == 'working') _clock = Timer.periodic(const Duration(seconds: 1), (_) => setState(() {}));
  }

  void _onSent() {
    _sentOff?.cancel();
    if (widget.sent.value != null) {
      _sentOff = Timer(const Duration(seconds: 30), () => widget.sent.value = null);
      Future.delayed(const Duration(milliseconds: 500), _load);
      Future.delayed(const Duration(milliseconds: 1600), _load);
    }
    if (mounted) setState(() {});
  }

  Future<void> _load() async {
    if (_loading || !mounted || widget.closed || link.state != LinkState.online) return;
    _loading = true;
    try {
      final r = await link.chat(widget.pane.id, have: base + items.length, epoch: epoch);
      if (!mounted) return;
      if (r.epoch != epoch) {
        setState(() {
          epoch = r.epoch;
          base = r.from;
          items = r.items;
          older = [];
          start = r.start;
          found = r.found;
        });
      } else {
        // 받은 꼬리로 갈아 끼운다. 같은 줄은 예전 것을 그대로 둬서 다시 그리지 않는다
        final at = (r.from - base).clamp(0, items.length);
        final tail = items.sublist(at);
        var same = r.items.length == tail.length;
        final next = <ChatItem>[];
        for (var i = 0; i < r.items.length; i++) {
          final keep = i < tail.length && tail[i].same(r.items[i]);
          next.add(keep ? tail[i] : r.items[i]);
          if (!keep) same = false;
        }
        if (!same || found != r.found) {
          setState(() {
            items = [...items.sublist(0, at), ...next];
            found = r.found;
          });
        }
      }
      _dropSent();
    } on LinkError {
      // 끊겼으면 목록 머리가 알린다. 다시 붙으면 다음 차례에
    } finally {
      _loading = false;
    }
  }

  /// 보낸 말이 대화 기록에 오면 먼저 보인 말풍선을 내린다
  void _dropSent() {
    final s = widget.sent.value;
    if (s == null) return;
    if (items.any((it) => it.kind == 'me' && it.time >= s.at - 3000)) widget.sent.value = null;
  }

  Future<void> _loadOlder() async {
    if (_more) return;
    setState(() => _more = true);
    var before = start;
    try {
      for (var tries = 0; tries < 4 && before > 0; tries++) {
        final o = await link.older(widget.pane.id, before);
        before = o.start;
        if (o.items.isNotEmpty) {
          if (mounted) setState(() => older = [...o.items, ...older]);
          break;
        }
      }
    } on LinkError {
      // 다시 누르면 된다
    } finally {
      if (mounted) {
        setState(() {
          start = before;
          _more = false;
        });
      }
    }
  }

  void _toggle(String k) => setState(() => open.contains(k) ? open.remove(k) : open.add(k));

  String get _who => widget.pane.kind == 'codex' ? 'Codex' : 'Claude';

  @override
  Widget build(BuildContext context) {
    final all = [...older, ...items];
    String keyOf(int i) => i < older.length ? 'o$i' : 'l${base + i - older.length}';
    final working = status == 'working' && !widget.closed;
    final sent = widget.sent.value;

    // 시킨 일마다 (첫 시킨 일 앞에 잘린 것은 me가 없다)
    final turns = <({int? me, List<int> body})>[];
    for (var i = 0; i < all.length; i++) {
      if (all[i].kind == 'me') {
        turns.add((me: i, body: <int>[]));
      } else {
        if (turns.isEmpty) turns.add((me: null, body: <int>[]));
        turns.last.body.add(i);
      }
    }

    final nodes = <Widget>[];
    String? prevKind;
    void put(int i) {
      final it = all[i];
      final k = keyOf(i);
      nodes.add(switch (it.kind) {
        'me' => _Me(key: ValueKey(k), text: it.text, time: it.time),
        'note' => _Note(key: ValueKey(k), text: it.text),
        'tools' => _ToolsRow(key: ValueKey(k), tools: it.tools, open: open.contains(k), onToggle: () => _toggle(k)),
        _ => _Ai(
          key: ValueKey(k),
          kind: widget.pane.kind,
          who: _who,
          text: it.text,
          time: it.time,
          first: prevKind != 'ai',
        ),
      });
      prevKind = it.kind;
    }

    List<int> liveRows = const [];
    String liveKey = '';
    for (var ti = 0; ti < turns.length; ti++) {
      final t = turns[ti];
      if (t.me != null) put(t.me!);
      final head = t.me ?? (t.body.isEmpty ? null : t.body.first);
      if (head == null) continue;
      final tk = 't${keyOf(head)}';
      final isOpen = open.contains(tk);
      if (ti == turns.length - 1 && sent == null && working) {
        liveRows = t.body;
        liveKey = tk;
        if (isOpen) t.body.forEach(put);
        continue;
      }
      var cut = -1;
      for (var j = t.body.length - 1; j >= 0; j--) {
        if (all[t.body[j]].kind == 'tools') {
          cut = j;
          break;
        }
      }
      final proc = t.body.sublist(0, cut + 1);
      if (proc.isNotEmpty) {
        final tools = [for (final i in proc) ...all[i].tools];
        final files = {for (final x in tools.where((x) => x.group == 'write' && x.target.isNotEmpty)) x.target}.length;
        final s = t.me == null ? 0 : all[t.me!].time;
        final e = all[t.body.last].time;
        final bits = [
          if (tools.isNotEmpty) '도구 ${tools.length}번',
          if (files > 0) '파일 $files개 고침',
          if (s > 0 && e > s) _span(e - s),
        ];
        nodes.add(_ProcLine(key: ValueKey(tk), bits: bits, open: isOpen, onToggle: () => _toggle(tk)));
        prevKind = 'proc';
        if (isOpen) proc.forEach(put);
      }
      t.body.sublist(cut + 1).forEach(put);
    }

    if (sent != null) nodes.add(_Me(key: const ValueKey('sent'), text: _sentText(sent), time: sent.at));
    if (working || sent != null) {
      final liveTools = [for (final i in liveRows) ...all[i].tools];
      final pending = _lastTools(all).where((t) => !t.done).toList();
      final helpers = liveTools.where((t) => !t.done && t.group == 'agent').length;
      final activity = helpers > 1
          ? '팀원 $helpers명이 일하는 중'
          : (liveRows.isNotEmpty && pending.isNotEmpty ? doing(pending.last) : '생각하는 중');
      final since = sent?.at ?? _since(all);
      final secs = since > 0 ? ((DateTime.now().millisecondsSinceEpoch - since) / 1000).round() : -1;
      nodes.add(
        _Working(
          key: const ValueKey('live'),
          kind: widget.pane.kind,
          activity: activity,
          tools: liveTools.length,
          secs: secs >= 0 && secs <= 7200 ? secs : null,
          open: liveKey.isNotEmpty && open.contains(liveKey),
          onToggle: liveRows.isEmpty ? null : () => _toggle(liveKey),
        ),
      );
    }

    final top = <Widget>[
      if (start > 0)
        Center(
          child: Padding(
            padding: const EdgeInsets.only(top: 6, bottom: 4),
            child: TextButton(
              onPressed: _more ? null : _loadOlder,
              child: Text(_more ? '불러오는 중…' : '앞 대화 더 보기', style: const TextStyle(fontSize: 13)),
            ),
          ),
        ),
      if (found == false && !widget.closed)
        const Padding(
          padding: EdgeInsets.fromLTRB(24, 40, 24, 0),
          child: Text(
            '아직 대화가 없어요. 아래에 시킬 일을 적어 보세요.',
            textAlign: TextAlign.center,
            style: TextStyle(color: C.muted, height: 1.4),
          ),
        ),
      if (found == null && !widget.closed)
        const Padding(
          padding: EdgeInsets.only(top: 48),
          child: Center(
            child: SizedBox(width: 20, height: 20, child: CircularProgressIndicator(strokeWidth: 2, color: C.muted)),
          ),
        ),
    ];
    final rows = [...top, ...nodes];
    // 아래부터 쌓는다: 맨 아래를 보고 있으면 새 줄이 와도 맨 아래, 앞 대화를 붙여도 보던 자리 그대로
    return Container(
      color: C.bg,
      child: ListView.builder(
        reverse: true,
        padding: const EdgeInsets.symmetric(vertical: 8),
        itemCount: rows.length,
        itemBuilder: (_, i) => rows[rows.length - 1 - i],
      ),
    );
  }

  String _sentText(Sent s) {
    if (s.photos == 0) return s.text;
    final p = '사진 ${s.photos}장';
    return s.text.isEmpty ? p : '$p\n${s.text}';
  }
}

/// 마지막 도구 묶음 (마지막 시킨 일 뒤): 일하는 중이면 하는 일, 허락을 기다리면 허락할 일
List<ChatTool> _lastTools(List<ChatItem> all) {
  for (var i = all.length - 1; i >= 0; i--) {
    if (all[i].kind == 'tools') return all[i].tools;
    if (all[i].kind == 'me') return const [];
  }
  return const [];
}

/// 마지막으로 시킨 때
int _since(List<ChatItem> all) {
  for (var i = all.length - 1; i >= 0; i--) {
    if (all[i].kind == 'me') return all[i].time;
  }
  return 0;
}

void _copy(BuildContext context, String text, [String said = '복사했어요']) {
  Clipboard.setData(ClipboardData(text: text));
  ScaffoldMessenger.of(context)
    ..hideCurrentSnackBar()
    ..showSnackBar(SnackBar(content: Text(said), duration: const Duration(milliseconds: 1200)));
}

class _Me extends StatelessWidget {
  const _Me({super.key, required this.text, required this.time});
  final String text;
  final int time;

  @override
  Widget build(BuildContext context) => Padding(
    padding: const EdgeInsets.fromLTRB(56, 6, 12, 6),
    child: Column(
      crossAxisAlignment: CrossAxisAlignment.end,
      children: [
        GestureDetector(
          onLongPress: () => _copy(context, text),
          child: Container(
            padding: const EdgeInsets.fromLTRB(12, 9, 12, 9),
            decoration: BoxDecoration(color: C.soft, borderRadius: BorderRadius.circular(14)),
            child: Text(text, style: const TextStyle(color: C.text, fontSize: 15, height: 1.4)),
          ),
        ),
        if (time > 0) ...[
          const SizedBox(height: 3),
          Text(_hhmm(time), style: const TextStyle(fontSize: 11, color: C.muted)),
        ],
      ],
    ),
  );
}

class _Note extends StatelessWidget {
  const _Note({super.key, required this.text});
  final String text;

  @override
  Widget build(BuildContext context) => Padding(
    padding: const EdgeInsets.symmetric(horizontal: 24, vertical: 6),
    child: Text(
      text,
      textAlign: TextAlign.center,
      style: const TextStyle(fontSize: 12, color: C.muted),
    ),
  );
}

/// 회사 아이콘 (말풍선 앞)
class _Mark extends StatelessWidget {
  const _Mark(this.kind);
  final String kind;

  @override
  Widget build(BuildContext context) => Image.asset(
    kind == 'codex' ? 'assets/brand/codex.png' : 'assets/brand/claude.png',
    width: 18,
    height: 18,
    semanticLabel: kind == 'codex' ? 'Codex' : 'Claude',
  );
}

class _Ai extends StatelessWidget {
  const _Ai({
    super.key,
    required this.kind,
    required this.who,
    required this.text,
    required this.time,
    required this.first,
  });
  final String kind, who, text;
  final int time;

  /// 바로 앞도 답이면 아이콘 · 이름 없이 이어 붙인다
  final bool first;

  @override
  Widget build(BuildContext context) => Padding(
    padding: EdgeInsets.fromLTRB(12, first ? 6 : 2, 28, 4),
    child: Row(
      crossAxisAlignment: CrossAxisAlignment.start,
      children: [
        Padding(padding: const EdgeInsets.only(top: 1), child: first ? _Mark(kind) : const SizedBox(width: 18)),
        const SizedBox(width: 8),
        Expanded(
          child: Column(
            crossAxisAlignment: CrossAxisAlignment.start,
            children: [
              if (first) ...[
                Text(time > 0 ? '$who  ${_hhmm(time)}' : who, style: const TextStyle(fontSize: 12, color: C.muted)),
                const SizedBox(height: 4),
              ],
              GestureDetector(
                onLongPress: () => _copy(context, text),
                child: Container(
                  width: double.infinity,
                  padding: const EdgeInsets.fromLTRB(12, 10, 12, 10),
                  decoration: BoxDecoration(color: C.surface, borderRadius: BorderRadius.circular(14)),
                  child: Md(text),
                ),
              ),
            ],
          ),
        ),
      ],
    ),
  );
}

/// 접은 작업 과정 한 줄: 도구 수 · 고친 파일 수 · 걸린 시간
class _ProcLine extends StatelessWidget {
  const _ProcLine({super.key, required this.bits, required this.open, required this.onToggle});
  final List<String> bits;
  final bool open;
  final VoidCallback onToggle;

  @override
  Widget build(BuildContext context) => Padding(
    padding: const EdgeInsets.fromLTRB(32, 0, 12, 0),
    child: Align(
      alignment: Alignment.centerLeft,
      child: InkWell(
        borderRadius: BorderRadius.circular(8),
        onTap: onToggle,
        child: ConstrainedBox(
          constraints: const BoxConstraints(minHeight: 36),
          child: Padding(
            padding: const EdgeInsets.symmetric(horizontal: 6),
            child: Row(
              mainAxisSize: MainAxisSize.min,
              children: [
                Icon(open ? Icons.expand_more : Icons.chevron_right, size: 16, color: C.muted),
                const SizedBox(width: 2),
                Flexible(
                  child: Text(
                    ['작업 과정', ...bits].join(' · '),
                    maxLines: 1,
                    overflow: TextOverflow.ellipsis,
                    style: const TextStyle(fontSize: 13, color: C.muted),
                  ),
                ),
              ],
            ),
          ),
        ),
      ),
    ),
  );
}

/// 답 사이의 도구 묶음 (작업 과정을 펼쳤을 때): 한 줄 요약, 누르면 도구마다 한 줄
class _ToolsRow extends StatelessWidget {
  const _ToolsRow({super.key, required this.tools, required this.open, required this.onToggle});
  final List<ChatTool> tools;
  final bool open;
  final VoidCallback onToggle;

  @override
  Widget build(BuildContext context) {
    final counts = <String, int>{};
    for (final t in tools) {
      counts[t.group] = (counts[t.group] ?? 0) + 1;
    }
    final summary = counts.entries.map((e) => '${_word[e.key] ?? '기타'} ${e.value}').join(' · ');
    return Padding(
      padding: const EdgeInsets.fromLTRB(38, 2, 12, 2),
      child: Column(
        crossAxisAlignment: CrossAxisAlignment.start,
        children: [
          InkWell(
            borderRadius: BorderRadius.circular(8),
            onTap: onToggle,
            child: ConstrainedBox(
              constraints: const BoxConstraints(minHeight: 32),
              child: Row(
                mainAxisSize: MainAxisSize.min,
                children: [
                  Icon(open ? Icons.expand_more : Icons.chevron_right, size: 14, color: C.muted),
                  const SizedBox(width: 2),
                  Flexible(
                    child: Text(
                      '도구 ${tools.length}번 · $summary',
                      maxLines: 1,
                      overflow: TextOverflow.ellipsis,
                      style: const TextStyle(fontSize: 12.5, color: C.muted),
                    ),
                  ),
                ],
              ),
            ),
          ),
          if (open)
            for (final t in tools)
              Padding(
                padding: const EdgeInsets.fromLTRB(16, 2, 0, 2),
                child: Row(
                  children: [
                    SizedBox(
                      width: 30,
                      child: Text(_word[t.group] ?? '기타', style: const TextStyle(fontSize: 12, color: C.muted)),
                    ),
                    Expanded(
                      child: Text(
                        t.target.isEmpty ? t.name : t.target,
                        maxLines: 1,
                        overflow: TextOverflow.ellipsis,
                        style: const TextStyle(fontSize: 12, color: C.text2, fontFamily: 'D2Coding'),
                      ),
                    ),
                    const SizedBox(width: 8),
                    _result(t),
                  ],
                ),
              ),
        ],
      ),
    );
  }

  Widget _result(ChatTool t) {
    const s = TextStyle(fontSize: 12);
    if (t.failed) return Text('실패', style: s.copyWith(color: C.ask));
    if (!t.done) return Text('도는 중', style: s.copyWith(color: C.work));
    if (t.add == 0 && t.del == 0) return const SizedBox.shrink();
    return Text.rich(
      TextSpan(
        children: [
          if (t.add > 0)
            TextSpan(
              text: '+${t.add} ',
              style: s.copyWith(color: C.add),
            ),
          if (t.del > 0)
            TextSpan(
              text: '−${t.del}',
              style: s.copyWith(color: C.ask),
            ),
        ],
      ),
    );
  }
}

/// 하는 중인 일 하나: 「작업 중 · 지금 하는 일 · 도구 N번 · 지난 시간」, 누르면 그동안의 과정을 위에 편다
class _Working extends StatelessWidget {
  const _Working({
    super.key,
    required this.kind,
    required this.activity,
    required this.tools,
    required this.secs,
    required this.open,
    required this.onToggle,
  });
  final String kind, activity;
  final int tools;
  final int? secs;
  final bool open;
  final VoidCallback? onToggle;

  @override
  Widget build(BuildContext context) {
    final s = secs;
    final bits = [if (tools > 0) '도구 $tools번', if (s != null) s < 60 ? '$s초' : '${s ~/ 60}분 ${s % 60}초'];
    return Padding(
      padding: const EdgeInsets.fromLTRB(12, 8, 28, 8),
      child: Row(
        children: [
          _Mark(kind),
          const SizedBox(width: 8),
          Flexible(
            child: Material(
              color: C.surface,
              borderRadius: BorderRadius.circular(18),
              child: InkWell(
                borderRadius: BorderRadius.circular(18),
                onTap: onToggle,
                child: Padding(
                  padding: const EdgeInsets.symmetric(horizontal: 12, vertical: 8),
                  child: Text.rich(
                    TextSpan(
                      children: [
                        const TextSpan(
                          text: '작업 중',
                          style: TextStyle(color: C.text, fontWeight: FontWeight.w600),
                        ),
                        TextSpan(text: ' · $activity'),
                        for (final b in bits)
                          TextSpan(
                            text: ' · $b',
                            style: const TextStyle(color: C.muted),
                          ),
                      ],
                    ),
                    maxLines: 2,
                    overflow: TextOverflow.ellipsis,
                    style: const TextStyle(color: C.text2, fontSize: 13, height: 1.35),
                  ),
                ),
              ),
            ),
          ),
        ],
      ),
    );
  }
}

// ── 작은 마크다운: 문단(줄바꿈 그대로) · 제목 · 목록 · 인용 · 코드 블록 · 표(고정폭 그대로) · 가로줄,
//    글 안의 **굵게** · `코드` · [링크](주소) (누르면 주소 복사). 새 꾸러미 없이 ──

class Md extends StatelessWidget {
  const Md(this.text, {super.key});
  final String text;

  static const _p = TextStyle(color: C.text, fontSize: 15, height: 1.45);

  @override
  Widget build(BuildContext context) {
    final blocks = <Widget>[];
    final lines = text.replaceAll('\r\n', '\n').split('\n');
    final para = <String>[];
    void flush() {
      if (para.isEmpty) return;
      blocks.add(_inline(context, para.join('\n'), _p));
      para.clear();
    }

    for (var i = 0; i < lines.length; i++) {
      final l = lines[i];
      final t = l.trimLeft();
      final fence = RegExp(r'^(```+|~~~+)\s*([\w+#.-]*)').firstMatch(t);
      if (fence != null) {
        flush();
        final mark = fence[1]!;
        final code = <String>[];
        i++;
        while (i < lines.length && !lines[i].trimLeft().startsWith(mark.substring(0, 3))) {
          code.add(lines[i]);
          i++;
        }
        blocks.add(_Code(code.join('\n'), lang: fence[2] ?? ''));
        continue;
      }
      if (t.isEmpty) {
        flush();
        continue;
      }
      final h = RegExp(r'^(#{1,6})\s+(.*)$').firstMatch(t);
      if (h != null) {
        flush();
        final size = switch (h[1]!.length) {
          1 => 19.0,
          2 => 17.5,
          _ => 16.0,
        };
        blocks.add(_inline(context, h[2]!, _p.copyWith(fontSize: size, fontWeight: FontWeight.w700, height: 1.35)));
        continue;
      }
      if (RegExp(r'^([-*_])(\s*\1){2,}\s*$').hasMatch(t)) {
        flush();
        blocks.add(const Divider(height: 16, color: C.line));
        continue;
      }
      if (t.startsWith('|')) {
        flush();
        final rows = <String>[];
        while (i < lines.length && lines[i].trimLeft().startsWith('|')) {
          rows.add(lines[i].trim());
          i++;
        }
        i--;
        blocks.add(_Code(rows.where((r) => !RegExp(r'^\|[\s:|-]+\|?$').hasMatch(r)).join('\n'), table: true));
        continue;
      }
      if (t.startsWith('>')) {
        flush();
        final quote = <String>[];
        while (i < lines.length && lines[i].trimLeft().startsWith('>')) {
          quote.add(lines[i].trimLeft().replaceFirst(RegExp(r'^>\s?'), ''));
          i++;
        }
        i--;
        blocks.add(
          Container(
            padding: const EdgeInsets.only(left: 10),
            decoration: const BoxDecoration(
              border: Border(left: BorderSide(color: C.line2, width: 3)),
            ),
            child: _inline(context, quote.join('\n'), _p.copyWith(color: C.text2)),
          ),
        );
        continue;
      }
      final li = RegExp(r'^(\s*)([-*+]|\d+[.)])\s+(.*)$').firstMatch(l);
      if (li != null) {
        flush();
        final depth = (li[1]!.replaceAll('\t', '  ').length ~/ 2).clamp(0, 4);
        final mark = RegExp(r'^\d').hasMatch(li[2]!) ? li[2]! : '•';
        var body = li[3]!;
        final check = RegExp(r'^\[( |x|X)\]\s+').firstMatch(body);
        var bullet = mark;
        if (check != null) {
          bullet = check[1] == ' ' ? '☐' : '☑';
          body = body.substring(check.end);
        }
        // 다음 줄이 들여 쓴 이어짐이면 같은 항목
        while (i + 1 < lines.length &&
            lines[i + 1].startsWith('  ') &&
            lines[i + 1].trim().isNotEmpty &&
            !RegExp(r'^\s*([-*+]|\d+[.)])\s+').hasMatch(lines[i + 1])) {
          body += '\n${lines[i + 1].trim()}';
          i++;
        }
        blocks.add(
          Padding(
            padding: EdgeInsets.only(left: 4.0 + depth * 16),
            child: Row(
              crossAxisAlignment: CrossAxisAlignment.start,
              children: [
                SizedBox(
                  width: bullet.length > 2 ? 28 : 18,
                  child: Text(bullet, style: _p.copyWith(color: C.muted)),
                ),
                Expanded(child: _inline(context, body, _p)),
              ],
            ),
          ),
        );
        continue;
      }
      para.add(l);
    }
    flush();
    if (blocks.isEmpty) return const SizedBox.shrink();
    return Column(
      crossAxisAlignment: CrossAxisAlignment.start,
      children: [
        for (var i = 0; i < blocks.length; i++) ...[if (i > 0) const SizedBox(height: 8), blocks[i]],
      ],
    );
  }

  /// 글 안의 **굵게** · `코드` · [링크](주소)
  static Widget _inline(BuildContext context, String s, TextStyle style) {
    final spans = <InlineSpan>[];
    final re = RegExp(r'`([^`\n]+)`|\*\*([^*\n]+?)\*\*|__([^_\n]+?)__|\[([^\]\n]+)\]\(([^)\s]+)\)');
    var at = 0;
    for (final m in re.allMatches(s)) {
      if (m.start > at) spans.add(TextSpan(text: s.substring(at, m.start)));
      if (m[1] != null) {
        spans.add(
          TextSpan(
            text: m[1],
            style: const TextStyle(fontFamily: 'D2Coding', fontSize: 13.5, backgroundColor: C.code, color: C.text),
          ),
        );
      } else if (m[2] != null || m[3] != null) {
        spans.add(
          TextSpan(
            text: m[2] ?? m[3],
            style: const TextStyle(fontWeight: FontWeight.w700),
          ),
        );
      } else {
        final url = m[5]!;
        spans.add(
          WidgetSpan(
            alignment: PlaceholderAlignment.baseline,
            baseline: TextBaseline.alphabetic,
            child: GestureDetector(
              onTap: () => _copy(context, url, '주소를 복사했어요'),
              child: Text(
                m[4]!,
                style: style.copyWith(color: C.brand, decoration: TextDecoration.underline, decorationColor: C.brand),
              ),
            ),
          ),
        );
      }
      at = m.end;
    }
    if (at < s.length) spans.add(TextSpan(text: s.substring(at)));
    return Text.rich(TextSpan(children: spans), style: style);
  }
}

/// 코드 블록 · 표: 고정폭, 가로로만 민다. 머리에 언어 · 복사
class _Code extends StatelessWidget {
  const _Code(this.code, {this.lang = '', this.table = false});
  final String code, lang;
  final bool table;

  @override
  Widget build(BuildContext context) => Container(
    width: double.infinity,
    decoration: BoxDecoration(color: C.code, borderRadius: BorderRadius.circular(8)),
    child: Column(
      crossAxisAlignment: CrossAxisAlignment.start,
      children: [
        if (!table)
          Row(
            children: [
              const SizedBox(width: 10),
              Expanded(
                child: Text(lang, style: const TextStyle(fontSize: 11.5, color: C.muted)),
              ),
              InkWell(
                borderRadius: BorderRadius.circular(6),
                onTap: () => _copy(context, code),
                child: const Padding(
                  padding: EdgeInsets.symmetric(horizontal: 10, vertical: 7),
                  child: Text('복사', style: TextStyle(fontSize: 11.5, color: C.muted)),
                ),
              ),
            ],
          ),
        SingleChildScrollView(
          scrollDirection: Axis.horizontal,
          padding: EdgeInsets.fromLTRB(10, table ? 8 : 0, 10, 9),
          child: Text(
            code,
            style: const TextStyle(fontFamily: 'D2Coding', fontSize: 12.5, height: 1.45, color: C.text2),
          ),
        ),
      ],
    ),
  );
}
