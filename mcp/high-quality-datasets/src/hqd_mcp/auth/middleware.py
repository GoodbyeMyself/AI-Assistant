"""ASGI 认证中间件：在 MCP 分派前完成票证内省并写入请求上下文。

认证失败统一返回 401，不区分具体失败原因，避免暴露票证状态。
"""

from __future__ import annotations

import hmac
from collections.abc import Awaitable, Callable
from typing import Any

from ..config import Settings
from .context import AuthContext, reset_current, set_current
from .introspect import introspect_token

Scope = dict[str, Any]
Receive = Callable[[], Awaitable[dict[str, Any]]]
Send = Callable[[dict[str, Any]], Awaitable[None]]

_UNAUTHORIZED_BODY = b'{"error":"unauthorized"}'


def parse_bearer(authorization: str | None) -> str | None:
    """从 Authorization 头解析 Bearer 票证。"""
    if not authorization:
        return None

    scheme, _, value = authorization.strip().partition(" ")
    if scheme.lower() != "bearer":
        return None

    token = value.strip()
    return token or None


def match_discovery(settings: Settings, token: str) -> AuthContext | None:
    """与部署的独立发现凭证做常量时间比较，命中则建立只用于发现的身份。"""
    expected = settings.discovery_token
    if expected is None or not token:
        return None
    if not hmac.compare_digest(token.encode("utf-8"), expected.encode("utf-8")):
        return None
    return AuthContext(
        token=token,
        subject_id="discovery",
        user_name="discovery",
        tenant_id="-",
        roles=(),
        purpose="discovery",
    )


async def _reject(send: Send) -> None:
    await send(
        {
            "type": "http.response.start",
            "status": 401,
            "headers": [
                (b"content-type", b"application/json"),
                (b"www-authenticate", b'Bearer realm="high-quality-datasets"'),
                (b"cache-control", b"no-store"),
            ],
        }
    )
    await send({"type": "http.response.body", "body": _UNAUTHORIZED_BODY})


class AuthMiddleware:
    """纯 ASGI 中间件，包裹 MCP 应用。"""

    def __init__(self, app: Callable[..., Awaitable[None]], settings: Settings) -> None:
        self.app = app
        self.settings = settings

    async def __call__(self, scope: Scope, receive: Receive, send: Send) -> None:
        # 非 HTTP 作用域（lifespan 等）直接放行。
        if scope.get("type") != "http":
            await self.app(scope, receive, send)
            return

        # 健康检查不要求身份，且不提供业务信息。
        if scope.get("path") == "/health":
            await self.app(scope, receive, send)
            return

        if not self.settings.require_auth:
            await self.app(scope, receive, send)
            return

        authorization: str | None = None
        for name, value in scope.get("headers", []):
            if name == b"authorization":
                authorization = value.decode("latin-1")
                break

        token = parse_bearer(authorization)
        if token is None:
            await _reject(send)
            return

        # 先匹配独立发现凭证；未命中再走业务票证内省。
        context: AuthContext | None = match_discovery(self.settings, token)
        if context is None:
            context = await introspect_token(self.settings, token)
        if context is None:
            await _reject(send)
            return

        # 身份在请求生命周期内有效，结束后必须复位，避免跨请求泄漏。
        handle = set_current(context)
        try:
            await self.app(scope, receive, send)
        finally:
            reset_current(handle)
