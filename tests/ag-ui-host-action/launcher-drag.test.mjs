/** 验证启动按钮drag的行为与边界。 */

import assert from "node:assert/strict";
import test from "node:test";
import { attachLauncherDrag } from "../../packages/iframe-bridge/src/host/launcher-drag.ts";

test("launcher: immediate press, one-pixel movement, click, bounds and cleanup", (t) => {
    const previousWindow = globalThis.window;
    const viewport = new EventTarget();
    viewport.innerWidth = 800;
    viewport.innerHeight = 600;
    globalThis.window = viewport;
    const launcher = new EventTarget();
    const classes = new Set();
    launcher.style = {};
    launcher.offsetWidth = 56;
    launcher.offsetHeight = 56;
    launcher.classList = { add: (v) => classes.add(v), remove: (v) => classes.delete(v) };
    launcher.getBoundingClientRect = () => ({ left: 720, top: 500 });
    let capture;
    launcher.setPointerCapture = (id) => {
        capture = id;
    };
    launcher.hasPointerCapture = (id) => capture === id;
    launcher.releasePointerCapture = () => {
        capture = undefined;
    };
    const detach = attachLauncherDrag(launcher);
    t.after(() => {
        detach();
        globalThis.window = previousWindow;
    });

    /** 提供fire。 */
    const fire = (type, values = {}) => {
        const event = new Event(type, { cancelable: true });
        Object.assign(
            event,
            { pointerId: 1, isPrimary: true, button: 0, clientX: 740, clientY: 520, detail: 1 },
            values,
        );
        launcher.dispatchEvent(event);
        return event;
    };
    fire("pointerdown");
    assert.ok(classes.has("is-dragging"));
    fire("pointerup");
    assert.equal(fire("click").defaultPrevented, false);
    fire("pointerdown");
    assert.ok(classes.has("is-dragging"));
    fire("pointermove", { clientX: 739, clientY: 519 });
    assert.equal(launcher.style.left, "719px");
    assert.equal(launcher.style.top, "499px");
    fire("pointerup");
    assert.equal(fire("click").defaultPrevented, true);
    fire("pointerdown");
    fire("pointermove", { clientX: -1000, clientY: 2000 });
    assert.equal(launcher.style.left, "8px");
    assert.equal(launcher.style.top, "536px");
    fire("pointerup");
    assert.equal(classes.has("is-dragging"), false);
    assert.equal(capture, undefined);
    assert.equal(fire("click").defaultPrevented, true);
    assert.equal(fire("click", { detail: 0 }).defaultPrevented, false);
    viewport.innerHeight = 200;
    viewport.dispatchEvent(new Event("resize"));
    assert.equal(launcher.style.top, "136px");
    fire("pointerdown");
    fire("pointermove", { clientX: 640, clientY: 500 });
    assert.equal(classes.has("is-dragging"), true);
    assert.equal(launcher.style.left, "620px");
    fire("pointermove", { clientX: 440, clientY: 500 });
    assert.equal(launcher.style.left, "420px");
    assert.equal(launcher.style.left, "420px");
    fire("pointerup");
    assert.equal(classes.has("is-dragging"), false);
    assert.equal(fire("click").defaultPrevented, true);
    fire("pointerdown");
    fire("pointercancel");
    assert.equal(classes.has("is-dragging"), false);
    fire("pointerdown");
    detach();
    assert.equal(classes.has("is-dragging"), false);
    assert.equal(capture, undefined);
});
