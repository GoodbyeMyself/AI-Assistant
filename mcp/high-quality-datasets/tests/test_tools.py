"""工具加载与执行流水线测试：配置契约、信封判定、治理与聚合降级。"""

from __future__ import annotations

from pathlib import Path

import pytest
from jsonschema import Draft202012Validator

from hqd_mcp.api.gateway import GatewayError
from hqd_mcp.auth.context import AuthContext
from hqd_mcp.config import Settings
from hqd_mcp.security.protection import ProtectionError, sanitize
from hqd_mcp.server import _to_mcp_tool
from hqd_mcp.tools import executor
from hqd_mcp.tools.executor import ToolExecutionError, execute_tool
from hqd_mcp.tools.loader import load_tools
from hqd_mcp.tools.model import ToolConfigError

TOOLS_DIR = Path(__file__).resolve().parents[1] / "tools"

SETTINGS = Settings(
    base_url="http://gateway.test",
    client_id="client-id",
    csrf_token=None,
    tools_dir=str(TOOLS_DIR),
    host="127.0.0.1",
    port=3102,
    mcp_path="/mcp",
    allowed_hosts=("localhost",),
    require_auth=True,
    timeout_seconds=15.0,
    max_response_bytes=1048576,
    page_size_default=20,
    page_size_max=50,
)

AUTH = AuthContext(
    token="ticket",
    subject_id="1001",
    user_name="tester",
    tenant_id="product-hqd",
    roles=("admin",),
)


def find_tool(name: str):
    for tool in load_tools(str(TOOLS_DIR)):
        if tool.name == name:
            return tool
    raise AssertionError(f"缺少工具 {name}")


def fake_gateway(payload, captured: dict | None = None):
    async def handler(settings, token, *, method, path, query=None, body=None):
        if captured is not None:
            captured.update(method=method, path=path, query=query, body=body, token=token)
        return 200, payload

    return handler


def test_tools_load_and_are_read_only():
    tools = load_tools(str(TOOLS_DIR))

    assert len(tools) == 98
    assert len({tool.name for tool in tools}) == 98
    assert {tool.risk for tool in tools} == {"read"}
    assert len({tool.domain for tool in tools}) == 16

    # POST 只允许显式声明无副作用的只读试算/探测接口。
    posts = [tool for tool in tools if tool.request is not None and tool.request.method == "POST"]
    assert sorted(tool.name for tool in posts) == [
        "browse_data_source_files",
        "get_data_source_table_structure",
        "list_data_source_tables",
        "preview_dataset_samples",
        "query_dataset_statistics",
    ]
    assert all(tool.request.side_effect is False for tool in posts if tool.request is not None)


@pytest.mark.parametrize(
    ("name", "result"),
    [
        ("list_datasets", {"rows": [], "total": 0}),
        ("get_dataset", {"data": {"name": "样本"}}),
        ("get_workbench_overview", {"sections": {}, "degraded": []}),
    ],
)
def test_publishes_object_output_schema(name, result):
    published = _to_mcp_tool(find_tool(name)).model_dump(by_alias=True)
    schema = published["outputSchema"]
    Draft202012Validator.check_schema(schema)
    validator = Draft202012Validator(schema)
    assert validator.is_valid(result)
    assert not validator.is_valid([])
    assert not validator.is_valid({"unexpected": True})


def test_dataset_entity_tools_map_to_manage_api():
    names = {tool.name for tool in load_tools(str(TOOLS_DIR)) if tool.domain == "dataset"}

    assert names == {
        "list_datasets",
        "get_dataset",
        "list_dataset_versions",
        "get_dataset_version",
        "list_dataset_statistics_fields",
        "query_dataset_statistics",
        "get_dataset_prepare_progress",
        "list_dataset_export_tasks",
    }


def test_workbench_aggregate_steps():
    tool = find_tool("get_workbench_overview")

    assert tool.aggregate is not None
    assert len(tool.aggregate) == 8
    assert {step.name for step in tool.aggregate} == {
        "projects",
        "datasets",
        "task_package_stats",
        "data_sources",
        "collection_stats",
        "my_todo_tasks",
        "preprocess_stats",
        "quality_report",
    }


def test_query_const_is_injected_not_user_controlled():
    tool = find_tool("list_preprocess_tasks")

    assert tool.request is not None
    assert tool.request.query_const == {"packageCategory": "preprocess"}
    assert "packageCategory" not in tool.input_schema["properties"]


def test_loader_rejects_write_risk(tmp_path: Path):
    (tmp_path / "bad.yaml").write_text(
        """version: 1
tools:
  - name: delete_everything
    domain: bad
    description: 写工具
    risk: write
    inputSchema: {type: object, additionalProperties: false, properties: {}}
    request: {method: DELETE, path: /x}
    response: {success: {path: code, equals: 200}}
""",
        encoding="utf-8",
    )

    with pytest.raises(ToolConfigError):
        load_tools(str(tmp_path))


def test_loader_rejects_post_with_side_effect(tmp_path: Path):
    (tmp_path / "bad.yaml").write_text(
        """version: 1
tools:
  - name: create_item
    domain: bad
    description: 有副作用
    risk: read
    inputSchema: {type: object, additionalProperties: false, properties: {}}
    request: {method: POST, path: /x, side_effect: true}
    response: {success: {path: code, equals: 200}}
""",
        encoding="utf-8",
    )

    with pytest.raises(ToolConfigError):
        load_tools(str(tmp_path))


async def test_execute_injects_paging_and_maps_query(monkeypatch):
    captured: dict = {}
    payload = {"code": 200, "msg": "ok", "rows": [{"projectId": 1}], "total": 1}
    monkeypatch.setattr(executor, "request_json", fake_gateway(payload, captured))

    result = await execute_tool(find_tool("list_projects"), {"projectName": "A"}, AUTH, SETTINGS)

    assert result == {"rows": [{"projectId": 1}], "total": 1}
    assert captured["method"] == "GET"
    assert captured["path"] == "/label/globalProject/list"
    assert dict(captured["query"]) == {"projectName": "A", "pageSize": "20"}
    assert captured["token"] == "ticket"


async def test_execute_rejects_business_failure(monkeypatch):
    payload = {"code": 500, "msg": "boom"}
    monkeypatch.setattr(executor, "request_json", fake_gateway(payload))

    with pytest.raises(ToolExecutionError) as error:
        await execute_tool(find_tool("get_project"), {"globalProjectId": 9}, AUTH, SETTINGS)

    assert error.value.public_message == "业务接口返回失败"


async def test_execute_rejects_oversized_page(monkeypatch):
    monkeypatch.setattr(executor, "request_json", fake_gateway({"code": 200}))

    # Schema 侧的 maximum 先于执行器拦截，避免超大页请求打到业务接口。
    with pytest.raises(ToolConfigError):
        await execute_tool(find_tool("list_projects"), {"pageSize": 999}, AUTH, SETTINGS)


async def test_execute_rejects_path_traversal(monkeypatch):
    monkeypatch.setattr(executor, "request_json", fake_gateway({"code": 200, "data": {}}))

    with pytest.raises(ToolExecutionError):
        await execute_tool(
            find_tool("get_sample_metadata"),
            {"sampleId": "..", "projectId": 1},
            AUTH,
            SETTINGS,
        )


async def test_execute_removes_credential_fields(monkeypatch):
    payload = {
        "code": 200,
        "data": {
            "userId": 1,
            "password": "secret",
            "connectionString": "jdbc://x",
            "sinkOptions": '{"password":"p"}',
            "profile": {"token": "abc", "nickName": "n"},
        },
    }
    monkeypatch.setattr(executor, "request_json", fake_gateway(payload))

    tool = find_tool("get_project")
    result = await execute_tool(tool, {"globalProjectId": 1}, AUTH, SETTINGS)

    assert result["data"] == {"userId": 1, "profile": {"nickName": "n"}}


async def test_aggregate_degrades_single_step(monkeypatch):
    async def handler(settings, token, *, method, path, query=None, body=None):
        if path == "/dataset/manage/list":
            raise GatewayError("business failed")
        return 200, {"code": 200, "data": {"ok": True}, "rows": [], "total": 0}

    monkeypatch.setattr(executor, "request_json", handler)

    result = await execute_tool(find_tool("get_workbench_overview"), {}, AUTH, SETTINGS)

    assert result["degraded"] == ["datasets"]
    assert "datasets" not in result["sections"]
    assert "projects" in result["sections"]


async def test_aggregate_fails_only_when_all_steps_fail(monkeypatch):
    async def handler(settings, token, *, method, path, query=None, body=None):
        raise GatewayError("business failed")

    monkeypatch.setattr(executor, "request_json", handler)

    with pytest.raises(ToolExecutionError):
        await execute_tool(find_tool("get_workbench_overview"), {}, AUTH, SETTINGS)


def test_sanitize_rejects_deep_structure():
    payload: dict = {}
    current = payload
    for _ in range(12):
        current["child"] = {}
        current = current["child"]

    with pytest.raises(ProtectionError):
        sanitize(payload)


async def test_execute_accepts_bare_pagination_without_envelope(monkeypatch):
    # 部分接口直接返回 {rows,total}，显式声明 successWithoutEnvelope 后应正常解析。
    payload = {"rows": [{"id": 1}], "total": 1}
    monkeypatch.setattr(executor, "request_json", fake_gateway(payload))

    result = await execute_tool(find_tool("list_data_sources"), {}, AUTH, SETTINGS)

    assert result == {"rows": [{"id": 1}], "total": 1}


async def test_bare_pagination_rejected_when_not_declared(monkeypatch):
    payload = {"rows": [{"id": 1}], "total": 1}
    monkeypatch.setattr(executor, "request_json", fake_gateway(payload))

    with pytest.raises(ToolExecutionError):
        await execute_tool(find_tool("list_projects"), {}, AUTH, SETTINGS)
