"""MCP Server 组装：把 YAML 定义映射为低层 Server 的列举与调用处理器。"""

from __future__ import annotations

import json
from typing import Any

from mcp import MCPError
from mcp.server import Server, ServerRequestContext
from mcp.types import (
    CallToolRequestParams,
    CallToolResult,
    ListResourcesResult,
    ListToolsResult,
    PaginatedRequestParams,
    ReadResourceRequestParams,
    ReadResourceResult,
    Resource,
    TextContent,
    TextResourceContents,
    Tool,
    ToolAnnotations,
)

from .api.gateway import GatewayError
from .auth.context import get_current
from .config import Settings
from .security.protection import ProtectionError
from .skills import CATALOG_URI, SkillCatalog, load_skills
from .tools.executor import ToolExecutionError, execute_tool
from .tools.model import ResponseSpec, ToolConfigError, ToolDefinition

SERVER_NAME = "high-quality-datasets"
SERVER_VERSION = "0.1.0"

# 平台读取此 _meta 做工具审批与风险分级；只读服务固定 riskLevel=read。
GOVERNANCE_META_KEY = "com.deep-agents.platform/governance"

# JSON-RPC 参数错误的稳定错误码。
INVALID_PARAMS_CODE = -32602


def _response_schema(response: ResponseSpec) -> dict[str, Any]:
    # 与执行器的响应投影一致，业务字段仍由原接口和现有投影决定。
    properties = (
        {"rows": {"type": "array", "items": {}}, "total": {}}
        if response.rows_key is not None and response.total_key is not None
        else {"data": {}}
    )
    return {
        "type": "object",
        "properties": properties,
        "required": list(properties),
        "additionalProperties": False,
    }


def _output_schema(tool: ToolDefinition) -> dict[str, Any]:
    # 聚合结果允许缺少失败的上游段，缺失项由 degraded 报告。
    if tool.aggregate is not None:
        sections = {step.name: _response_schema(step.response) for step in tool.aggregate}
        return {
            "type": "object",
            "properties": {
                "sections": {
                    "type": "object",
                    "properties": sections,
                    "additionalProperties": False,
                },
                "degraded": {"type": "array", "items": {"enum": list(sections)}},
            },
            "required": ["sections", "degraded"],
            "additionalProperties": False,
        }

    assert tool.response is not None
    return _response_schema(tool.response)


def _to_mcp_tool(tool: ToolDefinition) -> Tool:
    """把配置定义转换为 MCP Tool；只读与外部世界边界用注解显式声明。"""
    return Tool(
        name=tool.name,
        description=tool.description,
        input_schema=dict(tool.input_schema),
        output_schema=_output_schema(tool),
        annotations=ToolAnnotations(
            read_only_hint=True,
            destructive_hint=False,
            idempotent_hint=True,
            open_world_hint=False,
        ),
        meta={
            GOVERNANCE_META_KEY: {
                "protocolVersion": "1",
                "riskLevel": tool.risk,
                "domain": tool.domain,
            }
        },
    )


def _error_result(message: str) -> CallToolResult:
    """受控失败结果：只返回固定文案，不包含上游响应或凭据。"""
    return CallToolResult(content=[TextContent(type="text", text=message)], is_error=True)


def build_server(
    tools: tuple[ToolDefinition, ...],
    settings: Settings,
    skills: SkillCatalog | None = None,
) -> Server:
    """按启动时固定的工具与 Skill 快照创建 Server 实例。"""
    by_name = {tool.name: tool for tool in tools}

    # Skill 以普通 Resource 发布：catalog 供平台发现，静态文件按 URI 读取。
    catalog = skills or load_skills(None)
    resource_texts: dict[str, tuple[str, str]] = {
        CATALOG_URI: (catalog.text, "application/json"),
        **{item.uri: (item.text, item.mime_type) for item in catalog.files},
    }
    resources = [
        Resource(
            uri=CATALOG_URI,
            name="skill-catalog",
            description="部署快照中的静态业务资料目录；不授予权限，也不构成业务证据。",
            mime_type="application/json",
        ),
        *[
            Resource(
                uri=item.uri,
                name=item.name,
                description="部署审阅过的业务流程说明，仅用于指导工具使用。",
                mime_type=item.mime_type,
            )
            for item in catalog.files
        ],
    ]

    async def on_list_tools(
        _context: ServerRequestContext[Any],
        _params: PaginatedRequestParams | None,
    ) -> ListToolsResult:
        return ListToolsResult(tools=[_to_mcp_tool(tool) for tool in tools])

    def get_tool_input_schema(name: str) -> dict[str, Any] | None:
        tool = by_name.get(name)
        return dict(tool.input_schema) if tool is not None else None

    async def on_call_tool(
        _context: ServerRequestContext[Any],
        params: CallToolRequestParams,
    ) -> CallToolResult:
        tool = by_name.get(params.name)
        if tool is None:
            raise MCPError(code=INVALID_PARAMS_CODE, message="未知的工具。")

        # 身份只来自请求上下文；stdio 等无认证通道下没有上下文，直接拒绝业务调用。
        auth = get_current()
        if auth is None:
            return _error_result("未认证的业务身份。")

        # 发现凭证只能列举工具与读取静态 Skills，不能执行业务工具。
        if auth.purpose == "discovery":
            return _error_result("发现凭证不能执行业务工具。")

        try:
            result = await execute_tool(tool, dict(params.arguments or {}), auth, settings)
        except ToolExecutionError as error:
            return _error_result(error.public_message)
        except GatewayError:
            return _error_result("业务接口调用失败。")
        except ProtectionError:
            return _error_result("查询结果未通过输出治理，已拒绝返回。")
        except ToolConfigError:
            return _error_result("查询参数不合法。")

        return CallToolResult(
            content=[TextContent(type="text", text=json.dumps(result, ensure_ascii=False))],
            structured_content=result,
        )

    async def on_list_resources(
        _context: ServerRequestContext[Any],
        _params: PaginatedRequestParams | None,
    ) -> ListResourcesResult:
        return ListResourcesResult(resources=resources)

    async def on_read_resource(
        _context: ServerRequestContext[Any],
        params: ReadResourceRequestParams,
    ) -> ReadResourceResult:
        entry = resource_texts.get(params.uri)
        if entry is None:
            raise MCPError(code=INVALID_PARAMS_CODE, message="未知的资源。")
        text, mime_type = entry
        return ReadResourceResult(
            contents=[TextResourceContents(uri=params.uri, mime_type=mime_type, text=text)]
        )

    return Server(
        SERVER_NAME,
        version=SERVER_VERSION,
        instructions="高质量数据集平台的只读查询服务；不提供任何写操作。",
        on_list_tools=on_list_tools,
        on_call_tool=on_call_tool,
        on_list_resources=on_list_resources,
        on_read_resource=on_read_resource,
        get_tool_input_schema=get_tool_input_schema,
    )
