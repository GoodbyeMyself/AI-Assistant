import { useEffect, useState } from "react";
import { Alert, Button } from "antd";
import { Link } from "react-router-dom";
import type { AssistantApiTransport } from "@assistant/assistant-transport";

export function SecurityAlertBanner({ transport }: { transport: AssistantApiTransport }) {
  const [warning, setWarning] = useState<string>();
  useEffect(() => {
    let disposed = false;
    let pending = false;
    const check = async () => {
      if (pending) return;
      pending = true;
      try {
        const status = await transport.getSecurityStatus();
        if (!disposed)
          setWarning(status.paused ? "新的模型调用已暂停。" : status.alerts.join(" ") || undefined);
      } catch {
        if (!disposed) setWarning("安全额度状态暂不可用，请检查安全与额度页面。");
      } finally {
        pending = false;
      }
    };
    void check();
    const timer = setInterval(() => void check(), 30000);
    return () => {
      disposed = true;
      clearInterval(timer);
    };
  }, [transport]);
  if (!warning) return null;
  return (
    <Alert
      type="warning"
      showIcon
      title={warning}
      action={
        <Link to="/security/overview">
          <Button size="small">查看额度概览</Button>
        </Link>
      }
      style={{ margin: "8px 16px" }}
    />
  );
}
