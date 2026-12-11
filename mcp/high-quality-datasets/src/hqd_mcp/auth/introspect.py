"""业务票证内省：调用业务系统 getInfo 接口建立身份。

不本地解码未验签的 JWT，也不接受客户端自报的用户或租户。
"""

from __future__ import annotations

from typing import Any

from ..api.gateway import GatewayError, request_json
from ..config import INTROSPECTION_PATH, Settings
from .context import AuthContext


def _read_identity(payload: Any) -> AuthContext | None:
    """从 getInfo 信封中提取身份；结构不符时返回 None。"""
    if not isinstance(payload, dict) or payload.get("code") != 200:
        return None

    data = payload.get("data")
    if not isinstance(data, dict):
        return None

    user = data.get("user")
    if not isinstance(user, dict):
        return None

    subject_id = user.get("userId")
    tenant_id = user.get("tenantId")
    user_name = user.get("userName")

    # 主体与租户缺失时不能建立业务上下文，避免匿名或跨租户调用。
    if subject_id is None or not str(subject_id).strip():
        return None
    if not isinstance(tenant_id, str) or not tenant_id.strip():
        return None
    if not isinstance(user_name, str) or not user_name.strip():
        return None

    raw_roles = data.get("roles")
    roles = tuple(str(role) for role in raw_roles) if isinstance(raw_roles, list) else ()

    return AuthContext(
        token="",
        subject_id=str(subject_id),
        user_name=user_name,
        tenant_id=tenant_id,
        roles=roles,
    )


async def introspect_token(settings: Settings, token: str) -> AuthContext | None:
    """用票证调用 getInfo；成功返回带票证的身份，失败返回 None。"""
    if not token or len(token) > 8192:
        return None

    try:
        status, payload = await request_json(
            settings,
            token,
            method="GET",
            path=INTROSPECTION_PATH,
        )
    except GatewayError:
        return None

    if status != 200:
        return None

    identity = _read_identity(payload)
    if identity is None:
        return None

    return AuthContext(
        token=token,
        subject_id=identity.subject_id,
        user_name=identity.user_name,
        tenant_id=identity.tenant_id,
        roles=identity.roles,
    )
