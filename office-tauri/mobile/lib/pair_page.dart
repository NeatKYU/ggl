// 맥 등록: 맥의 Skein 설정 › 폰 연결 › 폰 등록하기에서 띄운 QR을 찍는다.
import 'package:flutter/material.dart';
import 'package:mobile_scanner/mobile_scanner.dart';

import 'store.dart';
import 'theme.dart';

class PairPage extends StatefulWidget {
  const PairPage({super.key, required this.busy, required this.error, this.hint, required this.onText});
  final bool busy;
  final String? error;

  /// 기다리는 동안의 안내 (아이폰 로컬 네트워크 허락 등): 오류가 아니라 회색 상자 (2026-12-17 폰 점검 MF2)
  final String? hint;

  /// 찍은 QR 글
  final void Function(String text) onText;

  @override
  State<PairPage> createState() => _PairPageState();
}

class _PairPageState extends State<PairPage> {
  @override
  void initState() {
    super.initState();
    // 아이폰의 로컬 네트워크 허락 창을 QR을 찍기 전에 띄운다
    askLocalNetwork();
  }

  Future<void> scan() async {
    final text = await Navigator.of(context).push<String>(MaterialPageRoute(builder: (_) => const ScanPage()));
    if (text != null && mounted) widget.onText(text);
  }

  @override
  Widget build(BuildContext context) {
    return Scaffold(
      body: SafeArea(
        child: Padding(
          padding: const EdgeInsets.fromLTRB(24, 40, 24, 24),
          child: Column(
            crossAxisAlignment: CrossAxisAlignment.start,
            children: [
              // 앱 아이콘 + 글자 로고 (맥 설정 맨 위와 같은 것, MD5)
              Row(
                children: [
                  ClipRRect(
                    borderRadius: BorderRadius.circular(12),
                    child: Image.asset('assets/brand/logo.png', width: 48, height: 48),
                  ),
                  const SizedBox(width: 12),
                  Image.asset('assets/brand/wordmark.png', height: 30, semanticLabel: 'Skein'),
                ],
              ),
              const SizedBox(height: 18),
              const Text('맥의 에이전트를 폰에서 보고, 글을 보내고, 허락해요.', style: TextStyle(fontSize: 16, color: C.text2, height: 1.4)),
              const SizedBox(height: 32),
              const _Step(n: '1', text: '맥과 폰을 같은 Wi-Fi에 연결해요'),
              const _Step(n: '2', text: '맥의 Skein에서 설정 › 폰 연결 › QR 띄우기를 눌러요'),
              const _Step(n: '3', text: '아래 단추를 눌러 맥 화면의 QR을 찍어요'),
              if (widget.hint != null && widget.error == null)
                Container(
                  width: double.infinity,
                  margin: const EdgeInsets.only(top: 10),
                  padding: const EdgeInsets.all(14),
                  decoration: BoxDecoration(color: C.surface, borderRadius: BorderRadius.circular(12)),
                  child: Text(widget.hint!, style: const TextStyle(color: C.text2, height: 1.45)),
                ),
              if (widget.error != null)
                Container(
                  width: double.infinity,
                  margin: const EdgeInsets.only(top: 10),
                  padding: const EdgeInsets.all(14),
                  decoration: BoxDecoration(
                    color: C.ask.withValues(alpha: .12),
                    borderRadius: BorderRadius.circular(12),
                  ),
                  child: Text(widget.error!, style: const TextStyle(color: C.ask, height: 1.45)),
                ),
              const Spacer(),
              SizedBox(
                width: double.infinity,
                height: 52,
                child: FilledButton.icon(
                  onPressed: widget.busy ? null : scan,
                  icon: widget.busy
                      ? const SizedBox(width: 18, height: 18, child: CircularProgressIndicator(strokeWidth: 2))
                      : const Icon(Icons.qr_code_scanner),
                  label: Text(widget.busy ? '맥에 연결하는 중…' : 'QR 찍기', style: const TextStyle(fontSize: 16)),
                ),
              ),
            ],
          ),
        ),
      ),
    );
  }
}

class _Step extends StatelessWidget {
  const _Step({required this.n, required this.text});
  final String n, text;

  // 번호는 동그라미 없이 (MD5: 동그라미 자리만큼 글이 좁아져 2단계 글이 「눌러 / 요」로 한 글자만 넘어갔다)
  @override
  Widget build(BuildContext context) {
    return Padding(
      padding: const EdgeInsets.only(bottom: 14),
      child: Row(
        crossAxisAlignment: CrossAxisAlignment.start,
        children: [
          SizedBox(
            width: 22,
            child: Text(n, style: const TextStyle(color: C.muted, fontSize: 15, height: 1.4)),
          ),
          Expanded(
            child: Text(text, style: const TextStyle(color: C.text, fontSize: 15, height: 1.4)),
          ),
        ],
      ),
    );
  }
}

/// 카메라로 QR을 찍어 그 글을 돌려준다
class ScanPage extends StatefulWidget {
  const ScanPage({super.key});

  @override
  State<ScanPage> createState() => _ScanPageState();
}

class _ScanPageState extends State<ScanPage> {
  bool done = false;

  @override
  Widget build(BuildContext context) {
    return Scaffold(
      appBar: AppBar(title: const Text('QR 찍기')),
      body: Stack(
        children: [
          MobileScanner(
            onDetect: (capture) {
              final text = capture.barcodes
                  .map((b) => b.rawValue)
                  .whereType<String>()
                  .where((t) => t.startsWith('skein://'))
                  .firstOrNull;
              if (text == null || done) return;
              done = true;
              Navigator.of(context).pop(text);
            },
          ),
          // 맞출 네모 (MF5: 문구는 「네모 안에」인데 그리는 게 없었다). 알아보는 곳은 화면 전체 그대로라 네모 밖이어도 찍힌다
          const Positioned.fill(
            child: IgnorePointer(child: CustomPaint(painter: _ScanFrame())),
          ),
          const Align(
            alignment: Alignment.bottomCenter,
            child: Padding(
              padding: EdgeInsets.all(28),
              child: Text(
                '맥 화면의 QR을 네모 안에 맞춰 주세요',
                style: TextStyle(color: Colors.white, fontSize: 15, shadows: [Shadow(blurRadius: 8)]),
              ),
            ),
          ),
        ],
      ),
    );
  }
}

/// 가운데 둥근 네모 (폭의 70%, 280pt까지) 밖은 어둡게
class _ScanFrame extends CustomPainter {
  const _ScanFrame();

  @override
  void paint(Canvas canvas, Size size) {
    final side = (size.width * .7).clamp(160.0, 280.0);
    final box = RRect.fromRectAndRadius(
      Rect.fromCenter(center: size.center(Offset(0, -size.height * .04)), width: side, height: side),
      const Radius.circular(18),
    );
    final dim = Path()
      ..fillType = PathFillType.evenOdd
      ..addRect(Offset.zero & size)
      ..addRRect(box);
    canvas.drawPath(dim, Paint()..color = const Color(0x8c000000));
    canvas.drawRRect(
      box,
      Paint()
        ..style = PaintingStyle.stroke
        ..strokeWidth = 2.5
        ..color = Colors.white,
    );
  }

  @override
  bool shouldRepaint(_ScanFrame old) => false;
}
