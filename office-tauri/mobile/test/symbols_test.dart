import 'package:flutter_test/flutter_test.dart';
import 'package:skein_mobile/agent_page.dart';

void main() {
  test('D2Coding에 없는 Claude 기호를 한 칸짜리 글자로 바꾼다', () {
    expect(swapSymbols('⏺ 답이에요'), '● 답이에요');
    expect(swapSymbols('  ⎿  (timeout 10m)'), '  └  (timeout 10m)');
    expect(
      swapSymbols('⏵⏵ bypass permissions on · ⏸ plan mode · ⧉ 3 lines'),
      '▸▸ bypass permissions on · ‖ plan mode · □ 3 lines',
    );
    expect(swapSymbols('그대로 ✻ ✳ ─'), '그대로 ✻ ✳ ─');
  });
}
