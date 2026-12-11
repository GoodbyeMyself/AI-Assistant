"""从工具目录加载 YAML 定义：一层域子目录、禁止符号链接、加载即校验。"""

from __future__ import annotations

from pathlib import Path

import yaml

from .model import ToolConfigError, ToolDefinition, parse_tool

MAX_FILES = 128
MAX_FILE_BYTES = 262144


def _yaml_files(directory: Path) -> list[Path]:
    """枚举根目录与一层域子目录下的 YAML 文件。"""
    files: list[Path] = []
    for entry in sorted(directory.iterdir()):
        if entry.is_symlink():
            raise ToolConfigError(f"工具目录不允许符号链接: {entry.name}")

        if entry.is_file() and entry.suffix.lower() in (".yaml", ".yml"):
            files.append(entry)
            continue

        if entry.is_dir():
            for child in sorted(entry.iterdir()):
                if child.is_symlink() or child.is_dir():
                    raise ToolConfigError(f"工具目录层级非法: {entry.name}/{child.name}")
                if child.is_file() and child.suffix.lower() in (".yaml", ".yml"):
                    files.append(child)

    if not files:
        raise ToolConfigError("工具目录为空")
    if len(files) > MAX_FILES:
        raise ToolConfigError("工具文件数量超过上限")
    return files


def _load_file(path: Path) -> list[ToolDefinition]:
    """解析单份 YAML；文件体积与结构在进入解析前限制。"""
    if path.stat().st_size > MAX_FILE_BYTES:
        raise ToolConfigError(f"工具文件超过 256 KiB: {path.name}")

    document = yaml.safe_load(path.read_text(encoding="utf-8"))
    if not isinstance(document, dict) or document.get("version") != 1:
        raise ToolConfigError(f"工具文件版本非法: {path.name}")

    raw_tools = document.get("tools")
    if not isinstance(raw_tools, list) or not 1 <= len(raw_tools) <= 64:
        raise ToolConfigError(f"tools 必须是 1-64 项的数组: {path.name}")

    return [parse_tool(raw) for raw in raw_tools]


def load_tools(directory: str | None) -> tuple[ToolDefinition, ...]:
    """加载全部工具定义；未配置目录时返回空集合。"""
    if directory is None:
        return ()

    root = Path(directory)
    if not root.is_dir():
        raise ToolConfigError("工具目录不存在或不是目录")

    tools: list[ToolDefinition] = []
    for path in _yaml_files(root):
        tools.extend(_load_file(path))

    names = [tool.name for tool in tools]
    if len(set(names)) != len(names):
        raise ToolConfigError("工具名称重复")
    return tuple(tools)
