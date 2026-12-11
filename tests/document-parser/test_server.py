"""Protocol tests use no OCR engine and never impersonate integration success."""

import importlib.util
import os
from http.client import HTTPConnection
from pathlib import Path
import threading
import unittest

spec = importlib.util.spec_from_file_location(
    "parser_server",
    (
        Path(os.environ["PARSER_SOURCE"])
        if "PARSER_SOURCE" in os.environ
        else Path(__file__).parents[2] / "services/document-parser"
    )
    / "server.py",
)
server_module = importlib.util.module_from_spec(spec)
spec.loader.exec_module(server_module)


class BoundaryTests(unittest.TestCase):
    # Prepare isolated test resources.
    def setUp(self):
        server_module.TOKEN = "test-only-service-token-123456789012345"
        self.server = server_module.BoundedHTTPServer(("127.0.0.1", 0), server_module.Handler)
        self.thread = threading.Thread(target=self.server.serve_forever, daemon=True)
        self.thread.start()

    # Release test resources.
    def tearDown(self):
        self.server.shutdown()
        self.server.server_close()
        self.thread.join()

    # Request.
    def request(self, path, token=None, body=b"file"):
        connection = HTTPConnection("127.0.0.1", self.server.server_port, timeout=3)
        connection.request(
            "POST",
            path,
            body=body,
            headers={"Authorization": token or "", "Content-Type": "application/octet-stream"},
        )
        response = connection.getresponse()
        result = response.status, response.read()
        connection.close()
        return result

    # Verify unauthenticated denied.
    def test_unauthenticated_denied(self):
        self.assertEqual(self.request("/parse")[0], 401)

    # Verify url import and invalid limits denied.
    def test_url_import_and_invalid_limits_denied(self):
        token = "Bearer " + server_module.TOKEN
        for path in [
            "/parse?url=http://example.com",
            "/parse?extension=png&maxPages=0&maxCharacters=1000",
            "/parse?extension=exe&maxPages=1&maxCharacters=1000",
            "/parse?extension=png&extension=jpg&maxPages=1&maxCharacters=1000",
            "/parse?extension=png&maxPages=1&maxCharacters=1000&url=http://example.com",
        ]:
            self.assertEqual(self.request(path, token)[0], 400)

    # Verify request directory is removed on success and failure.
    def test_request_directory_is_removed_on_success_and_failure(self):
        from unittest.mock import patch

        for result in [{"sections": [{"text": "test text"}]}, {"error": "OCR_NO_TEXT"}]:
            paths = []

            # Fake engine.
            def fake_engine(path, *_args):
                paths.append(path.parent)
                self.assertEqual(path.read_bytes(), b"test bytes")
                return result

            with patch.object(server_module, "run_engine", side_effect=fake_engine):
                status, _ = self.request(
                    "/parse?extension=png&maxPages=1&maxCharacters=1000",
                    "Bearer " + server_module.TOKEN,
                    b"test bytes",
                )
            self.assertEqual(status, 422 if "error" in result else 200)
            # reply bytes may reach the client just before the request context exits.
            import time

            for _ in range(100):
                if not paths[0].exists():
                    break
                time.sleep(0.005)
            self.assertFalse(paths[0].exists())

    # Verify http disconnect stops process and cleans files.
    def test_http_disconnect_stops_process_and_cleans_files(self):
        import tempfile
        import time
        from unittest.mock import patch

        with tempfile.TemporaryDirectory() as directory:
            root = Path(directory)
            (root / "engine.py").write_text("import time; time.sleep(10)")
            started = threading.Event()
            processes = []
            request_directories = []
            real_popen = server_module.subprocess.Popen

            # Observe process.
            def observe_process(arguments, **kwargs):
                process = real_popen(arguments, **kwargs)
                processes.append(process)
                request_directories.append(Path(arguments[2]).parent)
                started.set()
                return process

            with patch.object(server_module, "__file__", str(root / "server.py")):
                with patch.object(server_module.subprocess, "Popen", side_effect=observe_process):
                    connection = HTTPConnection("127.0.0.1", self.server.server_port, timeout=3)
                    try:
                        connection.request(
                            "POST",
                            "/parse?extension=png&maxPages=1&maxCharacters=1000",
                            body=b"test bytes",
                            headers={
                                "Authorization": "Bearer " + server_module.TOKEN,
                                "Content-Type": "application/octet-stream",
                            },
                        )
                        self.assertTrue(started.wait(2))
                    finally:
                        connection.close()
                    self.assertNotEqual(processes[0].wait(timeout=2), 0)
                    for _ in range(100):
                        if not request_directories[0].exists():
                            break
                        time.sleep(0.005)
                    self.assertFalse(request_directories[0].exists())

    # Verify busy denied before reading file.
    def test_busy_denied_before_reading_file(self):
        server_module.SLOTS.acquire()
        server_module.SLOTS.acquire()
        try:
            self.assertEqual(self.request("/parse", "Bearer " + server_module.TOKEN)[0], 429)
        finally:
            server_module.SLOTS.release()
            server_module.SLOTS.release()


class ProcessBoundaryTests(unittest.TestCase):
    # Verify decoder does not receive service credentials.
    def test_decoder_does_not_receive_service_credentials(self):
        import os
        import tempfile
        from unittest.mock import patch

        with tempfile.TemporaryDirectory() as directory:
            root = Path(directory)
            (root / "engine.py").write_text(
                'import json, os; print(json.dumps({"sections": [], "hasToken": "DOCUMENT_PARSER_TOKEN" in os.environ}))'
            )
            with patch.object(server_module, "__file__", str(root / "server.py")):
                with patch.dict(os.environ, {"DOCUMENT_PARSER_TOKEN": "test-only-private-token"}):
                    result = server_module.run_engine(
                        root / "input", "png", 1, 1000, root / "output"
                    )
            self.assertFalse(result["hasToken"])

    # Verify timeout terminates decoder group.
    def test_timeout_terminates_decoder_group(self):
        import tempfile
        from unittest.mock import patch

        with tempfile.TemporaryDirectory() as directory:
            root = Path(directory)
            (root / "engine.py").write_text("import time; time.sleep(10)")
            with patch.object(server_module, "__file__", str(root / "server.py")):
                with patch.object(server_module, "ENGINE_TIMEOUT", 0.05):
                    result = server_module.run_engine(
                        root / "input", "png", 1, 1000, root / "output"
                    )
            self.assertEqual(result, {"error": "PROCESSING_TIMEOUT"})

    # Verify cancelled transport terminates decoder.
    def test_cancelled_transport_terminates_decoder(self):
        import tempfile
        from unittest.mock import patch

        with tempfile.TemporaryDirectory() as directory:
            root = Path(directory)
            (root / "engine.py").write_text("import time; time.sleep(10)")
            with patch.object(server_module, "__file__", str(root / "server.py")):
                result = server_module.run_engine(
                    root / "input", "png", 1, 1000, root / "output", lambda: True
                )
            self.assertEqual(result, {"error": "PROCESSING_CANCELLED"})

    # Verify malformed decoder output is internal parse failure.
    def test_malformed_decoder_output_is_internal_parse_failure(self):
        import tempfile
        from unittest.mock import patch

        with tempfile.TemporaryDirectory() as directory:
            root = Path(directory)
            (root / "engine.py").write_text('print("invalid-json")')
            with patch.object(server_module, "__file__", str(root / "server.py")):
                result = server_module.run_engine(root / "input", "png", 1, 1000, root / "output")
            self.assertEqual(result, {"error": "PARSE_FAILED"})


if __name__ == "__main__":
    unittest.main()
