"""Tool 定义模型与配置契约校验。

只读首版只接受 risk=read；POST 必须显式声明 side_effect=false，
避免配置错误让只读服务产生写副作用。
"""

from __future__ import annotations

import re
from collections.abc import Mapping
from dataclasses import dataclass
from typing import Any

NAME_PATTERN = re.compile(r"^[a-z][a-z0-9_]{0,63}$")
DOMAIN_PATTERN = re.compile(r"^[a-z][a-z0-9-]{0,31}$")
PATH_PATTERN = re.compile(r"^/[A-Za-z0-9_/{}-]+$")
FIELD_PATTERN = re.compile(r"^[A-Za-z][A-Za-z0-9_]*$")
METHODS = ("GET", "POST")

SCHEMA_TYPES = ("object", "array", "string", "number", "integer", "boolean")

# 每种类型允许出现的校验关键字；其余关键字在加载期直接拒绝。
_KEYWORDS_BY_TYPE: dict[str, frozenset[str]] = {
    "object": frozenset({"properties", "required", "additionalProperties"}),
    "array": frozenset({"items", "maxItems"}),
    "string": frozenset({"minLength", "maxLength", "enum"}),
    "number": frozenset({"minimum", "maximum"}),
    "integer": frozenset({"minimum", "maximum"}),
    "boolean": frozenset(),
}

_DESCRIPTIVE_KEYS = frozenset({"type", "title", "description"})


class ToolConfigError(ValueError):
    """配置不满足契约时抛出，加载期直接失败。"""


@dataclass(frozen=True)
class RequestSpec:
    """出站请求模板：路径、参数映射与固定查询常量。"""

    method: str
    path: str
    path_params: Mapping[str, str]
    query: Mapping[str, str]
    query_const: Mapping[str, str]
    body: Mapping[str, str]
    side_effect: bool


@dataclass(frozen=True)
class ResponseSpec:
    """响应处理契约：信封判定、数据提取与投影。"""

    success_path: str
    success_equals: object
    data_path: tuple[str, ...] | None
    rows_key: str | None
    total_key: str | None
    fields: tuple[str, ...] | None
    allow_missing_envelope: bool = False


@dataclass(frozen=True)
class AggregateStep:
    """复合工具中的一个只读上游。"""

    name: str
    request: RequestSpec
    response: ResponseSpec


@dataclass(frozen=True)
class ToolDefinition:
    """单个 Tool 的完整定义。"""

    name: str
    domain: str
    description: str
    risk: str
    input_schema: Mapping[str, Any]
    request: RequestSpec | None
    response: ResponseSpec | None
    aggregate: tuple[AggregateStep, ...] | None


def _mapping(value: object, label: str) -> Mapping[str, Any]:
    if not isinstance(value, Mapping):
        raise ToolConfigError(f"{label} 必须是映射结构")
    return value


def _field_map(value: object, label: str) -> dict[str, str]:
    """校验“原接口字段 -> 输入字段”映射，键与值都必须是安全标识符。"""
    raw = _mapping(value, label)
    result: dict[str, str] = {}
    for key, target in raw.items():
        if not isinstance(key, str) or not FIELD_PATTERN.match(key):
            raise ToolConfigError(f"{label} 存在非法字段名")
        if not isinstance(target, str) or not FIELD_PATTERN.match(target):
            raise ToolConfigError(f"{label} 存在非法映射值")
        result[key] = target
    return result


def _const_map(value: object, label: str) -> dict[str, str]:
    """校验部署常量映射：键是后端字段，值是固定字面量而非输入字段名。"""
    raw = _mapping(value, label)
    result: dict[str, str] = {}
    for key, literal in raw.items():
        if not isinstance(key, str) or not FIELD_PATTERN.match(key):
            raise ToolConfigError(f"{label} 存在非法字段名")
        if not isinstance(literal, str) or not 1 <= len(literal) <= 200:
            raise ToolConfigError(f"{label} 的值必须是 1-200 字符的字符串")
        if any(character in literal for character in "\r\n\t"):
            raise ToolConfigError(f"{label} 的值不允许包含控制字符")
        result[key] = literal
    return result


def validate_schema(node: object, depth: int = 0) -> None:
    """递归校验输入/输出 Schema 是否属于受支持的子集。"""
    if depth > 8:
        raise ToolConfigError("Schema 嵌套超过 8 层")
    schema = _mapping(node, "schema")

    node_type = schema.get("type")
    if node_type not in SCHEMA_TYPES:
        raise ToolConfigError("Schema 类型不受支持")

    allowed = _KEYWORDS_BY_TYPE[str(node_type)]
    extra = {key for key in schema if key not in _DESCRIPTIVE_KEYS and key not in allowed}
    if extra:
        raise ToolConfigError(f"Schema 关键字与类型不匹配: {sorted(extra)}")

    if node_type == "object":
        properties = _mapping(schema.get("properties", {}), "properties")
        if schema.get("additionalProperties") is not False:
            raise ToolConfigError("object 必须声明 additionalProperties: false")
        required = schema.get("required", [])
        if not isinstance(required, list) or any(key not in properties for key in required):
            raise ToolConfigError("required 必须引用已声明字段")
        for child in properties.values():
            validate_schema(child, depth + 1)
        return

    if node_type == "array":
        if "items" not in schema:
            raise ToolConfigError("array 必须声明 items")
        validate_schema(schema["items"], depth + 1)


def validate_value(value: object, schema: Mapping[str, Any], path: str = "$") -> None:
    """按 Schema 子集校验工具入参，失败即拒绝执行。"""
    node_type = schema["type"]

    if node_type == "object":
        if not isinstance(value, Mapping):
            raise ToolConfigError(f"{path} 必须是对象")
        properties = schema.get("properties", {})
        for key in schema.get("required", []):
            if key not in value:
                raise ToolConfigError(f"{path}.{key} 为必填字段")
        if schema.get("additionalProperties") is False:
            unknown = [key for key in value if key not in properties]
            if unknown:
                raise ToolConfigError(f"{path} 存在未声明字段: {unknown}")
        for key, child in value.items():
            validate_value(child, properties[key], f"{path}.{key}")
        return

    if node_type == "array":
        if not isinstance(value, list):
            raise ToolConfigError(f"{path} 必须是数组")
        max_items = schema.get("maxItems")
        if isinstance(max_items, int) and len(value) > max_items:
            raise ToolConfigError(f"{path} 元素数量超过上限")
        for index, item in enumerate(value):
            validate_value(item, schema["items"], f"{path}[{index}]")
        return

    if node_type == "string":
        if not isinstance(value, str):
            raise ToolConfigError(f"{path} 必须是字符串")
        if "minLength" in schema and len(value) < schema["minLength"]:
            raise ToolConfigError(f"{path} 长度不足")
        if "maxLength" in schema and len(value) > schema["maxLength"]:
            raise ToolConfigError(f"{path} 长度超限")
        if "enum" in schema and value not in schema["enum"]:
            raise ToolConfigError(f"{path} 取值不在枚举内")
        return

    if node_type == "integer":
        if isinstance(value, bool) or not isinstance(value, int):
            raise ToolConfigError(f"{path} 必须是整数")
    elif node_type == "number":
        if isinstance(value, bool) or not isinstance(value, (int, float)):
            raise ToolConfigError(f"{path} 必须是数字")
    elif node_type == "boolean":
        if not isinstance(value, bool):
            raise ToolConfigError(f"{path} 必须是布尔值")
        return

    if "minimum" in schema and value < schema["minimum"]:
        raise ToolConfigError(f"{path} 小于允许下限")
    if "maximum" in schema and value > schema["maximum"]:
        raise ToolConfigError(f"{path} 超过允许上限")


def _parse_request(raw: object) -> RequestSpec:
    request = _mapping(raw, "request")
    method = str(request.get("method", "")).upper()
    if method not in METHODS:
        raise ToolConfigError("只读服务只允许 GET 或 POST")

    path = request.get("path")
    if not isinstance(path, str) or not PATH_PATTERN.match(path) or path.startswith("//"):
        raise ToolConfigError("request.path 必须是站内绝对路径")

    side_effect = request.get("side_effect", True)
    if not isinstance(side_effect, bool):
        raise ToolConfigError("request.side_effect 必须是布尔值")
    if method == "POST" and side_effect:
        raise ToolConfigError("只读服务不接受有副作用的 POST")
    if method == "GET" and not side_effect:
        raise ToolConfigError("GET 不需要声明 side_effect")

    placeholders = set(re.findall(r"\{([A-Za-z][A-Za-z0-9_]*)\}", path))
    if path.replace("}", "").replace("{", "").count("/") >= 0:
        leftover = re.sub(r"\{[A-Za-z][A-Za-z0-9_]*\}", "", path)
        if "{" in leftover or "}" in leftover:
            raise ToolConfigError("request.path 存在非法占位符")

    path_params = _field_map(request.get("pathParams", {}), "request.pathParams")
    if set(path_params) != placeholders:
        raise ToolConfigError("路径占位符与 pathParams 必须一一对应")

    query = _field_map(request.get("query", {}), "request.query")
    query_const = _const_map(request.get("queryConst", {}), "request.queryConst")
    body = _field_map(request.get("body", {}), "request.body")

    if method == "GET" and body:
        raise ToolConfigError("GET 不允许携带请求体")

    if set(query) & set(query_const):
        raise ToolConfigError("同一查询键不能同时来自输入与常量")

    return RequestSpec(
        method=method,
        path=path,
        path_params=path_params,
        query=query,
        query_const=query_const,
        body=body,
        side_effect=side_effect,
    )


def _parse_response(raw: object) -> ResponseSpec:
    response = _mapping(raw, "response")

    success = _mapping(response.get("success"), "response.success")
    success_path = success.get("path")
    if not isinstance(success_path, str) or not success_path:
        raise ToolConfigError("response.success.path 必填")
    if "equals" not in success:
        raise ToolConfigError("response.success.equals 必填")

    data_path_raw = response.get("dataPath")
    data_path: tuple[str, ...] | None = None
    if data_path_raw is not None:
        if not isinstance(data_path_raw, str) or not all(
            FIELD_PATTERN.match(part) for part in data_path_raw.split(".")
        ):
            raise ToolConfigError("response.dataPath 必须是点分字段路径")
        data_path = tuple(data_path_raw.split("."))

    pagination = response.get("pagination")
    rows_key: str | None = None
    total_key: str | None = None
    if pagination is not None:
        raw_pagination = _mapping(pagination, "response.pagination")
        rows_key = raw_pagination.get("rows")
        total_key = raw_pagination.get("total")
        if not isinstance(rows_key, str) or not isinstance(total_key, str):
            raise ToolConfigError("response.pagination 必须声明 rows 与 total")

    fields = response.get("fields")
    field_tuple: tuple[str, ...] | None = None
    if fields is not None:
        if not isinstance(fields, list) or not fields:
            raise ToolConfigError("response.fields 必须是非空数组")
        if any(not isinstance(item, str) or not FIELD_PATTERN.match(item) for item in fields):
            raise ToolConfigError("response.fields 存在非法字段名")
        field_tuple = tuple(fields)

    allow_missing = response.get("successWithoutEnvelope", False)
    if not isinstance(allow_missing, bool):
        raise ToolConfigError("response.successWithoutEnvelope 必须是布尔值")

    return ResponseSpec(
        success_path=success_path,
        success_equals=success["equals"],
        data_path=data_path,
        rows_key=rows_key,
        total_key=total_key,
        fields=field_tuple,
        allow_missing_envelope=allow_missing,
    )


def parse_tool(raw: object) -> ToolDefinition:
    """解析单个 Tool 定义并完成全部静态校验。"""
    tool = _mapping(raw, "tool")

    name = tool.get("name")
    if not isinstance(name, str) or not NAME_PATTERN.match(name):
        raise ToolConfigError("tool.name 非法")

    domain = tool.get("domain")
    if not isinstance(domain, str) or not DOMAIN_PATTERN.match(domain):
        raise ToolConfigError("tool.domain 非法")

    description = tool.get("description")
    if not isinstance(description, str) or not 1 <= len(description) <= 2000:
        raise ToolConfigError("tool.description 长度必须在 1-2000 之间")

    risk = tool.get("risk")
    if risk != "read":
        raise ToolConfigError("只读首版只允许 risk: read")

    input_schema = _mapping(tool.get("inputSchema"), "tool.inputSchema")
    if input_schema.get("type") != "object":
        raise ToolConfigError("inputSchema 根节点必须是 object")
    validate_schema(input_schema)

    aggregate_raw = tool.get("aggregate")
    if aggregate_raw is not None:
        if tool.get("request") is not None or tool.get("response") is not None:
            raise ToolConfigError("复合工具不能同时声明 request/response")
        if not isinstance(aggregate_raw, list) or not 1 <= len(aggregate_raw) <= 10:
            raise ToolConfigError("aggregate 步骤数量必须在 1-10 之间")
        steps: list[AggregateStep] = []
        for raw_step in aggregate_raw:
            step = _mapping(raw_step, "aggregate step")
            step_name = step.get("name")
            if not isinstance(step_name, str) or not FIELD_PATTERN.match(step_name):
                raise ToolConfigError("aggregate step.name 非法")
            steps.append(
                AggregateStep(
                    name=step_name,
                    request=_parse_request(step.get("request")),
                    response=_parse_response(step.get("response")),
                )
            )
        if len({step.name for step in steps}) != len(steps):
            raise ToolConfigError("aggregate step.name 不允许重复")
        return ToolDefinition(
            name=name,
            domain=domain,
            description=description,
            risk=risk,
            input_schema=input_schema,
            request=None,
            response=None,
            aggregate=tuple(steps),
        )

    return ToolDefinition(
        name=name,
        domain=domain,
        description=description,
        risk=risk,
        input_schema=input_schema,
        request=_parse_request(tool.get("request")),
        response=_parse_response(tool.get("response")),
        aggregate=None,
    )
