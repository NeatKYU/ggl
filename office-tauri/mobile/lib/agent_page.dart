// 자리 하나의 화면: 맥 키퍼에 붙어 화면을 받는다. 폰 크기로 자리 크기를 바꾸고, 나가면 떨어진다(맥 Skein 화면이 제 크기로 돌아간다).
// 터미널은 보기만 한다 (폰 자판으로 터미널에 바로 치지 않는다: 한글 조합이 깨진다). 글은 아래 입력칸에 다 쓴 뒤 보내고,
// 허락을 기다리면 허락·거절 단추가 뜬다. 키 줄은 Esc · ↑ · ↓ · Enter (고르는 창에서 쓴다).
import 'dart:async';
import 'dart:convert';

import 'package:flutter/material.dart';
import 'package:xterm/xterm.dart';

import 'link.dart';
import 'theme.dart';

class AgentPage extends StatefulWidget {
  const AgentPage({super.key, required this.link, required this.id});
  final Link link;
  final String id;

  @override
  State<AgentPage> createState() => _AgentPageState();
}

class _AgentPageState extends State<AgentPage> {
  late final terminal = Terminal(maxLines: 2000, onResize: _resized, onOutput: _scrolled);
  late final ByteConversionSink _utf8 = const Utf8Decoder(allowMalformed: true).startChunkedConversion(_Into(terminal));
  final input = TextEditingController();
  StreamSubscription? _out, _ev;
  bool _attached = false;
  String? _ended;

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
          setState(() => _ended = null);
        case 'ended' when m['slow'] == true:
          _attach(); // 폰이 화면을 못 따라왔다: 지금 화면부터 다시
        case 'ended':
          setState(() => _ended = '이 자리가 끝났어요');
        case 'error':
          setState(() => _ended = m['error'] as String?);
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
    terminal.write('\x1bc'); // 처음부터 (키퍼가 지금 화면을 다시 보낸다)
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
    input.dispose();
    super.dispose();
  }

  void _send() {
    final t = input.text.trim();
    if (t.isEmpty) return;
    link.sendText(t);
    input.clear();
  }

  @override
  Widget build(BuildContext context) {
    return ListenableBuilder(
      listenable: link,
      builder: (context, _) {
        final p = link.pane(widget.id);
        final status = p?.status ?? 'unknown';
        final online = link.state == LinkState.online;
        return Scaffold(
          appBar: AppBar(
            titleSpacing: 0,
            title: Column(
              crossAxisAlignment: CrossAxisAlignment.start,
              children: [
                Text(
                  p?.name ?? '자리',
                  maxLines: 1,
                  overflow: TextOverflow.ellipsis,
                  style: const TextStyle(fontSize: 17, fontWeight: FontWeight.w600),
                ),
                const SizedBox(height: 2),
                Row(
                  children: [
                    if (p?.agent ?? false) ...[StatusDot(status, size: 8), const SizedBox(width: 6)],
                    Text(
                      !online
                          ? '연결하는 중…'
                          : (p?.agent ?? false)
                          ? statusText(status)
                          : '터미널',
                      style: TextStyle(fontSize: 12, color: status == 'blocked' ? C.ask : C.muted),
                    ),
                  ],
                ),
              ],
            ),
          ),
          body: SafeArea(
            top: false,
            child: Column(
              children: [
                if (_ended != null)
                  Container(
                    width: double.infinity,
                    color: C.surface2,
                    padding: const EdgeInsets.symmetric(horizontal: 16, vertical: 10),
                    child: Text(_ended!, style: const TextStyle(color: C.text2)),
                  ),
                Expanded(
                  child: Container(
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
                  ),
                ),
                if (status == 'blocked') _Ask(onAnswer: link.answer),
                _Keys(onKey: link.input),
                Padding(
                  padding: const EdgeInsets.fromLTRB(12, 6, 8, 8),
                  child: Row(
                    children: [
                      Expanded(
                        child: TextField(
                          controller: input,
                          minLines: 1,
                          maxLines: 4,
                          textInputAction: TextInputAction.send,
                          onSubmitted: (_) => _send(),
                          style: const TextStyle(color: C.text, fontSize: 15),
                          decoration: InputDecoration(hintText: (p?.agent ?? false) ? '에이전트에게 보낼 글' : '보낼 명령'),
                        ),
                      ),
                      IconButton(
                        onPressed: online ? _send : null,
                        icon: const Icon(Icons.send_rounded),
                        color: C.brand,
                      ),
                    ],
                  ),
                ),
              ],
            ),
          ),
        );
      },
    );
  }
}

class _Ask extends StatelessWidget {
  const _Ask({required this.onAnswer});
  final void Function(bool yes) onAnswer;

  @override
  Widget build(BuildContext context) {
    return Container(
      color: C.ask.withValues(alpha: .1),
      padding: const EdgeInsets.fromLTRB(16, 10, 12, 10),
      child: Row(
        children: [
          const Expanded(
            child: Text(
              '허락을 기다려요',
              style: TextStyle(color: C.ask, fontWeight: FontWeight.w600),
            ),
          ),
          OutlinedButton(
            onPressed: () => onAnswer(false),
            style: OutlinedButton.styleFrom(
              foregroundColor: C.text,
              side: const BorderSide(color: C.line),
            ),
            child: const Text('거절'),
          ),
          const SizedBox(width: 8),
          FilledButton(onPressed: () => onAnswer(true), child: const Text('허락')),
        ],
      ),
    );
  }
}

class _Keys extends StatelessWidget {
  const _Keys({required this.onKey});
  final void Function(String) onKey;

  @override
  Widget build(BuildContext context) {
    Widget key(String label, String data) => Expanded(
      child: Padding(
        padding: const EdgeInsets.symmetric(horizontal: 3),
        child: OutlinedButton(
          onPressed: () => onKey(data),
          style: OutlinedButton.styleFrom(
            foregroundColor: C.text2,
            side: const BorderSide(color: C.line),
            minimumSize: const Size(0, 38),
            padding: EdgeInsets.zero,
            shape: RoundedRectangleBorder(borderRadius: BorderRadius.circular(8)),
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
