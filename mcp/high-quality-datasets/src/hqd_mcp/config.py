"""环境变量配置：网关地址、认证要素、监听端口与请求限制。

配置只在进程启动时读取一次，不存在热更新；非法值直接失败，
不允许在运行期回退到默认或 Mock 身份。
"""

from __future__ import annotations

import os
from collections.abc import Mapping
from dataclasses import dataclass
from urllib.parse import urlsplit

# 业务身份内省端点，固定为业务系统现有接口。
INTROSPECTION_PATH = "/system/user/getInfo"

# 分页上限属于执行器强制约束，环境变量只能下调，不能突破。
HARD_PAGE_SIZE_MAX = 50


@dataclass(frozen=True)
class Settings:
    """服务运行配置。"""

    base_url: str
    client_id: str
    csrf_token: str | None
    tools_dir: str | None
    host: str
    port: int
    mcp_path: str
    allowed_hosts: tuple[str, ...]
    require_auth: bool
    timeout_seconds: float
    max_response_bytes: int
    page_size_default: int
    page_size_max: int
    skills_dir: str | None = None
    discovery_token: str | None = None

    @property
    def origin(self) -> str:
        """返回网关 origin，用于出站地址校验。"""
        parts = urlsplit(self.base_url)
        return f"{parts.scheme}://{parts.netloc}"


def _require(env: Mapping[str, str], key: str) -> str:
    value = env.get(key, "").strip()
    if not value:
        raise RuntimeError(f"缺少必需的环境变量 {key}")
    return value


def _read_base_url(env: Mapping[str, str]) -> str:
    raw = _require(env, "HQD_BASE_URL").rstrip("/")
    parts = urlsplit(raw)

    # 只接受明确的主机地址；禁止携带凭据，避免把账号密码写进配置。
    if parts.scheme not in ("http", "https") or not parts.netloc:
        raise RuntimeError("HQD_BASE_URL 必须是 http/https 绝对地址")
    if parts.username or parts.password:
        raise RuntimeError("HQD_BASE_URL 不允许携带账号或密码")
    if parts.query or parts.fragment:
        raise RuntimeError("HQD_BASE_URL 不允许包含查询串或片段")
    if parts.scheme == "http" and env.get("HQD_ALLOW_HTTP", "").lower() != "true":
        raise RuntimeError("HTTP 网关需要显式设置 HQD_ALLOW_HTTP=true")
    return raw


def _read_positive_int(env: Mapping[str, str], key: str, default: int) -> int:
    raw = env.get(key, str(default)).strip()
    try:
        value = int(raw)
    except ValueError as error:
        raise RuntimeError(f"{key} 必须是整数") from error
    if value < 1:
        raise RuntimeError(f"{key} 必须为正整数")
    return value


def read_settings(environ: Mapping[str, str] | None = None) -> Settings:
    """读取并校验运行配置。"""
    env = os.environ if environ is None else environ

    base_url = _read_base_url(env)
    client_id = _require(env, "HQD_CLIENT_ID")
    if any(character.isspace() for character in client_id):
        raise RuntimeError("HQD_CLIENT_ID 不允许包含空白字符")

    csrf_token = env.get("HQD_CSRF_TOKEN", "").strip() or None

    tools_dir = env.get("HQD_MCP_TOOLS_DIR", "").strip() or None
    skills_dir = env.get("HQD_MCP_SKILLS_DIR", "").strip() or None

    # 独立发现凭证：只允许列举工具/读取静态 Skills，不能执行业务工具。
    discovery_token = env.get("HQD_MCP_DISCOVERY_TOKEN", "").strip() or None
    if discovery_token is not None:
        if len(discovery_token) < 32 or len(discovery_token) > 8192:
            raise RuntimeError("HQD_MCP_DISCOVERY_TOKEN 长度必须在 32-8192 之间")
        if any(character.isspace() for character in discovery_token):
            raise RuntimeError("HQD_MCP_DISCOVERY_TOKEN 不允许包含空白字符")

    host = env.get("HQD_MCP_HOST", "127.0.0.1").strip()
    port = _read_positive_int(env, "HQD_MCP_PORT", 3102)
    if port > 65535:
        raise RuntimeError("HQD_MCP_PORT 超出端口范围")

    mcp_path = env.get("HQD_MCP_PATH", "/mcp").strip()
    if not mcp_path.startswith("/"):
        raise RuntimeError("HQD_MCP_PATH 必须以 / 开头")

    allowed_hosts = tuple(
        host_name.strip()
        for host_name in env.get("HQD_MCP_ALLOWED_HOSTS", "localhost,127.0.0.1,[::1]").split(",")
        if host_name.strip()
    )
    if not allowed_hosts:
        raise RuntimeError("HQD_MCP_ALLOWED_HOSTS 不能为空")

    require_auth = env.get("HQD_MCP_REQUIRE_AUTH", "true").lower() != "false"
    if env.get("HQD_ENV", "").lower() == "production" and not require_auth:
        raise RuntimeError("生产模式禁止关闭 Bearer 认证")

    timeout_seconds = float(env.get("HQD_TIMEOUT_SECONDS", "15"))
    if not 1 <= timeout_seconds <= 60:
        raise RuntimeError("HQD_TIMEOUT_SECONDS 必须在 1-60 秒之间")

    max_response_bytes = _read_positive_int(env, "HQD_MAX_RESPONSE_BYTES", 1048576)
    if max_response_bytes > 8 * 1048576:
        raise RuntimeError("HQD_MAX_RESPONSE_BYTES 不得超过 8 MiB")

    page_size_default = _read_positive_int(env, "HQD_PAGE_SIZE_DEFAULT", 20)
    page_size_max = _read_positive_int(env, "HQD_PAGE_SIZE_MAX", HARD_PAGE_SIZE_MAX)
    if page_size_max > HARD_PAGE_SIZE_MAX:
        raise RuntimeError(f"HQD_PAGE_SIZE_MAX 不得超过 {HARD_PAGE_SIZE_MAX}")
    if page_size_default > page_size_max:
        raise RuntimeError("HQD_PAGE_SIZE_DEFAULT 不得大于 HQD_PAGE_SIZE_MAX")

    return Settings(
        base_url=base_url,
        client_id=client_id,
        csrf_token=csrf_token,
        tools_dir=tools_dir,
        host=host,
        port=port,
        mcp_path=mcp_path,
        allowed_hosts=allowed_hosts,
        require_auth=require_auth,
        timeout_seconds=timeout_seconds,
        max_response_bytes=max_response_bytes,
        page_size_default=page_size_default,
        page_size_max=page_size_max,
        skills_dir=skills_dir,
        discovery_token=discovery_token,
    )
