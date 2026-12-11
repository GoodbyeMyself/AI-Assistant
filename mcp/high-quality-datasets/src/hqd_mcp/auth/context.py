"""请求级业务身份上下文。

身份只由票证内省结果建立，工具入参不能覆盖；
上下文在单个 HTTP 请求内有效，请求结束即销毁。
"""

from __future__ import annotations

from contextvars import ContextVar, Token
from dataclasses import dataclass


@dataclass(frozen=True)
class AuthContext:
    """内省或发现凭证得到的身份；purpose 用于区分调用能力。"""

    token: str
    subject_id: str
    user_name: str
    tenant_id: str
    roles: tuple[str, ...]
    purpose: str = "tool"


_CURRENT: ContextVar[AuthContext | None] = ContextVar("hqd_auth_context", default=None)


def set_current(context: AuthContext) -> Token[AuthContext | None]:
    """写入当前请求身份并返回可用于恢复的令牌。"""
    return _CURRENT.set(context)


def reset_current(token: Token[AuthContext | None]) -> None:
    """请求结束时恢复上一层的上下文。"""
    _CURRENT.reset(token)


def get_current() -> AuthContext | None:
    """读取当前请求身份；未认证时返回 None。"""
    return _CURRENT.get()
