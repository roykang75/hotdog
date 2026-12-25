#!/usr/bin/env python3
"""테스트 페이지용 로컬 서버. 저장소 루트를 그대로 서빙하고 몇 개 경로만 따로 처리한다.

    python3 test/server.py [port]      # 기본 8765
    → http://127.0.0.1:8765/test/      # 전체 실행
"""
import http.server
import os
import re
import sys

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
PORT = int(sys.argv[1]) if len(sys.argv) > 1 else 8765


class Handler(http.server.SimpleHTTPRequestHandler):
    def __init__(self, *args, **kwargs):
        super().__init__(*args, directory=ROOT, **kwargs)

    def log_message(self, *args):
        pass

    def end_headers(self):
        self.send_header('Cache-Control', 'no-store')
        super().end_headers()

    def do_GET(self):
        path = self.path.split('?')[0]
        if path == '/watch':  # YouTube 영상 페이지 흉내 (content script는 pathname이 /watch일 때만 자막 기능을 켠다)
            return self.send_file('test/pages/watch.html', 'text/html; charset=utf-8')
        if path == '/timedtext':  # 자막 응답 흉내: ?kind=json3|srv1|srv3
            kind = re.search(r'kind=(\w+)', self.path)
            return self.send_file(f'test/fixtures/sub.{kind.group(1) if kind else "json3"}', 'text/plain; charset=utf-8')
        return super().do_GET()

    def send_file(self, rel, content_type):
        with open(os.path.join(ROOT, rel), 'rb') as f:
            data = f.read()
        self.send_response(200)
        self.send_header('Content-Type', content_type)
        self.send_header('Content-Length', str(len(data)))
        self.end_headers()
        self.wfile.write(data)


if __name__ == '__main__':
    print(f'http://127.0.0.1:{PORT}/test/')
    http.server.ThreadingHTTPServer(('127.0.0.1', PORT), Handler).serve_forever()
