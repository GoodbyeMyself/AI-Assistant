/** 轮询运行告警，变化时浮动提醒；页签重新可见时立即刷新。 */

import { FloatingNotice } from "@assistant/assistant-ui";

import { Button } from "antd";
import { useEffect, useState } from "react";
import { Link } from "react-router-dom";
import type { AssistantApiTransport } from "@assistant/assistant-transport";

export function TraceAlertBanner({ transport }: { transport: AssistantApiTransport }) {
    const [count, setCount] = useState(0),
        [critical, setCritical] = useState(false),
        [failed, setFailed] = useState(false);
    useEffect(() => {
        let active = true,
            pending = false;
        setCount(0);
        setCritical(false);
        setFailed(false);

        /** 隐藏页签时不请求；合并告警列表与运维策略健康度。 */
        const refresh = async () => {
            if (pending || document.visibilityState === "hidden") return;
            pending = true;
            try {
                const [result, policy] = await Promise.all([
                    transport.traceAlerts(),
                    transport.traceOperationsPolicy(),
                ]);
                if (active) {
                    const open = result.items.filter((a) => a.state === "open");
                    setCount(open.length);
                    setCritical(open.some((a) => a.severity === "critical"));
                    setFailed(!policy.evaluation.healthy);
                }
            } catch {
                if (active) setFailed(true);
            } finally {
                pending = false;
            }
        };
        void refresh();
        const timer = window.setInterval(() => {
            void refresh();
        }, 30000);

        /** 用户切回页签时立刻拉一次，不必等 30s 定时器。 */
        const visible = () => {
            void refresh();
        };
        document.addEventListener("visibilitychange", visible);
        return () => {
            active = false;
            window.clearInterval(timer);
            document.removeEventListener("visibilitychange", visible);
        };
    }, [transport]);
    if (!count && !failed) return null;
    return (
        <>
            <FloatingNotice
                showIcon
                type={critical ? "error" : count ? "warning" : "info"}
                title={
                    <span>
                        {count ? `有 ${count} 条待处理运行告警` : "暂时无法获取运行告警状态"}
                        {count > 0 && failed ? "，状态更新暂不可用" : ""}
                    </span>
                }
                action={
                    <Link to="/trace-operations">
                        <Button size="small" autoInsertSpace={false}>
                            查看运行告警
                        </Button>
                    </Link>
                }
            />
        </>
    );
}
