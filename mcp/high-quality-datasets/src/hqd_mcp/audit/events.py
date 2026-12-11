"""审计事件输出：只记录工具名、主体引用与处理计数。

不写入样本内容、票证或上游响应体，避免审计日志成为数据泄露渠道。
"""

from __future__ import annotations

import json
import logging

LOGGER = logging.getLogger("hqd.audit")


def log_event(event: str, **fields: object) -> None:
    """输出一条结构化审计事件。"""
    record = {"event": event, **fields}
    LOGGER.info(json.dumps(record, ensure_ascii=False, sort_keys=True))


def subject_ref(subject_id: str, tenant_id: str) -> str:
    """生成主体引用：只保留末四位，便于关联但不记录完整标识。"""
    suffix = subject_id[-4:] if len(subject_id) >= 4 else subject_id
    return f"{tenant_id}:{suffix}"
