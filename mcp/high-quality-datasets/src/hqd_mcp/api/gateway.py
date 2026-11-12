"""出站网关调用：认证头、超时、禁止重定向与响应体积限制。

所有业务 HTTP 都经此模块发出，不在其他位置直接发请求，
以便统一控制认证头与失败口径。
"""

from __future__ import annotations

from typing import Any

import httpx2

from ..config import Settings


class GatewayError(RuntimeError):
    """出站调用失败；消息固定，不含 URL、响应体或凭据。"""


async def request_json(
    settings: Settings,
    token: str,
    *,
    method: str,
    path: str,
    query: list[tuple[str, str]] | None = None,
    body: dict[str, Any] | None = None,
) -> tuple[int, Any]:
    """向业务网关发起一次 JSON 请求并返回 HTTP 状态与解析后的正文。"""
    url = f"{settings.base_url}{path}"

    # 认证头在首次调用时组装，避免把凭据写进日志或异常信息。
    headers = {
        "Authorization": f"Bearer {token}",
        "clientid": settings.client_id,
        "Accept": "application/json",
    }
    if settings.csrf_token is not None:
        headers["X-Csrf-Token"] = settings.csrf_token

    try:
        async with httpx2.AsyncClient(
            timeout=settings.timeout_seconds,
            follow_redirects=False,
            trust_env=False,
        ) as client:
            response = await client.request(
                method,
                url,
                params=query,
                json=body,
                headers=headers,
            )
    except httpx2.HTTPError as error:
        raise GatewayError("业务接口调用失败") from error

    # 重定向被禁止后仍可能返回 3xx，此时不解析正文。
    if response.is_redirect:
        raise GatewayError("业务接口返回了不被允许的重定向")

    payload = response.content
    if len(payload) > settings.max_response_bytes:
        raise GatewayError("业务接口响应超过体积上限")

    content_type = response.headers.get("content-type", "")
    if "application/json" not in content_type.lower():
        raise GatewayError("业务接口未返回 JSON")

    try:
        return response.status_code, response.json()
    except ValueError as error:
        raise GatewayError("业务接口返回了非法 JSON") from error
