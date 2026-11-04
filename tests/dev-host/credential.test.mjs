/** 验证credential的行为与边界。 */

import assert from "node:assert/strict";
import test from "node:test";
import { normalizeToken } from "../../apps/dev-host/src/auth/token.ts";
import { readFrameMessage } from "../../apps/dev-host/src/bridge/frame-message.ts";
import {
    tokenStorageKey,
    saveToken,
    loadToken,
    removeToken,
} from "../../apps/dev-host/src/auth/token-storage.ts";

test("accepts a raw token or copied Bearer value without persisting it", () => {
    assert.equal(normalizeToken(" example.test.value "), "example.test.value");
    assert.equal(normalizeToken("Bearer example.test.value"), "example.test.value");
});

test("rejects header injection, cookie text and oversized credentials without echoing input", () => {
    for (const value of [
        "",
        "sample\r\nx-injected: yes",
        "sample; Path=/",
        '"sample"',
        "x".repeat(16385),
    ]) {
        assert.throws(() => normalizeToken(value));
    }
    assert.throws(
        () => normalizeToken("private-sample\nheader"),
        (error) => !error.message.includes("private-sample"),
    );
});

test("only the correct frame, origin, channel and message type can request a credential", () => {
    const frame = {};
    const valid = {
        origin: "http://127.0.0.1:5314",
        source: frame,
        data: { type: "dev-host:credential-request", channel: "example-channel" },
    };

    /** 读取当前状态。 */
    const read = (event, source = frame) =>
        readFrameMessage(
            event,
            valid.origin,
            source,
            "example-channel",
            "dev-host:credential-request",
        );
    assert.ok(read(valid));
    assert.equal(read({ ...valid, origin: "http://localhost:5314" }), undefined);
    assert.equal(read({ ...valid, source: {} }), undefined);
    assert.equal(read(valid, null), undefined);
    assert.equal(read({ ...valid, data: { ...valid.data, channel: "other" } }), undefined);
    assert.equal(
        read({ ...valid, data: { ...valid.data, type: "dev-host:credential" } }),
        undefined,
    );
    assert.equal(read({ ...valid, data: null }), undefined);
});

test("a credential response is accepted only from the designated parent", () => {
    const parent = {};
    const event = {
        origin: "http://127.0.0.1:5314",
        source: parent,
        data: {
            type: "dev-host:credential",
            channel: "example-channel",
            token: "example.test.value",
        },
    };
    assert.equal(
        readFrameMessage(event, event.origin, parent, "example-channel", "dev-host:credential")
            ?.token,
        "example.test.value",
    );
    assert.equal(
        readFrameMessage(event, event.origin, {}, "example-channel", "dev-host:credential"),
        undefined,
    );
});

test("a saved credential survives a new page storage read and clear removes it", () => {
    const values = new Map();
    const storage = {
        getItem: (key) => values.get(key) ?? null,
        setItem: (key, value) => values.set(key, value),
        removeItem: (key) => values.delete(key),
    };
    const key = tokenStorageKey("http://127.0.0.1:3411/");
    saveToken(storage, key, "example.test.value");
    assert.equal(loadToken(storage, key, normalizeToken), "example.test.value");
    assert.equal(
        loadToken(storage, tokenStorageKey("http://127.0.0.1:3412/"), normalizeToken),
        undefined,
    );
    removeToken(storage, key);
    assert.equal(loadToken(storage, key, normalizeToken), undefined);
});

test("invalid persisted credentials are removed instead of being used", () => {
    let removed = false;
    const storage = {
        getItem: () => "invalid\nheader",
        setItem: () => {},
        removeItem: () => {
            removed = true;
        },
    };
    assert.equal(loadToken(storage, "example-key", normalizeToken), undefined);
    assert.equal(removed, true);
});
