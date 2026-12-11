"""只读 Tool 执行流水线：入参校验、请求组装、信封判定、投影与输出治理。

不发起任何写请求；GET 与经审核的无副作用 POST 之外的调用在配置层已被拒绝。
"""

from __future__ import annotations

import asyncio
from typing import Any
from urllib.parse import quote

from ..api.gateway import GatewayError, request_json
from ..audit.events import log_event, subject_ref
from ..auth.context import AuthContext
from ..config import Settings
from ..security.protection import (
    ProtectionError,
    ensure_serializable_size,
    sanitize,
)
from .model import RequestSpec, ResponseSpec, ToolConfigError, ToolDefinition, validate_value


class ToolExecutionError(RuntimeError):
    """执行失败；public_message 是唯一可返回给模型的原因。"""

    def __init__(self, public_message: str, code: str = "TOOL_FAILED") -> None:
        super().__init__(public_message)
        self.public_message = public_message
        self.code = code


def _scalar(value: object) -> str:
    """把入参标量转换为查询/路径可用的文本。"""
    if isinstance(value, bool):
        return "true" if value else "false"
    if isinstance(value, (str, int, float)):
        return str(value)
    raise ToolExecutionError("请求参数必须是标量", code="INVALID_REQUEST")


def _encode_path_segment(value: object) -> str:
    """路径段只接受安全标量，禁止路径穿越与二次编码字符。"""
    text = _scalar(value)
    if text in (".", "..") or any(character in text for character in "%/\\?#"):
        raise ToolExecutionError("路径参数不合法", code="INVALID_REQUEST")
    return quote(text, safe="")


def _build_path(request: RequestSpec, arguments: dict[str, Any]) -> str:
    path = request.path
    for placeholder, source in request.path_params.items():
        path = path.replace("{" + placeholder + "}", _encode_path_segment(arguments[source]))
    return path


def _paginate(arguments: dict[str, Any], settings: Settings) -> dict[str, Any]:
    """归一页参数：页码不小于 1，页大小落在 1 到部署上限之间。"""
    normalized = dict(arguments)

    if "pageNum" in normalized:
        page_num = normalized["pageNum"]
        if isinstance(page_num, bool) or not isinstance(page_num, int) or page_num < 1:
            raise ToolExecutionError("页码不合法", code="INVALID_REQUEST")

    page_size = normalized.get("pageSize", settings.page_size_default)
    if isinstance(page_size, bool) or not isinstance(page_size, int):
        raise ToolExecutionError("页大小不合法", code="INVALID_REQUEST")
    if page_size < 1 or page_size > settings.page_size_max:
        raise ToolExecutionError("页大小超过允许范围", code="INVALID_REQUEST")
    normalized["pageSize"] = page_size

    return normalized


def _build_query(
    request: RequestSpec,
    arguments: dict[str, Any],
    settings: Settings,
) -> list[tuple[str, str]]:
    """按映射把输入字段与部署常量组装为查询串。"""
    query: list[tuple[str, str]] = []

    for key, source in request.query.items():
        value = arguments.get(source)
        if value is None or value == "":
            continue
        query.append((key, _scalar(value)))

    for key, value in request.query_const.items():
        query.append((key, _scalar(value)))

    return query


def _build_body(request: RequestSpec, arguments: dict[str, Any]) -> dict[str, Any] | None:
    """组装只读 POST 的请求体；未声明 body 映射时不发送请求体。"""
    if request.method != "POST":
        return None

    # 允许空对象：浏览类接口的筛选条件都是可选的，空对象不会造成写副作用。
    return {
        key: arguments[source]
        for key, source in request.body.items()
        if arguments.get(source) is not None
    }


def _read_path(payload: Any, path: str) -> tuple[bool, Any]:
    """按点分路径读取字段；任一层缺失即返回 False。"""
    current = payload
    for key in path.split("."):
        if not isinstance(current, dict) or key not in current:
            return False, None
        current = current[key]
    return True, current


def _project(value: Any, fields: tuple[str, ...] | None) -> Any:
    """按顶层字段白名单投影；未声明白名单时原样返回。"""
    if fields is None:
        return value

    if isinstance(value, dict):
        return {key: value[key] for key in fields if key in value}

    if isinstance(value, list):
        return [
            {key: item[key] for key in fields if key in item} if isinstance(item, dict) else item
            for item in value
        ]

    return value


def _extract(response: ResponseSpec, payload: Any) -> dict[str, Any]:
    """校验业务信封并提取数据，返回统一的结果结构。"""
    succeeded, status = _read_path(payload, response.success_path)

    # 少数接口直接返回 {rows,total} 而没有若依信封；仅对显式声明的工具放行。
    bare_pagination = (
        not succeeded
        and response.allow_missing_envelope
        and isinstance(payload, dict)
        and isinstance(payload.get(response.rows_key or "rows"), list)
    )
    if not bare_pagination and (not succeeded or status != response.success_equals):
        raise ToolExecutionError("业务接口返回失败", code="BUSINESS_REJECTED")

    # 分页接口的行数据在信封根部，字段投影逐行执行。
    if response.rows_key is not None and response.total_key is not None:
        rows = payload.get(response.rows_key) if isinstance(payload, dict) else None
        total = payload.get(response.total_key) if isinstance(payload, dict) else None
        if not isinstance(rows, list):
            raise ToolExecutionError("业务接口缺少列表数据", code="MISSING_DATA")
        return {"rows": _project(rows, response.fields), "total": total}

    if response.data_path is not None:
        found, data = _read_path(payload, ".".join(response.data_path))
        if not found:
            raise ToolExecutionError("业务接口缺少返回数据", code="MISSING_DATA")
        return {"data": _project(data, response.fields)}

    return {"data": _project(payload, response.fields)}


async def _run_request(
    request: RequestSpec,
    response: ResponseSpec,
    arguments: dict[str, Any],
    auth: AuthContext,
    settings: Settings,
) -> dict[str, Any]:
    """执行一次出站调用并完成信封处理。"""
    path = _build_path(request, arguments)
    query = _build_query(request, arguments, settings)
    body = _build_body(request, arguments)

    _, payload = await request_json(
        settings,
        auth.token,
        method=request.method,
        path=path,
        query=query,
        body=body,
    )
    return _extract(response, payload)


async def _run_aggregate(
    tool: ToolDefinition,
    arguments: dict[str, Any],
    auth: AuthContext,
    settings: Settings,
) -> dict[str, Any]:
    """并发执行复合工具的全部只读上游，单步失败降级为缺失段。"""
    assert tool.aggregate is not None

    async def guarded(step_name: str, coroutine: Any) -> tuple[str, dict[str, Any] | None]:
        try:
            return step_name, await coroutine
        except (ToolExecutionError, GatewayError):
            return step_name, None

    results = await asyncio.gather(
        *(
            guarded(step.name, _run_request(step.request, step.response, arguments, auth, settings))
            for step in tool.aggregate
        )
    )

    sections: dict[str, Any] = {}
    degraded: list[str] = []
    for step_name, result in results:
        if result is None:
            degraded.append(step_name)
        else:
            sections[step_name] = result

    # 全部上游失败时整体失败，避免返回一个看似成功但为空的概览。
    if degraded and len(degraded) == len(results):
        raise ToolExecutionError("工作台数据暂不可用", code="AGGREGATE_FAILED")

    return {"sections": sections, "degraded": degraded}


async def execute_tool(
    tool: ToolDefinition,
    arguments: dict[str, Any],
    auth: AuthContext,
    settings: Settings,
) -> dict[str, Any]:
    """单个 Tool 的完整执行入口。"""
    validate_value(arguments, tool.input_schema)
    normalized = _paginate(arguments, settings)

    if tool.aggregate is not None:
        result = await _run_aggregate(tool, normalized, auth, settings)
    else:
        assert tool.request is not None and tool.response is not None
        result = await _run_request(tool.request, tool.response, normalized, auth, settings)

    # 先移除凭据字段，再校验体积，确保返回给模型的内容符合治理约束。
    cleaned = sanitize(result)
    ensure_serializable_size(cleaned, settings.max_response_bytes)

    log_event(
        "tool_call",
        tool=tool.name,
        domain=tool.domain,
        subject=subject_ref(auth.subject_id, auth.tenant_id),
        degraded=len(cleaned.get("degraded", [])) if isinstance(cleaned, dict) else 0,
    )
    return cleaned if isinstance(cleaned, dict) else {"data": cleaned}


__all__ = [
    "GatewayError",
    "ProtectionError",
    "ToolConfigError",
    "ToolExecutionError",
    "execute_tool",
]
