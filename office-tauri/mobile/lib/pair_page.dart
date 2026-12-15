// 맥 등록: 맥의 Skein 설정 › 폰 연결 › 폰 등록하기에서 띄운 QR을 찍는다.
import 'package:flutter/material.dart';
import 'package:mobile_scanner/mobile_scanner.dart';

import 'store.dart';
import 'theme.dart';

class PairPage extends StatefulWidget {
  const PairPage({super.key, required this.busy, required this.error, required this.onText});
  final bool busy;
  final String? error;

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
          padding: const EdgeInsets.fromLTRB(24, 48, 24, 24),
          child: Column(
            crossAxisAlignment: CrossAxisAlignment.start,
            children: [
              const Text(
                'Skein',
                style: TextStyle(fontSize: 34, fontWeight: FontWeight.w700, color: C.text, letterSpacing: 2),
              ),
              const SizedBox(height: 8),
              const Text('맥의 에이전트를 폰에서 보고, 글을 보내고, 허락해요.', style: TextStyle(fontSize: 16, color: C.text2)),
              const SizedBox(height: 40),
              const _Step(n: '1', text: '맥과 폰을 같은 Wi-Fi에 연결해요'),
              const _Step(n: '2', text: '맥의 Skein에서 설정 › 폰 연결 › QR 띄우기를 눌러요'),
              const _Step(n: '3', text: '아래 단추를 눌러 맥 화면의 QR을 찍어요'),
              if (widget.error != null) ...[
                const SizedBox(height: 20),
                Container(
                  width: double.infinity,
                  padding: const EdgeInsets.all(14),
                  decoration: BoxDecoration(
                    color: C.ask.withValues(alpha: .12),
                    borderRadius: BorderRadius.circular(10),
                  ),
                  child: Text(widget.error!, style: const TextStyle(color: C.ask, height: 1.4)),
                ),
              ],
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

  @override
  Widget build(BuildContext context) {
    return Padding(
      padding: const EdgeInsets.only(bottom: 16),
      child: Row(
        crossAxisAlignment: CrossAxisAlignment.start,
        children: [
          Container(
            width: 26,
            height: 26,
            alignment: Alignment.center,
            decoration: const BoxDecoration(color: C.surface2, shape: BoxShape.circle),
            child: Text(
              n,
              style: const TextStyle(color: C.text, fontWeight: FontWeight.w600),
            ),
          ),
          const SizedBox(width: 12),
          Expanded(
            child: Padding(
              padding: const EdgeInsets.only(top: 3),
              child: Text(text, style: const TextStyle(color: C.text, fontSize: 15, height: 1.35)),
            ),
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
