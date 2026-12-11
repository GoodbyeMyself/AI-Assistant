/** 启动按钮指针拖拽：限制在视口内，拖动结束抑制误触 click。 */

/** 绑定启动按钮拖拽；返回 detach 函数供 destroy 调用。 */
export function attachLauncherDrag(launcher: HTMLButtonElement): () => void {
    let pointerId: number | undefined;
    let suppressClick = false;
    let startX = 0;
    let startY = 0;
    let left = 0;
    let top = 0;
    let positioned = false;

    /** 将按钮定位到 (x,y)，并钳制在视口安全边距内。 */
    const place = (x: number, y: number) => {
        const gutter = 8;
        const maxLeft = Math.max(0, window.innerWidth - (launcher.offsetWidth || 56) - gutter);
        const maxTop = Math.max(0, window.innerHeight - (launcher.offsetHeight || 56) - gutter);
        left = Math.max(0, Math.min(maxLeft, Math.max(gutter, x)));
        top = Math.max(0, Math.min(maxTop, Math.max(gutter, y)));
        launcher.style.left = `${left}px`;
        launcher.style.top = `${top}px`;
        launcher.style.right = "auto";
        launcher.style.bottom = "auto";
        positioned = true;
    };

    /** 结束拖拽态并释放 pointer capture。 */
    const finish = () => {
        launcher.classList.remove("is-dragging");
        const captured = pointerId;
        pointerId = undefined;
        if (captured !== undefined && launcher.hasPointerCapture(captured)) {
            launcher.releasePointerCapture(captured);
        }
    };

    /** 主键按下时开始拖拽，从当前布局位置转为 left/top 定位。 */
    const down = (event: PointerEvent) => {
        if (event.button !== 0 || !event.isPrimary || pointerId !== undefined) return;
        suppressClick = false;
        pointerId = event.pointerId;
        startX = event.clientX;
        startY = event.clientY;
        launcher.setPointerCapture(event.pointerId);
        const rect = launcher.getBoundingClientRect();
        launcher.classList.add("is-dragging");
        place(rect.left, rect.top);
    };

    /** 按指针位移更新位置；有移动则标记 suppressClick 防止松手触发打开面板。 */
    const move = (event: PointerEvent) => {
        if (event.pointerId !== pointerId) return;
        const dx = event.clientX - startX;
        const dy = event.clientY - startY;
        if (dx === 0 && dy === 0) return;
        suppressClick = true;
        event.preventDefault();
        place(left + dx, top + dy);
        startX = event.clientX;
        startY = event.clientY;
    };

    const up = (event: PointerEvent) => {
        if (event.pointerId === pointerId) finish();
    };

    /** 捕获阶段拦截拖拽后的 click，避免误开浮层。 */
    const click = (event: MouseEvent) => {
        if (suppressClick && event.detail !== 0) {
            event.preventDefault();
            event.stopImmediatePropagation();
        }
        suppressClick = false;
    };

    /** 视口 resize 时重新钳制位置；隐藏时 offset 为 0，仍用 56px 估算。 */
    const resize = () => {
        finish();
        if (positioned) {
            place(Math.min(left, window.innerWidth - 64), Math.min(top, window.innerHeight - 64));
        }
    };

    launcher.addEventListener("pointerdown", down);
    launcher.addEventListener("pointermove", move);
    launcher.addEventListener("pointerup", up);
    launcher.addEventListener("pointercancel", up);
    launcher.addEventListener("lostpointercapture", up);
    launcher.addEventListener("click", click, true);
    window.addEventListener("blur", finish);
    window.addEventListener("resize", resize);

    return () => {
        finish();
        launcher.removeEventListener("pointerdown", down);
        launcher.removeEventListener("pointermove", move);
        launcher.removeEventListener("pointerup", up);
        launcher.removeEventListener("pointercancel", up);
        launcher.removeEventListener("lostpointercapture", up);
        launcher.removeEventListener("click", click, true);
        window.removeEventListener("blur", finish);
        window.removeEventListener("resize", resize);
    };
}
