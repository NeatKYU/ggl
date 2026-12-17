// 에이전트 목록: 맥 Skein처럼 프로젝트 폴더별로, 그 아래 터미널. 누르면 그 자리 화면 (agent_page.dart).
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
        content: Text('${link.mac.name}과(와)의 연결을 이 폰에서 지워요. 다시 쓰려면 QR을 새로 찍어야 해요.'),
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
        final waiting = agents.where((p) => p.status == 'blocked').length;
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
              padding: const EdgeInsets.only(bottom: 32),
              children: [
                if (link.state == LinkState.failed && link.error != null)
                  _Notice(text: link.error!, action: '다시 연결', onTap: () => link.start()),
                if (waiting > 0) _Notice(text: '허락을 기다리는 에이전트가 $waiting개 있어요', color: C.ask),
                if (link.state == LinkState.online && link.panes.isEmpty)
                  const Padding(
                    padding: EdgeInsets.all(32),
                    child: Text('맥에 떠 있는 에이전트가 없어요', style: TextStyle(color: C.muted)),
                  ),
                for (final f in folders) ...[
                  _Header(f),
                  for (final p in agents.where((p) => p.folder == f)) _PaneRow(link: link, pane: p),
                ],
                if (shells.isNotEmpty) ...[const _Header('터미널'), for (final p in shells) _PaneRow(link: link, pane: p)],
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
    final (color, text) = switch (link.state) {
      LinkState.online => (C.done, link.relayed ? '${link.mac.name} · 중계로 연결됨' : link.mac.name),
      LinkState.connecting => (C.work, '${link.mac.name}에 연결하는 중…'),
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
      padding: const EdgeInsets.fromLTRB(20, 22, 20, 6),
      child: Text(
        text,
        style: const TextStyle(fontSize: 13, fontWeight: FontWeight.w600, color: C.muted),
      ),
    );
  }
}

class _Notice extends StatelessWidget {
  const _Notice({required this.text, this.action, this.onTap, this.color = C.text2});
  final String text;
  final String? action;
  final VoidCallback? onTap;
  final Color color;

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
            child: Text(text, style: TextStyle(color: color, height: 1.4)),
          ),
          if (action != null) TextButton(onPressed: onTap, child: Text(action!)),
        ],
      ),
    );
  }
}

class _PaneRow extends StatelessWidget {
  const _PaneRow({required this.link, required this.pane});
  final Link link;
  final Pane pane;

  @override
  Widget build(BuildContext context) {
    final sub = pane.agent ? statusText(pane.status) : (pane.program != null ? '${pane.program} 도는 중' : '셸');
    return InkWell(
      onTap: () => Navigator.of(context).push(
        MaterialPageRoute(
          builder: (_) => AgentPage(link: link, id: pane.id),
        ),
      ),
      child: Padding(
        padding: const EdgeInsets.symmetric(horizontal: 20, vertical: 12),
        child: Row(
          children: [
            pane.agent ? StatusDot(pane.status) : const Icon(Icons.terminal, size: 14, color: C.muted),
            const SizedBox(width: 14),
            Expanded(
              child: Column(
                crossAxisAlignment: CrossAxisAlignment.start,
                children: [
                  Text(
                    pane.name,
                    maxLines: 1,
                    overflow: TextOverflow.ellipsis,
                    style: const TextStyle(fontSize: 16, color: C.text),
                  ),
                  const SizedBox(height: 2),
                  Text(sub, style: TextStyle(fontSize: 13, color: pane.status == 'blocked' ? C.ask : C.muted)),
                ],
              ),
            ),
            const Icon(Icons.chevron_right, color: C.line),
          ],
        ),
      ),
    );
  }
}
