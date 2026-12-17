// 에이전트 목록: 맥 Skein처럼 프로젝트 폴더별로, 그 아래 터미널. 누르면 그 자리 화면 (agent_page.dart).
// 줄 = 회사 아이콘 + 상태 링 + 이름 한 줄 (2026-12-17 폰 점검 MF1 · MD1: 상태는 글자 없이 링 색 · 점으로만, 맥 목록과 같은 말).
import 'package:flutter/material.dart';

import 'agent_page.dart';
import 'link.dart';
import 'theme.dart';

class AgentsPage extends StatelessWidget {
  const AgentsPage({super.key, required this.link, required this.onForget});
  final Link link;
  final Future<void> Function() onForget;

  Future<void> _forget(BuildContext context) async {
    final ok = await showDialog<bool>(
      context: context,
      builder: (c) => AlertDialog(
        backgroundColor: C.surface,
        title: const Text('이 맥을 지울까요?'),
        content: Text('맥(${link.mac.name})과의 연결을 이 폰에서 지워요. 다시 쓰려면 QR을 새로 찍어야 해요.'),
        actions: [
          TextButton(onPressed: () => Navigator.pop(c, false), child: const Text('그대로 두기')),
          TextButton(
            onPressed: () => Navigator.pop(c, true),
            child: const Text('지우기', style: TextStyle(color: C.ask)),
          ),
        ],
      ),
    );
    if (ok == true) await onForget();
  }

  void _open(BuildContext context, String id) => Navigator.of(context).push(
    MaterialPageRoute(
      builder: (_) => AgentPage(link: link, id: id),
    ),
  );

  @override
  Widget build(BuildContext context) {
    return ListenableBuilder(
      listenable: link,
      builder: (context, _) {
        final agents = link.panes.where((p) => p.agent).toList();
        final shells = link.panes.where((p) => !p.agent).toList();
        final folders = <String>[];
        for (final p in agents) {
          if (!folders.contains(p.folder)) folders.add(p.folder);
        }
        final online = link.state == LinkState.online;
        final waiting = agents.where((p) => p.status == 'blocked').toList();
        return Scaffold(
          appBar: AppBar(
            titleSpacing: 20,
            title: Column(
              crossAxisAlignment: CrossAxisAlignment.start,
              children: [
                const Text('에이전트', style: TextStyle(fontSize: 20, fontWeight: FontWeight.w700)),
                const SizedBox(height: 2),
                _LinkLine(link: link),
              ],
            ),
            actions: [
              PopupMenuButton<String>(
                color: C.surface,
                onSelected: (_) => _forget(context),
                itemBuilder: (_) => [const PopupMenuItem(value: 'forget', child: Text('이 맥 지우기'))],
              ),
            ],
          ),
          body: RefreshIndicator(
            onRefresh: () async => link.wake(),
            child: ListView(
              padding: const EdgeInsets.only(bottom: 40),
              children: [
                if (link.state == LinkState.failed && link.error != null)
                  _Notice(text: link.error!, action: '다시 연결', onTap: () => link.start()),
                // 맥에서 목록을 받기 전 (MF4)
                if (!link.listed && link.state != LinkState.failed)
                  const Padding(
                    padding: EdgeInsets.only(top: 120),
                    child: Column(
                      children: [
                        SizedBox(
                          width: 22,
                          height: 22,
                          child: CircularProgressIndicator(strokeWidth: 2, color: C.muted),
                        ),
                        SizedBox(height: 14),
                        Text('맥의 에이전트를 불러오는 중이에요', style: TextStyle(color: C.muted)),
                      ],
                    ),
                  ),
                // 끊긴 동안은 맥이 마지막으로 알려 준 목록이라 옅게 (MD6). 기다림 안내도 지금 것이 아니라 뺀다
                if (online && waiting.isNotEmpty)
                  _Waiting(count: waiting.length, onTap: () => _open(context, waiting.first.id)),
                if (online && link.listed && link.panes.isEmpty)
                  const Padding(
                    padding: EdgeInsets.all(32),
                    child: Text('맥에 떠 있는 에이전트가 없어요', style: TextStyle(color: C.muted)),
                  ),
                AnimatedOpacity(
                  opacity: online ? 1 : .45,
                  duration: const Duration(milliseconds: 200),
                  child: Column(
                    crossAxisAlignment: CrossAxisAlignment.stretch,
                    children: [
                      for (final f in folders) ...[
                        _Header(f),
                        for (final p in agents.where((p) => p.folder == f))
                          _PaneRow(pane: p, onTap: () => _open(context, p.id)),
                      ],
                      if (shells.isNotEmpty) ...[
                        const _Header('터미널'),
                        for (final p in shells) _PaneRow(pane: p, onTap: () => _open(context, p.id)),
                      ],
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

class _LinkLine extends StatelessWidget {
  const _LinkLine({required this.link});
  final Link link;

  @override
  Widget build(BuildContext context) {
    // 연결하는 중은 회색 (노랑은 일하는 중과 같아서, MD6)
    final (color, text) = switch (link.state) {
      LinkState.online => (C.done, link.relayed ? '${link.mac.name} · 중계로 연결됨' : link.mac.name),
      LinkState.connecting => (C.idle, '${link.mac.name}에 연결하는 중…'),
      _ => (C.idle, '${link.mac.name} · 연결 안 됨'),
    };
    return Row(
      children: [
        Container(
          width: 7,
          height: 7,
          decoration: BoxDecoration(color: color, shape: BoxShape.circle),
        ),
        const SizedBox(width: 6),
        Flexible(
          child: Text(
            text,
            overflow: TextOverflow.ellipsis,
            style: const TextStyle(fontSize: 13, color: C.muted),
          ),
        ),
      ],
    );
  }
}

class _Header extends StatelessWidget {
  const _Header(this.text);
  final String text;

  @override
  Widget build(BuildContext context) {
    return Padding(
      padding: const EdgeInsets.fromLTRB(20, 20, 20, 4),
      child: Text(
        text,
        style: const TextStyle(fontSize: 13, fontWeight: FontWeight.w600, color: C.muted),
      ),
    );
  }
}

class _Notice extends StatelessWidget {
  const _Notice({required this.text, this.action, this.onTap});
  final String text;
  final String? action;
  final VoidCallback? onTap;

  @override
  Widget build(BuildContext context) {
    return Container(
      margin: const EdgeInsets.fromLTRB(16, 12, 16, 0),
      padding: const EdgeInsets.fromLTRB(14, 12, 8, 12),
      decoration: BoxDecoration(
        color: C.surface,
        borderRadius: BorderRadius.circular(10),
        border: Border.all(color: C.line),
      ),
      child: Row(
        children: [
          Expanded(
            child: Text(text, style: const TextStyle(color: C.text2, height: 1.4)),
          ),
          if (action != null) TextButton(onPressed: onTap, child: Text(action!)),
        ],
      ),
    );
  }
}

/// 허락을 기다리는 에이전트가 있다: 누르면 첫 에이전트로 (MD2)
class _Waiting extends StatelessWidget {
  const _Waiting({required this.count, required this.onTap});
  final int count;
  final VoidCallback onTap;

  @override
  Widget build(BuildContext context) {
    return Padding(
      padding: const EdgeInsets.fromLTRB(16, 12, 16, 0),
      child: Material(
        color: C.surface,
        borderRadius: BorderRadius.circular(12),
        child: InkWell(
          borderRadius: BorderRadius.circular(12),
          onTap: onTap,
          child: Container(
            height: 52,
            padding: const EdgeInsets.symmetric(horizontal: 14),
            decoration: BoxDecoration(
              borderRadius: BorderRadius.circular(12),
              border: Border.all(color: C.line),
            ),
            child: Row(
              children: [
                Expanded(
                  child: Text('허락을 기다리는 에이전트가 $count개 있어요', style: const TextStyle(color: C.ask, fontSize: 15)),
                ),
                const Icon(Icons.chevron_right, color: C.ask),
              ],
            ),
          ),
        ),
      ),
    );
  }
}

class _PaneRow extends StatelessWidget {
  const _PaneRow({required this.pane, required this.onTap});
  final Pane pane;
  final VoidCallback onTap;

  @override
  Widget build(BuildContext context) {
    final strong = pane.agent && (pane.status == 'blocked' || pane.status == 'done');
    return InkWell(
      onTap: onTap,
      child: SizedBox(
        height: 54,
        child: Padding(
          padding: const EdgeInsets.symmetric(horizontal: 18),
          child: Row(
            children: [
              pane.agent ? Face(kind: pane.kind, status: pane.status) : const ShellMark(),
              const SizedBox(width: 12),
              Expanded(
                child: Text(
                  pane.name,
                  maxLines: 1,
                  overflow: TextOverflow.ellipsis,
                  style: TextStyle(
                    fontSize: 16,
                    color: pane.agent ? C.text : C.text2,
                    fontWeight: strong ? FontWeight.w600 : FontWeight.w400,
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
