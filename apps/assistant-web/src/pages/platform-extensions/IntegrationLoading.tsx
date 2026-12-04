/** 居中显示集成页签的数据读取状态。 */
import { Spin } from "antd";

export function IntegrationLoading({ label }: { label: string }) {
    return (
        <div className="integration-loading" role="status" aria-label={label}>
            <Spin />
        </div>
    );
}
