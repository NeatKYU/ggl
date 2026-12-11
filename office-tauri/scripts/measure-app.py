# 앱 하나의 메모리와 CPU를 잰다 (README 「왜 Skein인가」의 비교 표, 2026-12-11).
#
#   python3 scripts/measure-app.py mem <이름> <뿌리 pid,…> <경로 조각,…>
#   python3 scripts/measure-app.py cpu <이름> <뿌리 pid,…> <경로 조각,…> [초 = 60]
#
# 그 앱 몫의 프로세스 = 뿌리 pid + macOS가 그 pid 책임으로 치는 프로세스(WebKit·Electron 도우미 등,
# responsibility_get_pid_responsible_for_pid) + 명령 줄에 경로 조각이 든 프로세스(키퍼·홀더·데몬) + 그 자식.
# 셸과 그 안에서 도는 명령은 뺀다 (앱마다 같은 셸이라).
# 메모리는 Activity Monitor와 같은 phys_footprint(`footprint`), CPU는 그 시간 동안 쓴 CPU 시간 / 시간.
#
# 예 (2026-12-11에 쓴 값):
#   Skein  <앱 pid> "Skein.app/,com.neatkyu.skein/holders/bin/"
#          (키퍼 폴더 전체를 주면 `--settings <키퍼 폴더>/claude-settings.json`으로 띄운 Claude까지 잡힌다)
#   Orca   <앱 pid> "Orca.app/,Application Support/orca/"
#   herdr  <클라이언트 pid>,<서버 pid> ""
import ctypes
import os
import re
import subprocess
import sys
import time

lib = ctypes.CDLL("/usr/lib/libSystem.B.dylib")
responsible = lib.responsibility_get_pid_responsible_for_pid
responsible.restype = ctypes.c_int
responsible.argtypes = [ctypes.c_int]
SHELLS = {"zsh", "-zsh", "bash", "-bash", "sh", "login", "sleep", "fish"}


def processes():
    """pid → (ppid, 이름, 명령 줄). 경로에 빈칸이 있어도 갈리지 않게 이름과 명령 줄을 따로 읽는다"""
    names = subprocess.run(["ps", "-axo", "pid=,ppid=,ucomm="], capture_output=True, text=True).stdout
    lines = subprocess.run(["ps", "-axww", "-o", "pid=,command="], capture_output=True, text=True).stdout
    command = {}
    for line in lines.splitlines():
        m = re.match(r"\s*(\d+)\s+(.*)", line)
        if m:
            command[int(m[1])] = m[2]
    found = {}
    for line in names.splitlines():
        m = re.match(r"\s*(\d+)\s+(\d+)\s+(.*)", line)
        if m:
            found[int(m[1])] = (int(m[2]), m[3].strip(), command.get(int(m[1]), ""))
    return found


def members(roots, parts):
    ps = processes()
    mine = set()
    for pid, (_, _, args) in ps.items():
        if pid == os.getpid() or "measure-app.py" in args or args.startswith(("ps ", "footprint ")):
            continue
        if pid in roots or responsible(pid) in roots or any(p in args[:400] for p in parts):
            mine.add(pid)
    grew = True
    while grew:
        grew = False
        for pid, (parent, name, _) in ps.items():
            if pid not in mine and parent in mine and name not in SHELLS:
                mine.add(pid)
                grew = True
    return {p: ps[p] for p in sorted(mine) if ps[p][1] not in SHELLS}


def footprint(pid):
    out = subprocess.run(["footprint", "-f", "bytes", "-p", str(pid)], capture_output=True, text=True).stdout
    m = re.search(r"phys_footprint:\s*(\d+)", out)
    return int(m[1]) if m else 0


def cpu_seconds(pid):
    out = subprocess.run(["ps", "-o", "time=", "-p", str(pid)], capture_output=True, text=True).stdout.strip()
    if not out:
        return None
    total = 0.0
    for part in out.replace("-", ":").split(":"):
        total = total * 60 + float(part)
    return total


def main():
    mode, name = sys.argv[1], sys.argv[2]
    roots = {int(x) for x in sys.argv[3].split(",") if x}
    parts = [p for p in sys.argv[4].split(",") if p]
    found = members(roots, parts)
    if mode == "mem":
        rows = sorted(((footprint(pid), pid, n) for pid, (_, n, _) in found.items()), reverse=True)
        for size, pid, n in rows:
            print(f"  {size / 1048576:8.1f} MB  {pid:>6}  {n}")
        print(f"{name}: 메모리 {sum(r[0] for r in rows) / 1048576:.1f} MB (프로세스 {len(rows)}개)")
    else:
        secs = float(sys.argv[5]) if len(sys.argv) > 5 else 60.0
        before = {pid: cpu_seconds(pid) for pid in found}
        time.sleep(secs)
        used = 0.0
        for pid, start in before.items():
            end = cpu_seconds(pid)
            if start is not None and end is not None:
                used += end - start
        print(f"{name}: {secs:.0f}초 평균 CPU {used / secs * 100:.2f}% (프로세스 {len(found)}개)")


if __name__ == "__main__":
    main()
