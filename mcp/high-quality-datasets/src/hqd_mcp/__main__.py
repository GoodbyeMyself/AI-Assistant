"""命令行入口：stdout/stdio 协议测试入口与生产 Streamable HTTP 入口。"""

from __future__ import annotations

import argparse
import os

import anyio
import uvicorn
from mcp.server.stdio import stdio_server
from mcp.server.transport_security import TransportSecuritySettings
from starlette.requests import Request
from starlette.responses import JSONResponse
from starlette.routing import Route

from .auth.middleware import AuthMiddleware
from .config import read_settings
from .server import build_server
from .skills import load_skills
from .tools.loader import load_tools


async def _health(_request: Request) -> JSONResponse:
    """进程健康检查；不代表业务接口可用。"""
    return JSONResponse({"status": "ready", "service": "high-quality-datasets"})


async def _run_stdio(server_app) -> None:
    """stdio 传输：不带 HTTP 头，因此没有业务身份，仅用于协议与列举验证。"""
    async with stdio_server() as (read_stream, write_stream):
        await server_app.run(
            read_stream,
            write_stream,
            server_app.create_initialization_options(),
        )


def main() -> None:
    """读取配置、加载工具快照并启动所选传输。"""
    parser = argparse.ArgumentParser(description="High Quality Datasets MCP server")
    parser.add_argument(
        "--transport",
        choices=("stdio", "http"),
        default=os.environ.get("HQD_TRANSPORT", "http"),
    )
    args = parser.parse_args()

    settings = read_settings()
    tools = load_tools(settings.tools_dir)
    skills = load_skills(settings.skills_dir)
    server_app = build_server(tools, settings, skills)

    if args.transport == "stdio":
        anyio.run(_run_stdio, server_app)
        return

    # Host 头按部署白名单校验，避免 DNS 重绑定；健康检查不经过认证中间件。
    transport_security = TransportSecuritySettings(allowed_hosts=list(settings.allowed_hosts))
    app = server_app.streamable_http_app(
        streamable_http_path=settings.mcp_path,
        stateless_http=True,
        transport_security=transport_security,
        custom_starlette_routes=[Route("/health", _health)],
    )
    app.add_middleware(AuthMiddleware, settings=settings)

    uvicorn.run(app, host=settings.host, port=settings.port, log_level="info")


if __name__ == "__main__":
    main()
