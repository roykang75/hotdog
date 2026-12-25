#!/usr/bin/env python3
"""테스트를 창 없는 Chrome으로 한 번에 실행한다. 실패가 있으면 종료 코드 1.

    python3 test/run.py

Chrome 위치를 못 찾으면 환경 변수 CHROME 에 실행 파일 경로를 준다.
"""
import html
import os
import re
import shutil
import socket
import subprocess
import sys
import tempfile
import time

HERE = os.path.dirname(os.path.abspath(__file__))
CANDIDATES = [
    os.environ.get('CHROME'),
    '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome',
    '/Applications/Chromium.app/Contents/MacOS/Chromium',
    shutil.which('google-chrome'),
    shutil.which('google-chrome-stable'),
    shutil.which('chromium'),
    shutil.which('chromium-browser'),
]


def free_port():
    with socket.socket() as s:
        s.bind(('127.0.0.1', 0))
        return s.getsockname()[1]


def wait_for_port(port, timeout=10):
    deadline = time.time() + timeout
    while time.time() < deadline:
        with socket.socket() as s:
            if s.connect_ex(('127.0.0.1', port)) == 0:
                return
        time.sleep(0.1)
    raise SystemExit('test server did not start')


# test/index.html 과 같은 목록. 창 없는 Chrome의 가상 시간은 다른 출처 iframe을 끝까지
# 기다려 주지 않아서, 여기서는 페이지를 하나씩 따로 연다.
PAGES = [
    ('페이지 번역 · 요약 · FAB', 'http://127.0.0.1:{port}/test/pages/page.html'),
    ('표 레이아웃 페이지', 'http://127.0.0.1:{port}/test/pages/table.html'),
    ('팝업', 'http://127.0.0.1:{port}/test/pages/popup.html'),
    ('background.js', 'http://127.0.0.1:{port}/test/pages/background.html'),
    ('youtube-main.js', 'http://127.0.0.1:{port}/test/pages/ymain.html'),
    ('YouTube 자막', 'http://youtube.com.localhost:{port}/watch?v=test'),
]


def run_page(chrome, url):
    with tempfile.TemporaryDirectory() as profile:
        # --virtual-time-budget: 페이지의 타이머·요청이 모두 끝날 때까지 기다린 뒤 DOM을 출력한다
        out = subprocess.run(
            [chrome, '--headless=new', '--disable-gpu', '--no-sandbox', '--no-first-run',
             f'--user-data-dir={profile}', '--virtual-time-budget=120000', '--dump-dom', url],
            capture_output=True, text=True, timeout=180).stdout
    found = re.search(r'<pre id="test-results"[^>]*>(.*?)</pre>', out, re.S)
    return html.unescape(found.group(1)).strip() if found else ''


def main():
    chrome = next((c for c in CANDIDATES if c and os.path.exists(c)), None)
    if not chrome:
        raise SystemExit('Chrome not found. Set CHROME=/path/to/chrome')

    port = free_port()
    server = subprocess.Popen([sys.executable, os.path.join(HERE, 'server.py'), str(port)],
                              stdout=subprocess.DEVNULL)
    passed = failed = 0
    try:
        wait_for_port(port)
        for name, url in PAGES:
            text = run_page(chrome, url.format(port=port))
            total = re.search(r'(\d+) passed, (\d+) failed$', text)
            if not total:
                failed += 1
                print(f'FAIL  {name}: no result (the page did not finish)')
                continue
            passed += int(total.group(1))
            failed += int(total.group(2))
            print(f'{name}: {total.group(0)}')
            for line in re.findall(r'^FAIL .*(?:\n {6}.*)?', text, re.M):
                print('  ' + line)
    finally:
        server.terminate()

    print(f'\n{passed} passed, {failed} failed')
    sys.exit(0 if passed and not failed else 1)


if __name__ == '__main__':
    main()
