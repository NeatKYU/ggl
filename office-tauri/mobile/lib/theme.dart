// 색: 맥 Skein의 어두운 테마(app.css)와 같다. 상태 색은 herdr·Skein과 같은 catppuccin mocha.
import 'package:flutter/material.dart';
import 'package:xterm/xterm.dart';

class C {
  static const bg = Color(0xff212224);
  static const surface = Color(0xff2c2d31);
  static const surface2 = Color(0xff33353b);
  static const line = Color(0xff3e4147);
  static const text = Color(0xffedebe7);
  static const text2 = Color(0xffbdb8b0);
  static const muted = Color(0xff9c9890);
  static const brand = Color(0xffe48a69);
  static const work = Color(0xfff9e2af);
  static const ask = Color(0xfff38ba8);
  static const done = Color(0xff94e2d5);
  static const idle = Color(0xff7f849c);
}

Color statusColor(String s) => switch (s) {
  'working' || 'quiet' => C.work,
  'blocked' => C.ask,
  'done' => C.done,
  _ => C.idle,
};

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
        borderSide: const BorderSide(color: C.brand),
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

/// 상태 점: 쉼은 빈 동그라미 (Skein과 같다)
class StatusDot extends StatelessWidget {
  const StatusDot(this.status, {super.key, this.size = 10});
  final String status;
  final double size;

  @override
  Widget build(BuildContext context) {
    final c = statusColor(status);
    final hollow = status != 'working' && status != 'quiet' && status != 'blocked' && status != 'done';
    return Container(
      width: size,
      height: size,
      decoration: BoxDecoration(
        shape: BoxShape.circle,
        color: hollow ? null : c,
        border: hollow ? Border.all(color: c, width: 1.6) : null,
      ),
    );
  }
}
