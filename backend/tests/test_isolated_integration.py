"""Run from backend with python -m unittest discover -s tests -v."""

import json
import os
import socket
import subprocess
import threading
import time
import unittest
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from contextlib import contextmanager
from pathlib import Path
from unittest.mock import Mock, patch
from urllib.parse import urlsplit

import requests
import uvicorn


FIXTURES = Path(__file__).resolve().parents[2] / "frontend" / "tests" / "fixtures"
PARKING = json.loads((FIXTURES / "parking.json").read_text(encoding="utf-8"))
FEES = json.loads((FIXTURES / "fees.json").read_text(encoding="utf-8"))


@contextmanager
def frontend_proxy(upstream, client):
    if os.getenv("PARKING_TEST_FRONTEND_PROXY") != "1":
        yield upstream
        return
    with socket.socket() as reservation:
        reservation.bind(("127.0.0.1", 0))
        port = reservation.getsockname()[1]
    env = {**os.environ, "PARKING_LOCAL_UPSTREAM": upstream, "PARKING_ENABLE_REMOTE_REFRESH": "1"}
    env.pop("PARKING_REMOTE_UPSTREAM", None)
    frontend = FIXTURES.parents[1]
    program = """
import {createServer} from 'vite'
const server = await createServer({
  configFile:'vite.remote.config.ts',
  optimizeDeps:{noDiscovery:true,include:[]},
  server:{host:'127.0.0.1',port:Number(process.argv[1]),strictPort:true}
})
process.on('SIGTERM',async()=>{ await server.close(); process.exit(0) })
await server.listen()
"""
    args = ["node", "--input-type=module", "-e", program, str(port)]
    url = f"http://127.0.0.1:{port}"
    with subprocess.Popen(args, cwd=frontend, env=env, stdout=subprocess.DEVNULL) as process:
        try:
            deadline = time.monotonic() + 20
            while process.poll() is None and time.monotonic() < deadline:
                try:
                    if client.get(url, timeout=0.5).ok:
                        break
                except requests.RequestException:
                    pass
                time.sleep(0.1)
            else:
                raise RuntimeError("Isolated Vite proxy did not start")
            assert client.post(url + "/backend/api/parking/refresh", timeout=5).status_code == 405
            assert client.post(url + "/backend/api/notifications", timeout=5).status_code == 404
            yield url + "/backend"
        finally:
            if process.poll() is None:
                process.terminate()
                try:
                    process.wait(timeout=5)
                except subprocess.TimeoutExpired:
                    process.kill()


class FixtureCSE(BaseHTTPRequestHandler):
    def do_GET(self):
        path = urlsplit(self.path).path
        if path.endswith("/ParkingData/la"):
            result = {"m2m:cin": {"con": json.dumps(PARKING)}}
        elif path.endswith("/FeeData"):
            result = {"m2m:cnt": {"m2m:cin": [
                {"ct": "20261202T000000", "con": "{}"},
                {"ct": "20261201T000000", "con": FEES},
            ]}}
        else:
            self.send_error(404)
            return
        data = json.dumps(result).encode()
        self.send_response(200)
        self.send_header("Content-Type", "application/json")
        self.send_header("Content-Length", str(len(data)))
        self.end_headers()
        self.wfile.write(data)

    def log_message(self, *_):
        pass


class IntegrationTest(unittest.TestCase):
    def test_api_read_only_http_reads_notification_and_shared_sse(self):
        with ThreadingHTTPServer(("127.0.0.1", 0), FixtureCSE) as cse:
            thread = threading.Thread(target=cse.serve_forever, daemon=True)
            thread.start()
            try:
                self.verify_api(cse.server_port)
            finally:
                cse.shutdown()
                thread.join(timeout=5)

    def verify_api(self, cse_port):
        local_cse = f"http://127.0.0.1:{cse_port}"
        with patch.dict(os.environ, {
            "PARKING_READ_ONLY": "1",
            "ONEM2M_BASE_URL": local_cse,
            "MN_CSE_BASE_URL": local_cse,
            "ONEM2M_ORIGIN": "synthetic-test",
            "ONEM2M_CROSS_CSE_PATH": "/~/fixture/base/SmartParking",
            "TDX_CLIENT_ID": "",
            "TDX_CLIENT_SECRET": "",
        }):
            from gateway import api_server

        with (
            socket.socket() as listener,
            requests.Session() as client,
            patch.object(api_server, "auto_refresh_loop") as schedule,
            patch.object(api_server, "auto_basic_data_refresh_loop") as basic_schedule,
            patch.object(api_server, "perform_refresh") as refresh,
        ):
            listener.bind(("127.0.0.1", 0))
            url = f"http://127.0.0.1:{listener.getsockname()[1]}"
            server = uvicorn.Server(uvicorn.Config(api_server.app, log_level="error", lifespan="on"))
            thread = threading.Thread(target=server.run, kwargs={"sockets": [listener]}, daemon=True)
            thread.start()
            client.trust_env = False
            try:
                deadline = time.monotonic() + 5
                while not server.started and time.monotonic() < deadline:
                    time.sleep(0.02)
                self.assertTrue(server.started)
                self.assertEqual(client.post(url + "/api/parking/refresh", timeout=5).status_code, 405)
                with frontend_proxy(url, client) as browser_endpoint:
                    self.assertEqual(client.get(browser_endpoint + "/api/parking", timeout=5).json(), PARKING)
                    self.assertEqual(client.get(browser_endpoint + "/api/fees", timeout=5).json(), FEES)
                    with client.get(browser_endpoint + "/api/parking/events", stream=True, timeout=5) as stream:
                        self.assertTrue(stream.headers["Content-Type"].startswith("text/event-stream"))
                        lines = stream.iter_lines(decode_unicode=True)
                        self.assertEqual(next(lines), "event: connected")
                        for snapshot, event in ((PARKING, "parking_updated"), (FEES, "fee_updated")):
                            payload = {"m2m:sgn": {"m2m:nev": {"m2m:rep": {
                                "m2m:cin": {"con": snapshot}
                            }}}}
                            self.assertEqual(client.post(url + "/api/notifications", json=payload, timeout=5).status_code, 200)
                            self.assertEqual(next(line for line in lines if line.startswith("event:")),
                                             f"event: {event}")
                schedule.assert_not_called()
                basic_schedule.assert_not_called()
                refresh.assert_not_called()
            finally:
                server.should_exit = True
                thread.join(timeout=5)

    def test_bootstrap_creates_then_reuses_and_reports_conflicts(self):
        from gateway.init_onem2m import bootstrap, resource_plan, validate_urls

        base = "http://127.0.0.1:8080/base"
        callback = "http://host.docker.internal:8000/api/notifications"
        validate_urls(base, callback)
        with self.assertRaises(ValueError):
            validate_urls("http://192.0.2.1:8080/base", callback)
        plan = list(resource_plan(base, callback))
        session = Mock()
        session.get.return_value.status_code = 404
        session.post.return_value.status_code = 201
        session.post.return_value.headers = {"X-M2M-RSC": "2001"}
        self.assertEqual([status for _, status in bootstrap(session, base, callback, "fixture")],
                         ["created"] * 5)
        self.assertEqual(session.post.call_count, 5)
        session.post.reset_mock()
        session.get.side_effect = [
            Mock(status_code=200, json=Mock(return_value={key: {**fields, "ty": kind}}))
            for _, kind, key, fields in plan
        ]
        self.assertEqual([status for _, status in bootstrap(session, base, callback, "fixture")],
                         ["reused"] * 5)
        session.post.assert_not_called()
        session.get.side_effect = None
        session.get.return_value = Mock(status_code=200, json=Mock(return_value={}))
        with self.assertRaisesRegex(RuntimeError, "conflicts"):
            list(bootstrap(session, base, callback, "fixture"))
