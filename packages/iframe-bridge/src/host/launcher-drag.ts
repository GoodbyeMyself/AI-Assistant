/** Press and move the launcher immediately; the panel keeps its own anchor. */
export function attachLauncherDrag(launcher: HTMLButtonElement): () => void {
    let pointerId: number | undefined;
    let suppressClick = false;
    let startX = 0;
    let startY = 0;
    let left = 0;
    let top = 0;
    let positioned = false;

    /** 提供place。 */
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

    /** 结束当前状态。 */
    const finish = () => {
        launcher.classList.remove("is-dragging");
        const captured = pointerId;
        pointerId = undefined;
        if (captured !== undefined && launcher.hasPointerCapture(captured)) {
            launcher.releasePointerCapture(captured);
        }
    };

    /** 提供down。 */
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

    /** 提供move。 */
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

    /** 提供up。 */
    const up = (event: PointerEvent) => {
        if (event.pointerId === pointerId) finish();
    };

    /** 提供click。 */
    const click = (event: MouseEvent) => {
        if (suppressClick && event.detail !== 0) {
            event.preventDefault();
            event.stopImmediatePropagation();
        }
        suppressClick = false;
    };

    /** 调整尺寸当前状态。 */
    const resize = () => {
        finish();
        // Hidden buttons have zero dimensions; use the launcher's fixed 56px size.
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
