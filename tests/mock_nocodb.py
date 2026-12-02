#!/usr/bin/env python3
"""Tiny in-memory stand-in for the NocoDB v2 records API (for local testing of the /api proxy).
Usage: python3 tests/mock_nocodb.py 8899 TOKEN TABLEID"""
import json, sys
from http.server import BaseHTTPRequestHandler, HTTPServer
from urllib.parse import urlparse, parse_qs

PORT, TOKEN, TABLE = int(sys.argv[1]), sys.argv[2], sys.argv[3]
ROWS, NEXT = {}, [1]

class H(BaseHTTPRequestHandler):
    def _send(self, code, obj):
        b = json.dumps(obj).encode()
        self.send_response(code); self.send_header("content-type", "application/json"); self.send_header("content-length", str(len(b))); self.end_headers(); self.wfile.write(b)
    def _ok(self):
        u = urlparse(self.path)
        if u.path != f"/api/v2/tables/{TABLE}/records": self._send(404, {"msg": "bad path " + u.path}); return None
        if self.headers.get("xc-token") != TOKEN: self._send(401, {"msg": "bad token"}); return None
        return u
    def _body(self):
        n = int(self.headers.get("content-length") or 0)
        return json.loads(self.rfile.read(n) or b"null")
    def do_GET(self):
        u = self._ok()
        if not u: return
        q = parse_qs(u.query); lim = int(q.get("limit", ["25"])[0]); off = int(q.get("offset", ["0"])[0])
        rows = list(ROWS.values())[off:off + lim]
        self._send(200, {"list": rows, "pageInfo": {"totalRows": len(ROWS), "isLastPage": off + lim >= len(ROWS)}})
    def do_POST(self):
        if not self._ok(): return
        b = self._body(); items = b if isinstance(b, list) else [b]; out = []
        for it in items:
            i = NEXT[0]; NEXT[0] += 1; it = dict(it); it["Id"] = i; ROWS[i] = it; out.append({"Id": i})
        self._send(200, out if isinstance(b, list) else out[0])
    def do_PATCH(self):
        if not self._ok(): return
        out = []
        for it in self._body():
            ROWS[it["Id"]].update(it); out.append({"Id": it["Id"]})
        self._send(200, out)
    def do_DELETE(self):
        if not self._ok(): return
        out = []
        for it in self._body():
            ROWS.pop(it["Id"], None); out.append({"Id": it["Id"]})
        self._send(200, out)
    def log_message(self, *a): pass

HTTPServer(("127.0.0.1", PORT), H).serve_forever()
