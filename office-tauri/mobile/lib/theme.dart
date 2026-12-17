// 색: 맥 Skein의 어두운 테마(app.css)와 같다. 상태 색은 herdr·Skein과 같은 catppuccin mocha.
import 'package:flutter/material.dart';
import 'package:xterm/xterm.dart';

class C {
  static const bg = Color(0xff212224);
  static const surface = Color(0xff2c2d31);
  static const surface2 = Color(0xff33353b);
  static const line = Color(0xff3e4147);

  /// 입력칸 초점 테두리 · 인용 줄 (맥 --line-2, 2026-12-17 폰 점검 MF3: 주황 테두리는 늘 켜져 있어서 회색으로)
  static const line2 = Color(0xff4d5159);

  /// 내 말풍선 (맥 --brand-soft)
  static const soft = Color(0xff47342d);

  /// 답 안의 코드 바탕
  static const code = Color(0xff232427);
  static const text = Color(0xffedebe7);
  static const text2 = Color(0xffbdb8b0);
  static const muted = Color(0xff9c9890);
  static const brand = Color(0xffe48a69);
  static const work = Color(0xfff9e2af);
  static const ask = Color(0xfff38ba8);
  static const done = Color(0xff94e2d5);
  static const idle = Color(0xff7f849c);

  /// 고친 줄 수 (+N)
  static const add = Color(0xffa6e3a1);
}

Color statusColor(String s) => switch (s) {
  'working' || 'quiet' => C.work,
  'blocked' => C.ask,
  'done' => C.done,
  _ => C.idle,
};

/// 화면에는 쓰지 않는다 (상태는 링 색 · 점으로만, 2026-12-17 폰 점검 MF1). 읽어 주기(Semantics)에만
String statusText(String s) => switch (s) {
  'working' || 'quiet' => '일하는 중',
  'blocked' => '허락을 기다려요',
  'done' => '끝났어요',
  'idle' => '쉬는 중',
  _ => '모름',
};

ThemeData skeinTheme() {
  final scheme = ColorScheme.fromSeed(
    seedColor: C.brand,
    brightness: Brightness.dark,
  ).copyWith(surface: C.bg, primary: C.brand, onPrimary: const Color(0xff1d1410), secondary: C.brand, outline: C.line);
  return ThemeData(
    colorScheme: scheme,
    scaffoldBackgroundColor: C.bg,
    appBarTheme: const AppBarTheme(
      backgroundColor: C.bg,
      foregroundColor: C.text,
      elevation: 0,
      scrolledUnderElevation: 0,
    ),
    dividerColor: C.line,
    inputDecorationTheme: InputDecorationTheme(
      filled: true,
      fillColor: C.surface,
      isDense: true,
      contentPadding: const EdgeInsets.symmetric(horizontal: 14, vertical: 12),
      border: OutlineInputBorder(
        borderRadius: BorderRadius.circular(10),
        borderSide: const BorderSide(color: C.line),
      ),
      enabledBorder: OutlineInputBorder(
        borderRadius: BorderRadius.circular(10),
        borderSide: const BorderSide(color: C.line),
      ),
      focusedBorder: OutlineInputBorder(
        borderRadius: BorderRadius.circular(10),
        borderSide: const BorderSide(color: C.line2),
      ),
      hintStyle: const TextStyle(color: C.muted),
    ),
  );
}

/// 대화창 색: 맥 Skein 대화창(AgentTerminal.tsx의 DARK)과 같다
const termTheme = TerminalTheme(
  cursor: Color(0xffe48a69),
  selection: Color(0x40e48a69),
  foreground: Color(0xffcdd6f4),
  background: Color(0xff2c2d31),
  black: Color(0xff585a6e),
  red: Color(0xfff38ba8),
  green: Color(0xffa6e3a1),
  yellow: Color(0xfff9e2af),
  blue: Color(0xff89b4fa),
  magenta: Color(0xfff5c2e7),
  cyan: Color(0xff94e2d5),
  white: Color(0xffbac2de),
  brightBlack: Color(0xff6c6f85),
  brightRed: Color(0xfff38ba8),
  brightGreen: Color(0xffa6e3a1),
  brightYellow: Color(0xfff9e2af),
  brightBlue: Color(0xff89b4fa),
  brightMagenta: Color(0xfff5c2e7),
  brightCyan: Color(0xff94e2d5),
  brightWhite: Color(0xffa6adc8),
  searchHitBackground: Color(0xfff9e2af),
  searchHitBackgroundCurrent: Color(0xffe48a69),
  searchHitForeground: Color(0xff1e1e2e),
);

/// 에이전트 얼굴: 회사 아이콘 + 상태 링 (맥 Skein 목록 · 접은 도크와 같은 말, 2026-12-17 폰 점검 MD1 · MD3).
/// 허락 기다림 · 끝남(안 읽음)은 링 바깥 모서리에 7px 점 (아이콘을 가리지 않는다), 쉬는 에이전트는 아이콘을 옅게.
/// 폰에는 Claude · Codex 아이콘만 있다 (맥 brandIcons.tsx를 96px로 찍은 것). 다른 에이전트는 로봇 아이콘
class Face extends StatelessWidget {
  const Face({super.key, required this.kind, required this.status, this.size = 30});
  final String kind, status;
  final double size;

  @override
  Widget build(BuildContext context) {
    final quiet = status != 'working' && status != 'quiet' && status != 'blocked' && status != 'done';
    final ring = statusColor(status);
    final icon = size * .56;
    final asset = switch (kind) {
      'claude' => 'assets/brand/claude.png',
      'codex' => 'assets/brand/codex.png',
      _ => null,
    };
    return Semantics(
      label: statusText(status),
      child: SizedBox(
        width: size + 4,
        height: size + 4,
        child: Stack(
          clipBehavior: Clip.none,
          alignment: Alignment.center,
          children: [
            Container(
              width: size,
              height: size,
              alignment: Alignment.center,
              decoration: BoxDecoration(
                shape: BoxShape.circle,
                color: C.surface,
                border: Border.all(color: ring, width: quiet ? 1.5 : 2),
              ),
              child: Opacity(
                opacity: quiet ? .55 : 1,
                child: asset != null
                    ? Image.asset(asset, width: icon, height: icon)
                    : Icon(Icons.smart_toy_outlined, size: icon, color: C.text2),
              ),
            ),
            if (status == 'blocked' || status == 'done')
              Positioned(
                right: -2,
                top: -2,
                child: Container(
                  width: 11,
                  height: 11,
                  decoration: BoxDecoration(
                    color: ring,
                    shape: BoxShape.circle,
                    border: Border.all(color: C.bg, width: 2),
                  ),
                ),
              ),
          ],
        ),
      ),
    );
  }
}

/// 터미널 자리 (에이전트 없이 셸만): 얼굴과 같은 크기의 아이콘
class ShellMark extends StatelessWidget {
  const ShellMark({super.key, this.size = 30});
  final double size;

  @override
  Widget build(BuildContext context) => SizedBox(
    width: size + 4,
    height: size + 4,
    child: const Icon(Icons.terminal, size: 18, color: C.muted, semanticLabel: '터미널'),
  );
}
