"""在已构建的 Web 与 Embed 上用显式注入的 API 响应检查本人记忆界面。"""
import functools
import json
import os
import re
import threading
from http.server import SimpleHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path
from urllib.parse import urlparse

from playwright.sync_api import expect, sync_playwright

ROOT = Path(__file__).resolve().parents[2]
SESSION = "11111111-1111-4111-8111-111111111111"
MESSAGE = "22222222-2222-4222-8222-222222222222"
CHANNEL = "33333333-3333-4333-8333-333333333333"
ENTRY = "44444444-4444-4444-8444-444444444444"
STAMP = "2026-12-04T00:00:00Z"
TEXT = "库存盘点怎么做？"


class StaticApp(SimpleHTTPRequestHandler):
    def do_GET(self):
        if urlparse(self.path).path == "/memory-test-host":
            body = f"""<iframe title="助手" style="width:100%;height:760px"></iframe>
<script>addEventListener('message', e => {{
if (e.data?.type === 'assistant.loaded') e.source.postMessage({{
...e.data, type:'host.hello', payload:{{ticket:'browser-fixture-ticket-00001',context:{{}}}}
}},e.origin)
}});
document.querySelector('iframe').src='/?hostOrigin='+encodeURIComponent(location.origin)+'&channelId={CHANNEL}';
</script>""".encode("utf-8")
            self.send_response(200)
            self.send_header("Content-Type", "text/html; charset=utf-8")
            self.send_header("Content-Length", str(len(body)))
            self.end_headers()
            self.wfile.write(body)
            return
        if urlparse(self.path).path in ("/settings", "/assistant"):
            self.path = "/index.html"
        super().do_GET()

    def log_message(self, *_):
        pass


def serve(frontend):
    path = ROOT / "apps" / frontend / "dist"
    server = ThreadingHTTPServer(("127.0.0.1", 0), functools.partial(StaticApp, directory=str(path)))
    threading.Thread(target=server.serve_forever, daemon=True).start()
    return server, "http://127.0.0.1:" + str(server.server_port)


def fixtures(page):
    settings = {"learning": True, "recall": True}
    memories = []
    session = {"id": SESSION, "title": "浏览器验收会话", "mode": "standalone",
               "status": "active", "createdAt": STAMP}

    def response(route):
        request = route.request
        path = urlparse(request.url).path[len("/api/v1/"):]
        method = request.method
        status = 200
        data = {}
        if path == "auth/config":
            data = {"platformAccounts": True}
        elif path == "auth/session":
            data = {"id": "browser-fixture", "displayName": "验收用户", "isAdmin": True, "accountType": "local"}
        elif path == "embed/exchange":
            data = {"accessCredential": "browser-fixture-credential", "expiresIn": 600}
        elif path in ("sessions", "sessions/page"):
            data = {"items": [session], "nextCursor": None, "hasMore": False}
        elif path.endswith("/messages"):
            data = {"items": [{"id": MESSAGE, "sessionId": SESSION, "runId": MSG_RUN, "role": "user",
                               "content": TEXT, "evidenceRefs": [], "createdAt": STAMP}],
                    "nextCursor": None, "pendingInterrupts": []}
        elif path == "me/memory-settings":
            if method == "PATCH":
                settings.update(request.post_data_json)
            data = settings
        elif path == "me/memories":
            if method == "POST":
                data = {**request.post_data_json, "id": ENTRY, "updatedAt": STAMP, "sourceSessionId": None}
                memories.append(data)
            else:
                data = memories
        elif path.startswith("me/memories/") and method == "DELETE":
            memories.clear()
            return route.fulfill(status=204)
        elif path == "me/history-search":
            data = {"items": [{"messageId": MESSAGE, "sessionId": SESSION, "excerpt": TEXT,
                               "createdAt": STAMP}], "nextCursor": None}
        elif path == "me/history-search/" + MESSAGE:
            data = {"messageId": MESSAGE, "sessionId": SESSION, "content": TEXT, "createdAt": STAMP}
        elif path == "models" or path.endswith("/feedback"):
            data = {"items": []}
        route.fulfill(status=status, content_type="application/json", body=json.dumps(data))

    page.route("**/api/v1/**", response)


MSG_RUN = "55555555-5555-4555-8555-555555555555"
web, web_url = serve("assistant-web")
embed, embed_url = serve("assistant-embed")
try:
    with sync_playwright() as playwright:
        executable = os.environ.get("MEMORY_TEST_CHROMIUM")
        browser = playwright.chromium.launch(headless=True, executable_path=executable)
        page = browser.new_page()
        page.set_default_timeout(10000)
        fixtures(page)
        page.goto(web_url + "/settings")
        page.wait_for_load_state("networkidle")
        page.get_by_role("tab", name="我的记忆").click()
        expect(page.get_by_role("switch", name="自动学习")).to_be_checked()
        page.get_by_role("switch", name="自动学习").click()
        expect(page.get_by_role("switch", name="自动学习")).not_to_be_checked()
        page.get_by_role("button", name="新增记忆").click()
        page.get_by_role("textbox", name="主题").fill("周报")
        page.get_by_role("textbox", name="记忆内容").fill("周报需要列表")
        page.get_by_role("button", name=re.compile(r"^保\s*存$")).click()
        expect(page.get_by_text("周报需要列表", exact=True)).to_be_visible()
        page.get_by_role("button", name=re.compile(r"^删\s*除$")).click()
        page.get_by_role("button", name=re.compile(r"^(确\s*定|OK)$")).click()
        expect(page.get_by_text("还没有个人记忆")).to_be_visible()

        page.goto(web_url + "/assistant")
        page.wait_for_load_state("networkidle")
        page.get_by_role("button", name="搜索我的历史").click()
        page.get_by_placeholder("输入旧问题关键词").fill("库存")
        page.get_by_role("button", name=re.compile(r"^搜\s*索$")).click()
        expect(page.get_by_role("dialog").get_by_text(TEXT)).to_be_visible()
        page.get_by_role("button", name="打开原会话").click()
        expect(page.locator("[data-conversation-message-id='" + MESSAGE + "']")).to_be_visible()
        print("Web memory controls and history source passed.")

        host = browser.new_page(viewport={"width": 600, "height": 800})
        host.set_default_timeout(10000)
        fixtures(host)
        host.goto(embed_url + "/memory-test-host")
        host.wait_for_load_state("networkidle")
        panel = host.frame_locator("iframe")
        panel.get_by_role("button", name="我的记忆").click()
        expect(panel.get_by_role("switch", name="自动学习")).to_be_checked()
        panel.get_by_role("button", name="Close").click()
        panel.get_by_role("button", name="搜索我的历史").click()
        panel.get_by_placeholder("输入旧问题关键词").fill("库存")
        panel.get_by_role("button", name=re.compile(r"^搜\s*索$")).click()
        panel.get_by_role("button", name="引用这个问题").click()
        expect(panel.locator("textarea").first).to_have_value("【引用旧提问】\n" + TEXT)
        print("Embed memory settings, history search and composer quote passed.")
        browser.close()
finally:
    web.shutdown()
    embed.shutdown()
