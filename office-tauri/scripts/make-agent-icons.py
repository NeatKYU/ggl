#!/usr/bin/env python3
"""scripts/agent-icons/ 의 공식 아이콘들을 src/agentIcons.ts 로 묶는다: python3 scripts/make-agent-icons.py

SVG는 viewBox와 안쪽 그림만 남긴다 (제목·크기·style은 뺀다). 맨 바깥 <svg>의 fill·fill-rule은 안쪽 <g>로 옮긴다.
PNG는 data: 주소로. 출처와 라이선스는 scripts/agent-icons/README.md.
"""
import base64
import json
import re
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
SRC = ROOT / "scripts" / "agent-icons"
OUT = ROOT / "src" / "agentIcons.ts"
KEEP = ("fill", "fill-rule", "clip-rule", "stroke", "stroke-width", "stroke-linecap", "stroke-linejoin")


def svg_icon(text: str) -> dict:
    text = re.sub(r"<\?xml.*?\?>", "", text, flags=re.S)
    text = re.sub(r"<!--.*?-->", "", text, flags=re.S)
    m = re.search(r"<svg\b([^>]*)>(.*)</svg>", text, flags=re.S)
    if not m:
        raise ValueError("svg가 아니에요")
    attrs = dict(re.findall(r'([\w:-]+)="([^"]*)"', m.group(1)))
    body = re.sub(r"<title>.*?</title>", "", m.group(2), flags=re.S)
    body = re.sub(r">\s+<", "><", body).strip()
    keep = " ".join(f'{k}="{attrs[k]}"' for k in KEEP if k in attrs)
    if keep:
        body = f"<g {keep}>{body}</g>"
    return {"viewBox": attrs.get("viewBox", "0 0 24 24"), "body": body}


def main() -> None:
    icons = {}
    for f in sorted(SRC.iterdir()):
        if f.suffix == ".svg":
            icons[f.stem] = svg_icon(f.read_text())
        elif f.suffix == ".png":
            icons[f.stem] = {"img": "data:image/png;base64," + base64.b64encode(f.read_bytes()).decode()}
    lines = [
        "// 에이전트마다 회사의 공식 아이콘. scripts/make-agent-icons.py가 scripts/agent-icons/에서 만든다. 손으로 고치지 말 것.",
        "// 출처·라이선스는 scripts/agent-icons/README.md (lobe-icons MIT 외). Claude·Codex는 brandIcons.tsx.",
        "export type AgentIcon = { viewBox: string; body: string } | { img: string };",
        "",
        "export const AGENT_ICONS: Record<string, AgentIcon> = {",
    ]
    for k, v in icons.items():
        lines.append(f"  {json.dumps(k)}: {json.dumps(v, ensure_ascii=False)},")
    lines.append("};")
    OUT.write_text("\n".join(lines) + "\n")
    print(f"{OUT.relative_to(ROOT)}: {len(icons)}개, {OUT.stat().st_size // 1024}KB")


if __name__ == "__main__":
    main()
