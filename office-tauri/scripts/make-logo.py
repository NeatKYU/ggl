# ggl 로고 그리기: 꼬불꼬불 꼬인 선이 꽃처럼 묶인 매듭 ((3, 5) 원환 매듭)을 수식으로 만들어 SVG로 쓴다.
#   src/assets/logo.svg       밝은 모드: 파랑→보라 바탕에 흰 매듭 (앱 아이콘. 화면 왼쪽 위·설정 로고는 make-icon.sh가 찍은 logo-128.png)
#   src/assets/logo-dark.svg  다크 모드: 남색 바탕에 은은하게 빛나는 하늘·파랑·보라 매듭
#   --phone <폴더>: 폰 앱 아이콘 바탕 그림 (모서리 없이 꽉 찬 네모, mobile/scripts/make-icons.sh가 쓴다)
#     icon.svg 9-1 · icon-dark.svg 9-2 (아이폰 밝게·다크) · icon-android.svg 9-1, 매듭을 2/3로 (안드로이드 적응형 아이콘은 108 중 72만 보인다)
# 선을 짧은 조각으로 잘라 깊이(z) 순서로 그리고, 조각마다 바탕과 같은 칠로 테두리를 먼저 깔아
# 겹치는 곳에서 아래 지나가는 선이 끊겨 보이게(위아래로 엇갈리게) 한다.
# 쓰는 법: cd office-tauri && python3 scripts/make-logo.py && sh scripts/make-icon.sh
import math
import os
import sys

OUT = os.path.join(os.path.dirname(os.path.abspath(__file__)), "..", "src", "assets")
S = 1024
C = S / 2


def hx(c):
    c = c.lstrip("#")
    return [int(c[i:i + 2], 16) for i in (0, 2, 4)]


def mix(a, b, t):
    a = hx(a) if isinstance(a, str) else a
    b = hx(b) if isinstance(b, str) else b
    return [round(a[i] + (b[i] - a[i]) * t) for i in range(3)]


def css(c):
    return "#%02X%02X%02X" % tuple(max(0, min(255, v)) for v in c)


def ramp(stops, t):
    """여러 색 사이를 t(0~1)로"""
    t = max(0.0, min(1.0, t))
    n = len(stops) - 1
    i = min(n - 1, int(t * n))
    return mix(stops[i], stops[i + 1], t * n - i)


def shade(col, z, k=0.3):
    """앞(z 큼)은 밝게, 뒤는 어둡게"""
    return mix(col, [255, 255, 255], z * k) if z > 0 else mix(col, [0, 0, 0], -z * k)


def d(pts):
    return "M" + "L".join("%.1f %.1f" % (p[0], p[1]) for p in pts)


def torus(p, q, R, r, N=3000):
    """원환 매듭 (p, q). 점마다 (x, y, 깊이 -1~1, 진행도 0~1)"""
    pts = []
    for i in range(N):
        s = i / N
        t = s * 2 * math.pi
        rr = R + r * math.cos(q * t)
        pts.append((C + rr * math.cos(p * t), C + rr * math.sin(p * t), math.sin(q * t), s))
    return pts


def chunks(pts, colfn, width, gap, step=8):
    """닫힌 선을 조각으로 자른다. 선은 앞뒤 조각까지 겹쳐 그려서, 이웃 조각의 둥근 테두리 끝이 선을 파먹지 않게 한다."""
    n = len(pts)
    # 테두리 끝(반지름 width/2 + gap)이 선 가장자리를 덮는 길이
    reach = math.sqrt((width / 2 + gap) ** 2 - (width / 2) ** 2) + 4

    def walk(k, dd):
        got = 0.0
        while got < reach:
            a, b = pts[k % n], pts[(k + dd) % n]
            got += math.hypot(b[0] - a[0], b[1] - a[1])
            k += dd
        return k

    out = []
    for i in range(0, n, step):
        end = min(i + step, n)
        seg = [pts[k % n] for k in range(i, end + 1)]
        z = sum(p[2] for p in seg) / len(seg)
        line = [pts[k % n] for k in range(walk(i, -1), walk(end, 1) + 1)]
        out.append((z, seg, line, colfn(seg[len(seg) // 2])))
    return out


def icon(path, note, pts, colfn, *, bg, width, gap, glow=None, under="", defs_extra="", rx=230):
    """bg = (위 색, 아래 색). glow = (cx, cy, r, 색, 불투명도): 바탕 위에 은은한 빛. rx = 바탕 모서리 (0 = 꽉 찬 네모)"""
    top, bottom = bg
    defs = [
        '<linearGradient id="bg" gradientUnits="userSpaceOnUse" x1="0" y1="0" x2="0" y2="1024">'
        '<stop offset="0" stop-color="%s"/><stop offset="1" stop-color="%s"/></linearGradient>' % (top, bottom)
    ]
    if glow:
        gx, gy, gr, gc, go = glow
        defs.append(
            '<radialGradient id="glow" gradientUnits="userSpaceOnUse" cx="%d" cy="%d" r="%d">'
            '<stop offset="0" stop-color="%s" stop-opacity="%.2f"/><stop offset="1" stop-color="%s" stop-opacity="0"/></radialGradient>'
            % (gx, gy, gr, gc, go, gc)
        )
    out = [
        '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 1024 1024">',
        "<!-- %s scripts/make-logo.py가 만든다. 손으로 고치지 말고 스크립트를 고친다. -->" % note,
        "<defs>%s%s</defs>" % ("".join(defs), defs_extra),
        '<rect width="1024" height="1024" rx="%d" fill="url(#bg)"/>' % rx,
    ]
    if glow:
        out.append('<rect width="1024" height="1024" rx="%d" fill="url(#glow)"/>' % rx)
    out.append(under)
    rc = 'fill="none" stroke-linecap="round" stroke-linejoin="round"'
    for z, seg, line, col in sorted(chunks(pts, colfn, width, gap), key=lambda c: c[0]):
        # 바탕과 똑같은 칠로 테두리를 깔아 아래 지나가는 선을 지운다
        out.append('<path d="%s" %s stroke="url(#bg)" stroke-width="%.1f"/>' % (d(seg), rc, width + 2 * gap))
        if glow:
            out.append('<path d="%s" %s stroke="url(#glow)" stroke-width="%.1f"/>' % (d(seg), rc, width + 2 * gap))
        out.append('<path d="%s" %s stroke="%s" stroke-width="%.1f"/>' % (d(line), rc, css(col), width))
    out.append("</svg>")
    with open(path, "w") as f:
        f.write("\n".join(out))


def light(path=os.path.join(OUT, "logo.svg"), note="ggl 로고 (밝은 모드): 파랑→보라 바탕에 흰 매듭.", rx=230, k=1.0):
    """파랑→보라 바탕에 흰 매듭. 뒤로 지나가는 선일수록 연한 보라. k = 매듭 크기 (바탕은 그대로)"""
    white = ["#FFFFFF", "#EAF6FF", "#F1ECFF", "#EAF6FF", "#FFFFFF"]
    icon(
        path,
        note,
        torus(3, 5, 210 * k, 95 * k),
        lambda p: mix(ramp(white, p[3]), hx("#AFC3FF"), max(0.0, -p[2]) * 0.55),
        bg=("#5AA8FF", "#6A5CFF"),
        width=42 * k,
        gap=13 * k,
        rx=rx,
    )


def dark(path=os.path.join(OUT, "logo-dark.svg"), note="ggl 로고 (다크 모드): 남색 바탕에 빛나는 매듭.", rx=230, k=1.0):
    """남색 바탕에 빛나는 매듭. 매듭 아래로 흐린 빛이 번진다"""
    colors = ["#7FE6FF", "#6E9DFF", "#B597FF", "#6E9DFF", "#7FE6FF"]
    knot = torus(3, 5, 210 * k, 95 * k)
    under = (
        '<g filter="url(#blur)" opacity="0.5"><path d="%s" fill="none" stroke="#5D7BFF" stroke-width="%g" stroke-linejoin="round"/></g>'
        % (d(knot + knot[:1]) + "Z", 70 * k)
    )
    icon(
        path,
        note,
        knot,
        lambda p: shade(ramp(colors, p[3]), p[2], 0.22),
        bg=("#232B63", "#0C1030"),
        width=40 * k,
        gap=12 * k,
        glow=(512, C + (500 - C) * k, 420 * k, "#3B4BC8", 0.4),
        under=under,
        defs_extra='<filter id="blur" x="-20%%" y="-20%%" width="140%%" height="140%%"><feGaussianBlur stdDeviation="%g"/></filter>' % (28 * k),
        rx=rx,
    )


if "--phone" in sys.argv:
    to = sys.argv[sys.argv.index("--phone") + 1]
    os.makedirs(to, exist_ok=True)
    light(os.path.join(to, "icon.svg"), "Skein 폰 아이콘 (밝은 모드, 꽉 찬 네모).", rx=0)
    dark(os.path.join(to, "icon-dark.svg"), "Skein 폰 아이콘 (다크 모드, 꽉 찬 네모).", rx=0)
    light(os.path.join(to, "icon-android.svg"), "Skein 안드로이드 적응형 아이콘 바탕 (매듭 2/3).", rx=0, k=2 / 3)
    print("%s 에 icon.svg, icon-dark.svg, icon-android.svg 를 만들었어요" % to)
else:
    light()
    dark()
    print("src/assets/logo.svg, logo-dark.svg 를 새로 만들었어요")
