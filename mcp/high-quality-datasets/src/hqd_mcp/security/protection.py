"""输出治理：移除凭据字段并限制结构规模。

样本原文按业务要求返回，因此不做手机号、邮箱、证件号遮盖；
只移除凭据相关字段，避免原文策略成为泄露密码或 Token 的通道。
"""

from __future__ import annotations

import json
import re
from typing import Any

# 字段名命中后整块移除；覆盖密码、Token、密钥、连接串与可能内嵌凭据的配置串。
CREDENTIAL_FIELD = re.compile(
    r"^(?:password|passwd|pwd|secret|token|accesstoken|refreshtoken|apikey|api_key"
    r"|accesskey|secretkey|clientsecret|credential|credentials|privatekey"
    r"|connectionstring|seatunnelconfig|sourceoptions|sinkoptions)$",
    re.IGNORECASE,
)

MAX_DEPTH = 8
MAX_NODES = 50000


class ProtectionError(RuntimeError):
    """输出不满足治理约束；消息固定，不含数据内容。"""


def sanitize_number(value: float) -> float | int:
    """拒绝无法安全序列化的数值，避免精度丢失被误当成真实数据。"""
    unsafe_integer = isinstance(value, int) and not isinstance(value, bool) and abs(value) > 2**53
    if unsafe_integer:
        raise ProtectionError("输出包含不安全的整数")
    return value


def sanitize(value: Any, depth: int = 0, counter: list[int] | None = None) -> Any:
    """递归复制结果并移除凭据字段，同时限制深度与节点数。"""
    if counter is None:
        counter = [0]

    counter[0] += 1
    if counter[0] > MAX_NODES:
        raise ProtectionError("输出节点数量超过上限")
    if depth > MAX_DEPTH:
        raise ProtectionError("输出嵌套超过上限")

    if value is None or isinstance(value, bool):
        return value
    if isinstance(value, (int, float)):
        return sanitize_number(value)
    if isinstance(value, str):
        return value
    if isinstance(value, list):
        return [sanitize(item, depth + 1, counter) for item in value]
    if isinstance(value, dict):
        cleaned: dict[str, Any] = {}
        for key, child in value.items():
            if not isinstance(key, str):
                raise ProtectionError("输出包含非字符串键")
            if CREDENTIAL_FIELD.match(key):
                continue
            cleaned[key] = sanitize(child, depth + 1, counter)
        return cleaned

    raise ProtectionError("输出包含不支持的数据类型")


def ensure_serializable_size(value: Any, max_bytes: int) -> None:
    """校验序列化后的体积，超限直接拒绝而不是截断。"""
    try:
        payload = json.dumps(value, ensure_ascii=False)
    except (TypeError, ValueError) as error:
        raise ProtectionError("输出无法序列化为 JSON") from error

    if len(payload.encode("utf-8")) > max_bytes:
        raise ProtectionError("输出体积超过上限")
