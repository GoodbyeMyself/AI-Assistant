/** 当前 Run 无新执行事件时计算客户端观察到的等待时长。 */

import { useEffect, useState } from "react";

/** 事件、消息或运行状态变化时重置计时，暂停或卸载后清除计时器。 */
export function useExecutionWait(progressKey: string, running: boolean): number {
    const [clock, setClock] = useState({ key: "", seconds: 0 });
    useEffect(() => {
        setClock({ key: progressKey, seconds: 0 });
        if (!running) return;
        const started = performance.now();
        const timer = setInterval(() => {
            setClock({
                key: progressKey,
                seconds: Math.max(0, Math.floor((performance.now() - started) / 1000)),
            });
        }, 1000);
        return () => clearInterval(timer);
    }, [progressKey, running]);
    return running && clock.key === progressKey ? clock.seconds : 0;
}
