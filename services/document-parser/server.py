"""Internal HTTP boundary: fixed byte upload, no URLs, paths or user credentials."""

from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
import hmac
import json
import os
from pathlib import Path
import re
import select
import socket
import signal
import subprocess
import sys
import tempfile
import threading
import time
from urllib.parse import parse_qs, urlsplit

TOKEN = os.environ.get("DOCUMENT_PARSER_TOKEN", "")
SLOTS = threading.BoundedSemaphore(2)
MAX_BYTES = 50 * 1024 * 1024
ENGINE_TIMEOUT = 100


# Kill process group.
def kill_process_group(process):
    try:
        os.killpg(process.pid, signal.SIGKILL)
    except ProcessLookupError:
        pass
    process.wait()


# Run engine.
def run_engine(path, extension, pages, characters, output, cancelled=None):
    with output.open("wb") as stream:
        process = subprocess.Popen(
            [
                sys.executable,
                str(Path(__file__).with_name("engine.py")),
                str(path),
                extension,
                str(pages),
                str(characters),
            ],
            stdout=stream,
            stderr=subprocess.DEVNULL,
            start_new_session=True,
            env={
                **{
                    key: value
                    for key, value in os.environ.items()
                    if key
                    in {
                        "PATH",
                        "LANG",
                        "LC_ALL",
                        "TESSDATA_PREFIX",
                        "OMP_THREAD_LIMIT",
                        "PYTHONDONTWRITEBYTECODE",
                        "SYSTEMROOT",
                    }
                },
                "TMPDIR": str(path.parent),
            },
        )
        try:
            deadline = time.monotonic() + ENGINE_TIMEOUT
            while process.poll() is None:
                if cancelled is not None and cancelled():
                    return {"error": "PROCESSING_CANCELLED"}
                remaining = deadline - time.monotonic()
                if remaining <= 0:
                    return {"error": "PROCESSING_TIMEOUT"}
                try:
                    process.wait(timeout=min(0.25, remaining))
                except subprocess.TimeoutExpired:
                    pass
        finally:
            # Also reap descendants if the Python decoder crashed while OCR was running.
            kill_process_group(process)
    if process.returncode or output.stat().st_size > 4 * 1024 * 1024:
        return {"error": "PARSE_FAILED"}
    try:
        result = json.loads(output.read_text(encoding="utf-8"))
    except (ValueError, UnicodeError):
        return {"error": "PARSE_FAILED"}
    if not isinstance(result, dict) or not ("sections" in result or "error" in result):
        return {"error": "PARSE_FAILED"}
    return result


class BoundedHTTPServer(ThreadingHTTPServer):
    """Bound header readers as well as decoder processes; cap slow client lifetime."""

    daemon_threads = True

    #   init  .
    def __init__(self, *args, **kwargs):
        self.connections = threading.BoundedSemaphore(8)
        super().__init__(*args, **kwargs)

    # Get request.
    def get_request(self):
        request, address = super().get_request()
        request.settimeout(15)
        return request, address

    # Process request.
    def process_request(self, request, client_address):
        if not self.connections.acquire(blocking=False):
            self.shutdown_request(request)
            return
        try:
            super().process_request(request, client_address)
        except BaseException:
            self.connections.release()
            raise

    # Process request thread.
    def process_request_thread(self, request, client_address):
        try:
            super().process_request_thread(request, client_address)
        finally:
            self.connections.release()

    # Handle error.
    def handle_error(self, *_args):
        # Native/HTTP failures must not print request bodies or parser details.
        pass


class Handler(BaseHTTPRequestHandler):
    # Log message.
    def log_message(self, *_args):
        pass

    # Reply.
    def reply(self, status, value):
        body = json.dumps(value).encode()
        self.send_response(status)
        self.send_header("Content-Type", "application/json")
        self.send_header("Content-Length", str(len(body)))
        self.send_header("Cache-Control", "no-store")
        self.send_header("X-Content-Type-Options", "nosniff")
        self.send_header("Connection", "close")
        self.end_headers()
        try:
            self.wfile.write(body)
        except (BrokenPipeError, ConnectionResetError):
            pass

    # Peer closed.
    def peer_closed(self):
        # Internal TS fetch never half-closes the request before receiving a response.
        # Stop consuming a decoder slot once that transport has gone away.
        try:
            readable, _, _ = select.select([self.connection], [], [], 0)
            return bool(readable) and not self.connection.recv(
                1, socket.MSG_PEEK | socket.MSG_DONTWAIT
            )
        except (ConnectionError, OSError):
            return True

    # Do GET.
    def do_GET(self):
        self.reply(200 if self.path == "/health" else 404, {"ok": self.path == "/health"})

    # Do POST.
    def do_POST(self):
        self.close_connection = True
        authentication = self.headers.get_all("Authorization", [])
        if (
            not TOKEN
            or len(authentication) != 1
            or not hmac.compare_digest(
                authentication[0].encode("utf-8"), ("Bearer " + TOKEN).encode("utf-8")
            )
        ):
            return self.reply(401, {"error": "UNAUTHORIZED"})
        if not SLOTS.acquire(blocking=False):
            return self.reply(429, {"error": "BUSY"})
        try:
            url = urlsplit(self.path)
            query = parse_qs(url.query, strict_parsing=True, max_num_fields=3)
            if set(query) != {"extension", "maxPages", "maxCharacters"} or any(
                len(value) != 1 for value in query.values()
            ):
                raise ValueError("Invalid query")
            extension = query["extension"][0]
            pages = int(query["maxPages"][0])
            characters = int(query["maxCharacters"][0])
            lengths = self.headers.get_all("Content-Length", [])
            if len(lengths) != 1 or not re.fullmatch(r"[0-9]{1,9}", lengths[0]):
                raise ValueError("Invalid length")
            size = int(lengths[0])
            if (
                url.path != "/parse"
                or url.scheme
                or url.netloc
                or url.fragment
                or extension not in {"pdf", "png", "jpg", "jpeg"}
                or not 1 <= pages <= 500
                or not 1000 <= characters <= 200000
                or not 0 < size <= MAX_BYTES
                or self.headers.get("Transfer-Encoding")
                or self.headers.get("Content-Type") != "application/octet-stream"
            ):
                raise ValueError("Invalid request")
            with tempfile.TemporaryDirectory() as directory:
                path = Path(directory) / "input"
                with path.open("wb") as file:
                    remaining = size
                    deadline = time.monotonic() + 15
                    while remaining:
                        budget = deadline - time.monotonic()
                        if budget <= 0:
                            raise TimeoutError("Upload timeout")
                        self.connection.settimeout(budget)
                        chunk = self.rfile.read1(min(65536, remaining))
                        if not chunk:
                            raise ValueError("Incomplete body")
                        file.write(chunk)
                        remaining -= len(chunk)
                result = run_engine(
                    path,
                    extension,
                    pages,
                    characters,
                    Path(directory) / "result.json",
                    self.peer_closed,
                )
                self.reply(422 if "error" in result else 200, result)
        except (ValueError, KeyError):
            self.reply(400, {"error": "INVALID_REQUEST"})
        except OSError:
            self.reply(422, {"error": "PARSE_FAILED"})
        finally:
            SLOTS.release()


if __name__ == "__main__":
    if not re.fullmatch(r"[\x21-\x7e]{32,}", TOKEN):
        raise SystemExit(
            "Configure DOCUMENT_PARSER_TOKEN with at least 32 visible ASCII characters"
        )
    languages = subprocess.check_output(
        ["tesseract", "--list-langs"], stderr=subprocess.DEVNULL
    ).decode()
    if not {"eng", "chi_sim"}.issubset(set(languages.splitlines())):
        raise SystemExit("Missing OCR language packs")
    subprocess.run([sys.executable, "-c", "import PIL, pypdfium2"], check=True)
    BoundedHTTPServer(("0.0.0.0", 8090), Handler).serve_forever()
