# Skein 글자 로고 그리기: SKEIN (Outfit 400, 자간 0.3em) + 「여러 올을 두 가닥으로 접어 조금 꼰 실」 밑줄 (아이콘 색).
# 캔버스 「ggl 꼬글꼬글 아이콘 시안」의 6-3 (2026-12-08에 고름). 설정 화면 맨 위에 아이콘과 나란히 쓴다.
#   src/assets/wordmark.svg       밝은 테마: 남색 글자, 아이콘 색(하늘·파랑·보라·분홍·살구) 실
#   src/assets/wordmark-dark.svg  어두운 테마: 밝은 글자, 한 단계 밝은 실
# 글꼴 없이도 똑같이 보이게 글자는 선(외곽선)으로 넣는다. 외곽선과 글자 사이 간격(커닝 포함)은 Outfit 400에서 뽑았다
# (Google Fonts Outfit v15, SIL Open Font License, 1000 = 글자 크기). 시안은 크롬이 그린 글자라 같은 자리에 오게 맞췄다.
# 밑줄: 실 한 바퀴를 길게 접어 꼰 타래 (양 끝은 접힌 고리). 앞으로 보이는 「/」 반 바퀴를 위 층에 그리고,
# 위 층 둘레를 가면(mask)으로 지워 아래 층에 틈을 낸다 (어떤 바탕에도 된다). 실을 따라 색이 바뀌고 색 길이는 들쭉날쭉하다.
# 단위: 글자 크기 100. 글자 칸 폭 396.1 (글자 넓이 276.1 + 자간 30 × 4), 글자 칸 위에서 87이 글자 바닥선,
# 글자 칸 아래 16에 밑줄 (시안의 글자 크기 × 0.16). 그림은 글자 꼭대기부터 자른다.
# 쓰는 법: cd office-tauri && python3 scripts/make-wordmark.py
import math
import os

OUT = os.path.join(os.path.dirname(os.path.abspath(__file__)), "..", "src", "assets")

# ── 글자 ──
# Outfit 400 외곽선 (글꼴 단위, y는 위로). 앞 글자 너비는 커닝 뒤 값 (K 다음 E가 18 당겨진다)
GLYPHS = [
    ("S", 555, "M275 -10Q193 -10 135.0 20.0Q77 50 32 107L96 171Q129 125 172.0 101.5Q215 78 278 78Q340 78 377.5 105.0"
               "Q415 132 415 179Q415 218 397.0 242.0Q379 266 348.5 281.5Q318 297 282.0 309.5Q246 322 210.0 336.5"
               "Q174 351 144.0 372.5Q114 394 95.5 429.0Q77 464 77 517Q77 576 105.5 617.5Q134 659 183.5 681.5"
               "Q233 704 295 704Q363 704 417.0 677.5Q471 651 505 608L441 544Q410 580 374.5 598.0Q339 616 293 616"
               "Q237 616 204.0 591.5Q171 567 171 523Q171 488 189.5 466.5Q208 445 238.0 430.0Q268 415 304.5 402.5"
               "Q341 390 377.0 375.0Q413 360 443.0 337.0Q473 314 491.5 277.5Q510 241 510 186Q510 94 446.5 42.0"
               "Q383 -10 275 -10Z"),
    ("K", 648, "M511 0 161 362 504 694H626L256 338V390L636 0ZM82 0V694H176V0Z"),
    ("E", 590, "M82 0V694H176V0ZM146 0V86H544V0ZM146 314V396H511V314ZM146 608V694H539V608Z"),
    ("I", 258, "M82 0V694H176V0Z"),
    ("N", 710, "M82 0V694H148L176 585V0ZM562 0 136 569 148 694 575 126ZM562 0 534 103V694H628V0Z"),
]
FS = 100            # 글자 크기
TRACK = 0.3 * FS    # 자간
BASE = 87.0         # 글자 칸 위에서 바닥선까지 (줄 높이 1, 글꼴 위 1000 · 아래 260)
TOP = 16.0          # 그림 위쪽: S 꼭대기(704 → 16.6)에서 조금 위
GAP = 0.16 * FS     # 글자 칸과 밑줄 사이
INK = {"light": "#1D2040", "dark": "#F1F0F7"}

# ── 밑줄 (실) ──
W, X0, X1 = 396.1, 3.2, 387.9     # 밑줄 폭 = 글자 칸 폭, 실은 글자 잉크 폭 (S 왼쪽 ~ N 오른쪽)
PAL = {"light": ["#4FB3FF", "#4E7BFF", "#5B4CF0", "#9B6BFF", "#F06BB4", "#FF9F7A"],
       "dark": ["#7FD3FF", "#7FA2FF", "#8C80FF", "#B79BFF", "#FF8DC7", "#FFB89C"]}
ORDERS = [[0, 3, 1, 4, 2, 5], [4, 1, 5, 2, 0, 3], [2, 5, 3, 0, 4, 1], [5, 2, 0, 3, 1, 4]]  # 올마다 색 순서
FIBERS = [-3.0, -1.0, 1.0, 3.0]   # 한 가닥 안의 올 (가닥 가운데에서 떨어진 거리)
FW = 2.1                          # 올 굵기
A = 5.5                           # 꼬임 진폭
TWISTS = 7                        # 반 바퀴 수
CUT = 1.4                         # 위 층 둘레의 틈
BLOCK = 24                        # 색 토막 길이 (0.7~1.4배로 들쭉날쭉)
BLEND = 0.45                      # 색 한 토막에서 다음 색으로 섞여 넘어가는 몫


def loop(half, step=1.0):
    """접어 꼰 실 한 바퀴의 가운데 선: [(x, y, 층, 조각)] 층은 'top'(앞으로 보이는 / 반 바퀴) 또는 'bot'"""
    xa, xb = X0 + A + half, X1 - A - half
    Lh = (xb - xa) / TWISTS
    yc = A + half + 1
    th = lambda x: math.pi / 2 + math.pi * (x - xa) / Lh
    m = int((xb - xa) / step)
    k = max(8, int(math.pi * A / step))
    pts = []
    for i in range(m + 1):                       # 가닥 a: 왼쪽 → 오른쪽, 반 바퀴 h가 짝수면 /
        x = xa + (xb - xa) * i / m
        h = min(int((x - xa) / Lh), TWISTS - 1)
        pts.append((x, yc + A * math.sin(th(x)), "top" if h % 2 == 0 else "bot", ("a", h)))
    a0 = -90 if math.sin(th(xb)) < 0 else 90      # 오른쪽 고리: 끝난 자리(위나 아래)에서 오른쪽으로 돌아 반대편으로
    for i in range(1, k):
        a = math.radians(a0 - 2 * a0 * i / k)
        pts.append((xb + A * math.cos(a), yc + A * math.sin(a), "bot", ("R",)))
    for i in range(m + 1):                       # 가닥 b: 오른쪽 → 왼쪽, 반 바퀴 h가 홀수면 /
        x = xb - (xb - xa) * i / m
        h = min(int((x - xa) / Lh), TWISTS - 1)
        pts.append((x, yc - A * math.sin(th(x)), "top" if h % 2 == 1 else "bot", ("b", h)))
    for i in range(1, k):                        # 왼쪽 고리: 위에서 왼쪽으로 돌아 아래로 (처음 자리로)
        a = math.radians(-90 - 180 * i / k)
        pts.append((xa + A * math.cos(a), yc + A * math.sin(a), "bot", ("L",)))
    return pts, yc


def offset(pts, o):
    """진행 방향 왼쪽으로 o만큼 민 선 (닫힌 고리)"""
    out, N = [], len(pts)
    for i, p in enumerate(pts):
        (px, py), (nx, ny) = pts[i - 1][:2], pts[(i + 1) % N][:2]
        dx, dy = nx - px, ny - py
        L = math.hypot(dx, dy) or 1
        out.append((p[0] + o * dy / L, p[1] - o * dx / L) + p[2:])
    return out


def hexrgb(h):
    return tuple(int(h[i:i + 2], 16) for i in (1, 3, 5))


def mix(a, b, t):
    a, b = hexrgb(a), hexrgb(b)
    return "#%02X%02X%02X" % tuple(round(x + (y - x) * t) for x, y in zip(a, b))


def blocks(total, seed, pal, order):
    """색 토막: [(시작, 길이, 색)] 길이는 BLOCK의 0.7~1.4배로 들쭉날쭉 (손으로 물들인 실처럼).
    고리는 닫혀 있으니 토막들을 한 바퀴 길이에 딱 맞게 늘이고, 마지막 토막은 첫 색으로 섞여 넘어간다"""
    lens, j = [], 0
    while sum(lens) < total or len(lens) % len(order) == 1:   # 마지막 색이 첫 색과 같지 않게
        r = (math.sin(j * 12.9898 + seed * 78.233) * 43758.5453) % 1
        lens.append(BLOCK * (0.7 + 0.7 * r)); j += 1
    k = total / sum(lens)
    out, u = [], 0.0
    for j, L in enumerate(lens):
        out.append((u, L * k, pal[order[j % len(order)]]))
        u += L * k
    return out


def color(u, bl):
    for i, (s, L, c) in enumerate(bl):
        if s <= u < s + L:
            f = (u - s) / L
            if f < 1 - BLEND:
                return c
            return mix(c, bl[(i + 1) % len(bl)][2], (f - (1 - BLEND)) / BLEND)
    return bl[0][2]


def pieces(fp, acc):
    """같은 층 · 같은 조각으로 이어진 점들 → [(층, 조각, [(x, y, u)])]. 다음 조각 첫 점을 하나 더 붙여 틈 없이 잇는다"""
    out, N = [], len(fp)
    for i in range(N):
        x, y, lay, pid = fp[i]
        if not out or out[-1][1] != pid:
            if out:
                out[-1][2].append((x, y, acc[i]))
            out.append((lay, pid, []))
        out[-1][2].append((x, y, acc[i]))
    x, y = fp[0][:2]
    out[-1][2].append((x, y, acc[-1] + math.hypot(x - fp[-1][0], y - fp[-1][1])))
    return out


def gradient(gid, piece, bl):
    """조각 하나를 칠할 그러데이션: 반 바퀴는 x를, 끝 고리는 y를 따라간다 (둘 다 한 방향으로만 간다)"""
    lay, pid, p = piece
    ax = 0 if pid[0] in ("a", "b") else 1
    c0, c1 = p[0][ax], p[-1][ax]
    u0, u1 = p[0][2], p[-1][2]
    us = [u0] + [u for s, L, _ in bl for u in (s, s + L * (1 - BLEND)) if u0 < u < u1] + [u1]

    def coord(u):  # 조각을 따라 u인 자리의 x(또는 y)
        for a, b in zip(p, p[1:]):
            if a[2] <= u <= b[2]:
                t = (u - a[2]) / ((b[2] - a[2]) or 1)
                return a[ax] + (b[ax] - a[ax]) * t
        return p[-1][ax]
    stops = "".join('<stop offset="%.3f" stop-color="%s"/>' % (min(1, max(0, (coord(u) - c0) / ((c1 - c0) or 1))), color(u, bl))
                    for u in sorted(us))
    v = ('x1="%.2f" y1="0" x2="%.2f" y2="0"' % (c0, c1)) if ax == 0 else ('x1="0" y1="%.2f" x2="0" y2="%.2f"' % (c0, c1))
    return '<linearGradient id="%s" gradientUnits="userSpaceOnUse" %s>%s</linearGradient>' % (gid, v, stops)


def poly(p):
    return "M" + " L".join("%.1f %.1f" % (q[0], q[1]) for q in p)


def underline(theme):
    """밑줄 실: (defs, 그림, 높이)"""
    half = (max(FIBERS) - min(FIBERS) + FW) / 2
    pts, yc = loop(half)
    acc = [0.0]
    for a, b in zip(pts, pts[1:]):
        acc.append(acc[-1] + math.hypot(b[0] - a[0], b[1] - a[1]))
    total = acc[-1] + math.hypot(pts[0][0] - pts[-1][0], pts[0][1] - pts[-1][1])   # 한 바퀴 길이
    defs, layers = [], {"bot": [], "top": []}
    for fi, o in enumerate(FIBERS):
        fp = offset(pts, o) if o else pts
        bl = blocks(total, fi + 1, PAL[theme], ORDERS[fi % len(ORDERS)])
        for pc in pieces(fp, acc):
            gid = "g%d" % len(defs)
            defs.append(gradient(gid, pc, bl))
            layers[pc[0]].append('<path d="%s" stroke="url(#%s)"/>' % (poly(pc[2]), gid))
    # 위 층(앞으로 보이는 반 바퀴) 둘레를 가면으로 지워 아래 층에 틈을 낸다
    tops = {}
    for x, y, lay, pid in pts:
        if lay == "top":
            tops.setdefault(pid, []).append((x, y))
    cut = "".join('<path d="%s"/>' % poly(p) for p in tops.values())
    H = yc * 2
    mask = ('<mask id="m" maskUnits="userSpaceOnUse" x="0" y="0" width="%.1f" height="%.2f">'
            '<rect width="%.1f" height="%.2f" fill="#fff"/><g fill="none" stroke="#000" stroke-width="%.2f">%s</g></mask>'
            % (W, H, W, H, half * 2 + CUT * 2, cut))
    body = ('<g fill="none" stroke-width="%.2f" stroke-linecap="round" stroke-linejoin="round">'
            '<g mask="url(#m)">%s</g>%s</g>' % (FW, "".join(layers["bot"]), "".join(layers["top"])))
    return "".join(defs) + mask, body, H


def wordmark(theme):
    defs, line, h = underline(theme)
    glyphs, x = [], 0.0
    for _, adv, d in GLYPHS:
        glyphs.append('<path transform="translate(%.1f %.1f) scale(%.2f %.2f)" d="%s"/>' % (x, BASE - TOP, FS / 1000, -FS / 1000, d))
        x += adv * FS / 1000 + TRACK
    box = x - TRACK                               # 마지막 자간은 빼고 (시안의 margin-right: -0.3em)
    assert abs(box - W) < 0.05, box
    y_line = FS + GAP - TOP
    height = y_line + h
    return ('<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 %.1f %.2f" width="%.1f" height="%.2f" role="img" aria-label="Skein">\n'
            '<!-- Skein 글자 로고 (%s): SKEIN + 꼰 실 밑줄. scripts/make-wordmark.py가 만든다. 손으로 고치지 말고 스크립트를 고친다. -->\n'
            '<defs>%s</defs>\n<g fill="%s">%s</g>\n<g transform="translate(0 %.2f)">%s</g>\n</svg>\n'
            % (W, height, W, height, "밝은 테마" if theme == "light" else "어두운 테마", defs, INK[theme], "".join(glyphs), y_line, line))


for theme, name in (("light", "wordmark.svg"), ("dark", "wordmark-dark.svg")):
    path = os.path.join(OUT, name)
    doc = wordmark(theme)
    with open(path, "w") as f:
        f.write(doc)
    print(os.path.relpath(path), "%.1fKB" % (len(doc.encode()) / 1024))
