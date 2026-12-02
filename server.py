# -*- coding: utf-8 -*-
"""음성 면접 도우미 로컬 서버.

- 면접관 두뇌: claude -p (Claude 구독 사용, API 키 불필요)
- 면접관 목소리: edge-tts (MS 신경망 한국어 음성, 무료)
실행: python server.py  →  http://localhost:3941
"""
import asyncio
import datetime as dt
import hashlib
import json
import os
import re
import shutil
import subprocess
import sys
import threading
import webbrowser
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from urllib.parse import parse_qs, urlparse

import edge_tts

import prompts

PORT = 3941
BASE = os.path.dirname(os.path.abspath(__file__))
STATIC = os.path.join(BASE, "static")
RESULTS = os.path.join(BASE, "results")
WORK = os.path.join(BASE, ".claude_work")  # 빈 작업 폴더: 다른 프로젝트 설정을 읽지 않게 함
os.makedirs(RESULTS, exist_ok=True)
os.makedirs(WORK, exist_ok=True)

TURN_MODEL = os.environ.get("INTERVIEW_TURN_MODEL", "sonnet")
REPORT_MODEL = os.environ.get("INTERVIEW_REPORT_MODEL", "opus")
MAX_FOLLOW = 2

VOICES = {
    "female": "ko-KR-SunHiNeural",
    "male": "ko-KR-InJoonNeural",
    "male2": "ko-KR-HyunsuMultilingualNeural",
}

CLAUDE = shutil.which("claude") or os.path.expanduser(r"~\.local\bin\claude.exe")
_tts_cache: dict = {}
_tts_lock = threading.Lock()


# ---------------------------------------------------------------- 휴대폰 접속 (접속 열쇠 + Cloudflare 임시 터널)
KEY_FILE = os.path.join(BASE, ".access_key")


def load_access_key() -> str:
    if os.path.isfile(KEY_FILE):
        with open(KEY_FILE, encoding="utf-8") as f:
            k = f.read().strip()
            if len(k) >= 16:
                return k
    import secrets
    k = secrets.token_urlsafe(18)
    with open(KEY_FILE, "w", encoding="utf-8") as f:
        f.write(k)
    return k


ACCESS_KEY = load_access_key()
CLOUDFLARED = shutil.which("cloudflared") or next(
    (p for p in (r"C:\Program Files (x86)\cloudflared\cloudflared.exe", r"C:\Program Files\cloudflared\cloudflared.exe")
     if os.path.isfile(p)), None)


class Tunnel:
    """cloudflared 임시 터널(trycloudflare.com). 서버가 꺼지면 함께 종료."""

    def __init__(self):
        self.proc = None
        self.url = None
        self.lock = threading.Lock()

    def running(self):
        return self.proc is not None and self.proc.poll() is None

    def start(self, timeout=40):
        with self.lock:
            if self.running() and self.url:
                return self.url
            if not CLOUDFLARED:
                raise RuntimeError("cloudflared 미설치")
            self.url = None
            self.proc = subprocess.Popen(
                [CLOUDFLARED, "tunnel", "--no-autoupdate", "--url", f"http://127.0.0.1:{PORT}"],
                stdout=subprocess.PIPE, stderr=subprocess.STDOUT, text=True, encoding="utf-8", errors="replace",
                creationflags=getattr(subprocess, "CREATE_NO_WINDOW", 0),
            )
            found = threading.Event()

            def reader():
                for line in self.proc.stdout:
                    m = re.search(r"https://[a-z0-9-]+\.trycloudflare\.com", line)
                    if m and not self.url:
                        self.url = m.group(0)
                        found.set()
                found.set()

            with open(PID_FILE, "w", encoding="utf-8") as f:
                f.write(str(self.proc.pid))
            threading.Thread(target=reader, daemon=True).start()
            found.wait(timeout)
            if not self.url:
                self.stop_locked()
                raise RuntimeError("터널 주소를 받지 못함 (인터넷 연결 확인)")
            return self.url

    def stop_locked(self):
        if self.proc and self.proc.poll() is None:
            self.proc.terminate()
        self.proc, self.url = None, None

    def stop(self):
        with self.lock:
            self.stop_locked()


TUNNEL = Tunnel()
PID_FILE = os.path.join(BASE, ".claude_work", "tunnel.pid")


def kill_stale_tunnel():
    """창을 강제로 닫아 남은 이전 터널이 있으면 정리."""
    try:
        with open(PID_FILE, encoding="utf-8") as f:
            pid = int(f.read().strip())
        subprocess.run(["taskkill", "/PID", str(pid), "/F"], capture_output=True,
                       creationflags=getattr(subprocess, "CREATE_NO_WINDOW", 0))
    except (OSError, ValueError):
        pass
    try:
        os.remove(PID_FILE)
    except OSError:
        pass


# Cloudflare 고정 주소(선택): .cloudflare.json {"site": "https://...workers.dev"} + .register_key
CF_FILE = os.path.join(BASE, ".cloudflare.json")
REG_KEY_FILE = os.path.join(BASE, ".register_key")


def load_cf():
    try:
        with open(CF_FILE, encoding="utf-8") as f:
            site = json.load(f).get("site", "").rstrip("/")
        with open(REG_KEY_FILE, encoding="utf-8") as f:
            reg = f.read().strip()
        return (site, reg) if site and reg else (None, None)
    except (OSError, ValueError):
        return None, None


CF_SITE, CF_REG_KEY = load_cf()
CF_STATE = {"registered": None, "error": None}


def cf_register(url):
    """고정 주소의 Worker에 현재 터널 주소를 등록(url=None 이면 해제)."""
    if not CF_SITE:
        return
    import urllib.request
    req = urllib.request.Request(
        CF_SITE + "/api/_relay", json.dumps({"url": url}).encode("utf-8"),
        {"Content-Type": "application/json", "X-Register-Key": CF_REG_KEY, "User-Agent": "mock-interview-pc"})
    try:
        with urllib.request.urlopen(req, timeout=15) as r:
            r.read()
        CF_STATE.update(registered=url, error=None)
    except Exception as e:  # noqa: BLE001
        CF_STATE.update(error=str(e))


def connect_phone():
    url = TUNNEL.start()
    cf_register(url)
    return url


def disconnect_phone():
    cf_register(None)
    TUNNEL.stop()


def keep_connected():
    """고정 주소를 쓰는 경우: 서버가 켜져 있는 동안 터널이 끊기면 다시 연결."""
    import time
    while True:
        try:
            if not CF_STATE.get("off") and (not TUNNEL.running() or CF_STATE.get("registered") != TUNNEL.url):
                connect_phone()
        except Exception as e:  # noqa: BLE001
            CF_STATE.update(error=str(e))
        time.sleep(60)


def phone_link_payload():
    url = TUNNEL.url if TUNNEL.running() else None
    if not url:
        return {"running": False, "site": CF_SITE, "error": CF_STATE.get("error")}
    base = CF_SITE if (CF_SITE and CF_STATE.get("registered") == url) else url
    link = f"{base}/?key={ACCESS_KEY}"
    import qrcode
    import qrcode.image.svg
    img = qrcode.make(link, image_factory=qrcode.image.svg.SvgPathImage, box_size=10, border=2)
    svg = img.to_string(encoding="unicode")
    svg = re.sub(r"^<\?xml[^>]*\?>", "", svg).strip()
    return {"running": True, "url": base, "fixed": base == CF_SITE, "link": link, "qr": svg}


# ---------------------------------------------------------------- Claude 호출
def ask_claude(prompt: str, model: str, effort: str, timeout: int) -> str:
    cmd = [
        CLAUDE, "-p",
        "--model", model,
        "--effort", effort,
        "--system-prompt", prompts.SYSTEM_SHORT,
        "--tools", "",
        "--strict-mcp-config",
        "--setting-sources", "local",
        "--no-session-persistence",
        "--output-format", "json",
    ]
    proc = subprocess.run(
        cmd, input=prompt, cwd=WORK, capture_output=True,
        text=True, encoding="utf-8", errors="replace", timeout=timeout,
        creationflags=getattr(subprocess, "CREATE_NO_WINDOW", 0),
    )
    out = (proc.stdout or "").strip()
    try:
        data = json.loads(out)
    except json.JSONDecodeError:
        raise RuntimeError(f"Claude 응답 해석 실패: {(proc.stderr or out)[:300]}")
    if data.get("is_error"):
        raise RuntimeError(f"Claude 오류: {str(data.get('result'))[:300]}")
    return data.get("result", "")


def parse_json_obj(text: str) -> dict:
    text = text.strip()
    text = re.sub(r"^```(?:json)?\s*|\s*```$", "", text)
    try:
        return json.loads(text)
    except json.JSONDecodeError:
        m = re.search(r"\{.*\}", text, re.S)
        if not m:
            raise
        return json.loads(m.group(0))


# ---------------------------------------------------------------- 면접 진행
def count_progress(history: list):
    main_count, follow_count = 0, 0
    for h in history:
        if h.get("role") != "interviewer":
            continue
        if h.get("kind") == "main":
            main_count += 1
            follow_count = 0
        elif h.get("kind") == "follow":
            follow_count += 1
    return main_count, follow_count


def allowed_kinds(history: list, total: int):
    main_count, follow_count = count_progress(history)
    if main_count == 0:
        return ["main"], main_count
    kinds = []
    if follow_count < MAX_FOLLOW:
        kinds.append("follow")
    kinds.append("main" if main_count < total else "end")
    return kinds, main_count


def do_turn(body: dict) -> dict:
    setup = body.get("setup", {})
    history = body.get("history", [])
    total = max(1, min(15, int(setup.get("total", 5))))
    practice = setup.get("mode") == "practice"
    allowed, main_count = allowed_kinds(history, total)

    prompt = prompts.turn_prompt(setup, history, allowed, main_count, total, practice)
    raw = ask_claude(prompt, TURN_MODEL, "low", timeout=120)
    obj = parse_json_obj(raw)

    coaching = obj.get("coaching")
    if not isinstance(coaching, dict):
        coaching = None
    # 모델이 kind/say 를 coaching 안에 잘못 넣는 경우 보정
    if coaching:
        for k in ("kind", "say"):
            v = coaching.pop(k, None)
            if v and not obj.get(k):
                obj[k] = v
    if not practice:
        coaching = None

    kind = obj.get("kind")
    if kind not in allowed:
        kind = allowed[-1]
    say = str(obj.get("say", "")).strip()
    if not say:
        if kind == "end":
            say = "네, 오늘 면접은 여기까지입니다. 수고 많으셨습니다."
        else:
            raise RuntimeError("면접관 발화가 비어 있음")
    return {"kind": kind, "say": say, "coaching": coaching,
            "mainCount": main_count + (1 if kind == "main" else 0), "total": total}


def safe_name(s: str) -> str:
    s = re.sub(r'[\\/:*?"<>|\r\n]+', " ", s or "").strip()
    return s[:30] or "모의면접"


def do_report(body: dict) -> dict:
    setup = body.get("setup", {})
    history = body.get("history", [])
    coachings = body.get("coachings", [])
    if not any(h.get("role") == "candidate" for h in history):
        raise RuntimeError("답변 기록 없음")
    md = ask_claude(prompts.report_prompt(setup, history, setup.get("mode")),
                    REPORT_MODEL, "medium", timeout=600).strip()
    md = re.sub(r"^```(?:markdown|md)?\s*|\s*```$", "", md)

    # 파일 저장: 리포트 + 대화 원문 (+ 연습 모드 코칭)
    now = dt.datetime.now()
    fname = f"{now:%Y-%m-%d_%H%M}_{safe_name(setup.get('org'))}.md"
    lines = [md, "", "---", "", "## 면접 대화 원문", ""]
    for h in history:
        who = "**면접관**" if h.get("role") == "interviewer" else "**나**"
        lines.append(f"- {who}: {h.get('text', '').strip()}")
    if coachings:
        lines += ["", "## 연습 모드 코칭 기록", ""]
        for i, c in enumerate(coachings, 1):
            lines += [f"### 답변 {i}", f"- 잘한 점: {c.get('good', '')}",
                      f"- 고칠 점: {c.get('fix', '')}", f"- 이렇게 말해보기: {c.get('better', '')}", ""]
    with open(os.path.join(RESULTS, fname), "w", encoding="utf-8") as f:
        f.write("\n".join(lines))
    return {"markdown": md, "file": fname}


# ---------------------------------------------------------------- 음성(TTS)
async def _synth(text: str, voice: str, rate: str) -> bytes:
    buf = bytearray()
    comm = edge_tts.Communicate(text, voice, rate=rate)
    async for chunk in comm.stream():
        if chunk["type"] == "audio":
            buf.extend(chunk["data"])
    return bytes(buf)


def tts(text: str, voice_key: str, rate: str) -> bytes:
    voice = VOICES.get(voice_key, VOICES["female"])
    if not re.fullmatch(r"[+-]\d{1,2}%", rate or ""):
        rate = "+0%"
    key = hashlib.sha1(f"{voice}|{rate}|{text}".encode("utf-8")).hexdigest()
    with _tts_lock:
        if key in _tts_cache:
            return _tts_cache[key]
    data = asyncio.run(_synth(text, voice, rate))
    with _tts_lock:
        if len(_tts_cache) > 300:
            _tts_cache.clear()
        _tts_cache[key] = data
    return data


# ---------------------------------------------------------------- HTTP
MIME = {".html": "text/html; charset=utf-8", ".js": "text/javascript; charset=utf-8",
        ".css": "text/css; charset=utf-8", ".svg": "image/svg+xml", ".ico": "image/x-icon"}


class Handler(BaseHTTPRequestHandler):
    def log_message(self, fmt, *args):
        sys.stderr.write("[%s] %s\n" % (dt.datetime.now().strftime("%H:%M:%S"), fmt % args))

    def _send(self, code, body: bytes, ctype: str):
        self.send_response(code)
        self.send_header("Content-Type", ctype)
        self.send_header("Content-Length", str(len(body)))
        self.send_header("Cache-Control", "no-store")
        self.end_headers()
        self.wfile.write(body)

    def _json(self, code, obj):
        self._send(code, json.dumps(obj, ensure_ascii=False).encode("utf-8"), "application/json; charset=utf-8")

    # 이 PC에서 직접 연 요청인지 (터널·다른 기기를 거치지 않음)
    def is_local_direct(self):
        host = (self.headers.get("Host") or "").split(":")[0]
        return (self.client_address[0] in ("127.0.0.1", "::1")
                and not self.headers.get("Cf-Connecting-Ip")
                and not self.headers.get("X-Forwarded-For")
                and host in ("localhost", "127.0.0.1"))

    def authorized(self):
        if self.is_local_direct():
            return True
        import hmac
        given = self.headers.get("X-Access-Key") or ""
        return hmac.compare_digest(given.encode(), ACCESS_KEY.encode())

    def do_GET(self):
        u = urlparse(self.path)
        if u.path.startswith("/api/") and not self.authorized():
            return self._json(401, {"error": "접속 열쇠 필요"})
        if u.path == "/api/tunnel":
            if not self.is_local_direct():
                return self._json(403, {"error": "PC에서만 가능"})
            return self._json(200, phone_link_payload())
        if u.path == "/api/tts":
            q = parse_qs(u.query)
            text = (q.get("text") or [""])[0][:600]
            if not text.strip():
                return self._send(400, b"", "text/plain")
            try:
                audio = tts(text, (q.get("voice") or ["female"])[0], (q.get("rate") or ["+0%"])[0])
                return self._send(200, audio, "audio/mpeg")
            except Exception as e:  # noqa: BLE001
                return self._json(502, {"error": f"음성 생성 실패: {e}"})
        path = "index.html" if u.path in ("/", "") else u.path.lstrip("/")
        full = os.path.normpath(os.path.join(STATIC, path))
        if not full.startswith(STATIC) or not os.path.isfile(full):
            return self._send(404, b"not found", "text/plain")
        with open(full, "rb") as f:
            self._send(200, f.read(), MIME.get(os.path.splitext(full)[1], "application/octet-stream"))

    def do_POST(self):
        u = urlparse(self.path)
        length = int(self.headers.get("Content-Length") or 0)
        try:
            body = json.loads(self.rfile.read(length).decode("utf-8") or "{}")
        except json.JSONDecodeError:
            return self._json(400, {"error": "잘못된 요청"})
        if not self.authorized():
            return self._json(401, {"error": "접속 열쇠 필요"})
        try:
            if u.path in ("/api/tunnel/start", "/api/tunnel/stop"):
                if not self.is_local_direct():
                    return self._json(403, {"error": "PC에서만 가능"})
                if u.path.endswith("start"):
                    CF_STATE["off"] = False
                    connect_phone()
                else:
                    CF_STATE["off"] = True
                    disconnect_phone()
                return self._json(200, phone_link_payload())
            if u.path == "/api/turn":
                return self._json(200, do_turn(body))
            if u.path == "/api/report":
                return self._json(200, do_report(body))
        except subprocess.TimeoutExpired:
            return self._json(504, {"error": "Claude 응답 시간 초과"})
        except Exception as e:  # noqa: BLE001
            return self._json(500, {"error": str(e)})
        return self._json(404, {"error": "없는 주소"})


class SingleServer(ThreadingHTTPServer):
    # 재사용 옵션을 켜면 윈도우에서는 같은 포트에 서버가 여러 개 뜰 수 있어 끔
    allow_reuse_address = False
    daemon_threads = True



def main():
    try:
        server = SingleServer(("127.0.0.1", PORT), Handler)
    except OSError:
        print(f"이미 실행 중 → 브라우저만 엽니다: http://localhost:{PORT}")
        webbrowser.open(f"http://localhost:{PORT}")
        return
    url = f"http://localhost:{PORT}"
    print(f"면접 도우미 실행 중: {url}  (이 창을 닫으면 종료)")
    if "--no-browser" not in sys.argv:
        threading.Timer(0.8, lambda: webbrowser.open(url)).start()
    kill_stale_tunnel()
    import atexit
    atexit.register(disconnect_phone)
    if CF_SITE:
        print(f"휴대폰 고정 주소: {CF_SITE}  (자동 연결 중)")
        threading.Thread(target=keep_connected, daemon=True).start()
    try:
        server.serve_forever()
    finally:
        disconnect_phone()


if __name__ == "__main__":
    main()
