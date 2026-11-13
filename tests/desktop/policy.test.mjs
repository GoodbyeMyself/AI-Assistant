// 验证桌面配置、导航和下载的信任边界，不调用真实平台。
import assert from "node:assert/strict";
import test from "node:test";
import {
    allowDownload,
    isExternalPage,
    isPlatformPage,
    platformOrigin,
} from "../../apps/assistant-desktop/dist/policy.js";

const origin = "https://assistant.example.com";
test("平台配置仅接受 HTTPS Origin 和显式允许的本机回环", () => {
    assert.equal(platformOrigin(`${origin}/`), origin);
    assert.equal(platformOrigin("http://127.0.0.1:8080", true), "http://127.0.0.1:8080");
    for (const input of [
        null,
        "",
        "http://127.0.0.1",
        "http://intranet",
        `${origin}/assistant`,
        `${origin}?token=secret`,
        `${origin}#fragment`,
        "https://user:password@example.com",
        "file:///tmp/a",
        "javascript:alert(1)",
        "https://example.com\\@evil.com",
        "https://exam\nple.com",
    ]) {
        assert.throws(() => platformOrigin(input));
    }
    assert.throws(() => platformOrigin("http://intranet", true));
    assert.equal(platformOrigin("http://localhost:8080", true), "http://localhost:8080");
    assert.throws(() => platformOrigin("http://192.168.3.29:8080", true));
    assert.throws(() => platformOrigin("http://localhost.evil.test:8080", true));
});
test("站点导航精确比较 Origin，不允许相似域名和凭据", () => {
    assert.equal(isPlatformPage(`${origin}/assistant?tab=1`, origin), true);
    for (const value of [
        "https://assistant.example.com.evil.test",
        `${origin}:444/`,
        "https://evil.test",
        "file:///tmp/a",
        "https://user@assistant.example.com",
    ]) {
        assert.equal(isPlatformPage(value, origin), false);
    }
    assert.equal(isExternalPage("https://example.com/path"), true);
    assert.equal(isExternalPage("mailto:a@example.com"), false);
    assert.equal(isExternalPage("https://user@example.com"), false);
});
test("下载同时检查发起 Origin、用户手势和每一跳，支持本站 Blob", () => {
    const input = { origin, initiator: origin, userGesture: true, urls: [`blob:${origin}/123`] };
    assert.equal(allowDownload(input), true);
    assert.equal(allowDownload({ ...input, urls: [`${origin}/api/attachments/1`] }), true);
    assert.equal(allowDownload({ ...input, initiator: "https://evil.test" }), false);
    assert.equal(allowDownload({ ...input, userGesture: false }), false);
    for (const urls of [
        [],
        ["blob:https://evil.test/1"],
        [`${origin}/file`, "https://evil.test/file"],
        ["data:text/plain,abc"],
    ]) {
        assert.equal(allowDownload({ ...input, urls }), false);
    }
});
