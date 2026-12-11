"""认证相关测试：Bearer 解析、内省成功与失败、上下文隔离。"""

from __future__ import annotations

from dataclasses import replace

from hqd_mcp.auth import introspect as introspect_module
from hqd_mcp.auth.context import AuthContext, get_current, reset_current, set_current
from hqd_mcp.auth.introspect import introspect_token
from hqd_mcp.auth.middleware import match_discovery, parse_bearer
from hqd_mcp.config import Settings

SETTINGS = Settings(
    base_url="http://gateway.test",
    client_id="client-id",
    csrf_token="csrf",
    tools_dir=None,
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


def test_parse_bearer():
    assert parse_bearer("Bearer abc") == "abc"
    assert parse_bearer("bearer  abc ") == "abc"
    assert parse_bearer("Basic abc") is None
    assert parse_bearer(None) is None
    assert parse_bearer("Bearer   ") is None


async def test_introspect_success(monkeypatch):
    async def handler(settings, token, *, method, path, query=None, body=None):
        assert path == "/system/user/getInfo"
        return 200, {
            "code": 200,
            "data": {
                "user": {"userId": 7, "userName": "alice", "tenantId": "t1"},
                "roles": ["admin", "user"],
                "permissions": ["*:*:*"],
            },
        }

    monkeypatch.setattr(introspect_module, "request_json", handler)

    context = await introspect_token(SETTINGS, "ticket")

    assert context is not None
    assert context.token == "ticket"
    assert context.subject_id == "7"
    assert context.tenant_id == "t1"
    assert context.roles == ("admin", "user")


async def test_introspect_rejects_missing_tenant(monkeypatch):
    async def handler(settings, token, *, method, path, query=None, body=None):
        return 200, {"code": 200, "data": {"user": {"userId": 7, "userName": "alice"}}}

    monkeypatch.setattr(introspect_module, "request_json", handler)

    assert await introspect_token(SETTINGS, "ticket") is None


async def test_introspect_rejects_error_envelope(monkeypatch):
    async def handler(settings, token, *, method, path, query=None, body=None):
        return 401, {"code": 401, "msg": "unauthorized"}

    monkeypatch.setattr(introspect_module, "request_json", handler)

    assert await introspect_token(SETTINGS, "ticket") is None


def test_context_is_reset_after_request():
    context = AuthContext(
        token="ticket",
        subject_id="1",
        user_name="a",
        tenant_id="t",
        roles=(),
    )

    handle = set_current(context)
    assert get_current() is context

    reset_current(handle)
    assert get_current() is None


def test_match_discovery_only_accepts_configured_token():
    settings = replace(SETTINGS, discovery_token="d" * 40)

    context = match_discovery(settings, "d" * 40)

    assert context is not None
    assert context.purpose == "discovery"
    assert context.subject_id == "discovery"
    assert match_discovery(settings, "d" * 39 + "x") is None
    assert match_discovery(SETTINGS, "d" * 40) is None
    assert match_discovery(settings, "") is None
