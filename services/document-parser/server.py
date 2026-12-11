"""Internal HTTP boundary: fixed byte upload, no URLs, paths or user credentials."""

# 平台 TypeScript 侧通过内网 HTTP 上传固定字节流并携带 query 限额参数；
# 本进程不负责拉取 URL、不解析用户凭证，仅做 Token 校验与受控子进程解析。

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

# 与部署环境注入的共享密钥一致；空字符串时所有 POST 一律 401。
TOKEN = os.environ.get("DOCUMENT_PARSER_TOKEN", "")
# 全局解析槽：与 engine 子进程数对齐（当前为 2），超出返回 429 BUSY。
SLOTS = threading.BoundedSemaphore(2)
# 单次请求体上限，与平台侧上传策略一致，防止超大文件拖垮磁盘与内存。
MAX_BYTES = 50 * 1024 * 1024
# 子进程 wall-clock 上限（秒）；含 PDF 渲染与 OCR，超时后杀进程组并返回 PROCESSING_TIMEOUT。
ENGINE_TIMEOUT = 100


def kill_process_group(process):
    # Popen(start_new_session=True) 使 engine 及其 tesseract 子进程处于同一进程组；
    # 对组发 SIGKILL 可一次性清理，避免仅 kill Python 后 native OCR 成为孤儿进程。
    try:
        os.killpg(process.pid, signal.SIGKILL)
    except ProcessLookupError:
        pass
    # wait 回收 zombie，避免长时间运行后 PID 耗尽。
    process.wait()


def run_engine(path, extension, pages, characters, output, cancelled=None):
    """
    在独立子进程中执行 engine.py，结果写入 output 文件。

    cancelled 为可调用对象时，在轮询循环中检测客户端断开并提前返回
    PROCESSING_CANCELLED；无论成功失败 finally 都会终止进程组。
    """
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
            # 标准输出为单行 JSON，直接落盘便于大小校验后再读入内存。
            stdout=stream,
            stderr=subprocess.DEVNULL,
            start_new_session=True,
            # 白名单环境变量：保留 PATH/语言/Tesseract/OMP 等运行所需项，
            # 不继承可能携带密钥或无关配置的变量；TMPDIR 指向上传临时目录便于同事务清理。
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
                # 上传连接已断时停止等待，尽快释放 SLOTS（进程组在 finally 中仍会杀掉）。
                if cancelled is not None and cancelled():
                    return {"error": "PROCESSING_CANCELLED"}
                remaining = deadline - time.monotonic()
                if remaining <= 0:
                    return {"error": "PROCESSING_TIMEOUT"}
                # 短间隔 wait 以便周期性执行 cancelled 与 deadline 检查。
                try:
                    process.wait(timeout=min(0.25, remaining))
                except subprocess.TimeoutExpired:
                    pass
        finally:
            kill_process_group(process)

    # 子进程异常或 stdout JSON 超过 4MiB 时拒绝解析，防止恶意或损坏输出撑爆父进程。
    if process.returncode or output.stat().st_size > 4 * 1024 * 1024:
        return {"error": "PARSE_FAILED"}
    try:
        result = json.loads(output.read_text(encoding="utf-8"))
    except (ValueError, UnicodeError):
        return {"error": "PARSE_FAILED"}
    # 契约：成功为 sections，失败为 error；其它形状一律视为 PARSE_FAILED。
    if not isinstance(result, dict) or not ("sections" in result or "error" in result):
        return {"error": "PARSE_FAILED"}
    return result


class BoundedHTTPServer(ThreadingHTTPServer):
    """Bound header readers as well as decoder processes; cap slow client lifetime."""

    daemon_threads = True

    def __init__(self, *args, **kwargs):
        # 连接级信号量：限制同时进入 Handler 的连接数（读头+读体），
        # 与 socket 15s 超时一起约束慢客户端，避免 ThreadingHTTPServer 线程被占满。
        self.connections = threading.BoundedSemaphore(8)
        super().__init__(*args, **kwargs)

    def get_request(self):
        request, address = super().get_request()
        # 整连接读写超时，覆盖恶意客户端只发部分 HTTP 头的场景。
        request.settimeout(15)
        return request, address

    def process_request(self, request, client_address):
        # 非阻塞 acquire：满负载时直接 shutdown_request，不排队等待解析槽。
        if not self.connections.acquire(blocking=False):
            self.shutdown_request(request)
            return
        try:
            super().process_request(request, client_address)
        except BaseException:
            # 若派生线程尚未启动即失败，此处释放计数，避免信号量泄漏。
            self.connections.release()
            raise

    def process_request_thread(self, request, client_address):
        try:
            super().process_request_thread(request, client_address)
        finally:
            self.connections.release()

    def handle_error(self, *_args):
        # 覆盖默认 stderr 打印，防止异常路径泄露客户端 IP、路径或内部栈信息。
        pass


class Handler(BaseHTTPRequestHandler):
    def log_message(self, *_args):
        # 禁用 access log，减少文档内容与请求元数据落盘风险。
        pass

    def reply(self, status, value):
        body = json.dumps(value).encode()
        self.send_response(status)
        self.send_header("Content-Type", "application/json")
        self.send_header("Content-Length", str(len(body)))
        self.send_header("Cache-Control", "no-store")
        self.send_header("X-Content-Type-Options", "nosniff")
        # 每次响应后关闭连接，简化并发模型并与 close_connection 一致。
        self.send_header("Connection", "close")
        self.end_headers()
        try:
            self.wfile.write(body)
        except (BrokenPipeError, ConnectionResetError):
            # 客户端已关闭时忽略写失败，避免无意义的二次异常。
            pass

    def peer_closed(self):
        # 平台 fetch 在读完响应体前不会半关闭写端；若对端已 RST，
        # select+MSG_PEEK 可在不消费业务数据的情况下探测 EOF。
        try:
            readable, _, _ = select.select([self.connection], [], [], 0)
            return bool(readable) and not self.connection.recv(
                1, socket.MSG_PEEK | socket.MSG_DONTWAIT
            )
        except (ConnectionError, OSError):
            return True

    def do_GET(self):
        # 仅 /health 供编排探活；其它路径 404，不提供解析能力。
        self.reply(200 if self.path == "/health" else 404, {"ok": self.path == "/health"})

    def do_POST(self):
        self.close_connection = True

        # 要求恰好一条 Authorization 头，hmac.compare_digest 防时序侧信道。
        authentication = self.headers.get_all("Authorization", [])
        if (
            not TOKEN
            or len(authentication) != 1
            or not hmac.compare_digest(
                authentication[0].encode("utf-8"), ("Bearer " + TOKEN).encode("utf-8")
            )
        ):
            return self.reply(401, {"error": "UNAUTHORIZED"})

        # 解析槽与 HTTP 连接槽独立：此处限制的是 engine 子进程并发。
        if not SLOTS.acquire(blocking=False):
            return self.reply(429, {"error": "BUSY"})

        try:
            url = urlsplit(self.path)
            # strict_parsing + max_num_fields 防止重复 key 与参数膨胀攻击。
            query = parse_qs(url.query, strict_parsing=True, max_num_fields=3)
            if set(query) != {"extension", "maxPages", "maxCharacters"} or any(
                len(value) != 1 for value in query.values()
            ):
                raise ValueError("Invalid query")
            extension = query["extension"][0]
            pages = int(query["maxPages"][0])
            characters = int(query["maxCharacters"][0])

            # 仅接受单一 Content-Length 且为纯数字，避免 chunked 与长度头混淆。
            lengths = self.headers.get_all("Content-Length", [])
            if len(lengths) != 1 or not re.fullmatch(r"[0-9]{1,9}", lengths[0]):
                raise ValueError("Invalid length")
            size = int(lengths[0])

            # 路径必须为 /parse；禁止 url 中带 scheme/netloc/fragment（非 HTTP 代理场景）；
            # extension/pages/characters/size 与 Content-Type 共同约束可解析输入形态。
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
                    # 上传阶段单独 15s 预算，与 ENGINE_TIMEOUT 解耦。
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
                # engine 返回 error 字段时用 422 表示业务/解析失败，200 仅用于 sections 成功。
                self.reply(422 if "error" in result else 200, result)
        except (ValueError, KeyError):
            self.reply(400, {"error": "INVALID_REQUEST"})
        except OSError:
            # 读 socket 或写临时文件失败时映射为 PARSE_FAILED，不暴露 OS 细节。
            self.reply(422, {"error": "PARSE_FAILED"})
        finally:
            SLOTS.release()


if __name__ == "__main__":
    # 启动前校验 Token 强度，避免弱密钥部署到内网边界。
    if not re.fullmatch(r"[\x21-\x7e]{32,}", TOKEN):
        raise SystemExit(
            "Configure DOCUMENT_PARSER_TOKEN with at least 32 visible ASCII characters"
        )

    # OCR 依赖中英语言包；缺失则 fail-fast，避免运行时才报错。
    languages = subprocess.check_output(
        ["tesseract", "--list-langs"], stderr=subprocess.DEVNULL
    ).decode()
    if not {"eng", "chi_sim"}.issubset(set(languages.splitlines())):
        raise SystemExit("Missing OCR language packs")

    subprocess.run([sys.executable, "-c", "import PIL, pypdfium2"], check=True)
    BoundedHTTPServer(("0.0.0.0", 8090), Handler).serve_forever()
