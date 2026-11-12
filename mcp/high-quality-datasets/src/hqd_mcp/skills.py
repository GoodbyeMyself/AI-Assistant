"""静态业务 Skills 加载：只读 Markdown 资料，经 MCP Resources 发布。

Skills 只提供方法说明，不授予权限、不构成业务事实；内容来自部署目录，
启动时固定为快照，运行期不读盘。
"""

from __future__ import annotations

import json
import re
from dataclasses import dataclass
from hashlib import sha256
from pathlib import Path

NAME_PATTERN = re.compile(r"^[a-z0-9]+(?:-[a-z0-9]+)*$")
FRONTMATTER = re.compile(r"^---\r?\n([\s\S]*?)\r?\n---\r?\n")
TOOL_REFERENCE = re.compile(r"\{\{tool:([^}]+)\}\}")
MAX_FILE_BYTES = 32768
MAX_TOTAL_BYTES = 524288

CATALOG_URI = "assistant-skill://catalog/v1"
CATALOG_PROTOCOL = "assistant-mcp-skills-v1"


class SkillConfigError(ValueError):
    """Skill 目录不满足契约时抛出，启动期直接失败。"""


@dataclass(frozen=True)
class SkillFile:
    """单个 Skill 文件。"""

    uri: str
    name: str
    text: str
    mime_type: str


@dataclass(frozen=True)
class SkillCatalog:
    """部署快照：catalog JSON、摘要与全部文件。"""

    text: str
    digest: str
    files: tuple[SkillFile, ...]


def _read_frontmatter(text: str, label: str) -> tuple[str, str]:
    """解析最小 frontmatter：只取 name 与 description。"""
    match = FRONTMATTER.match(text)
    if match is None:
        raise SkillConfigError(f"{label} 缺少 frontmatter")

    fields: dict[str, str] = {}
    for line in match.group(1).splitlines():
        key, separator, value = line.partition(":")
        if separator and key.strip() in ("name", "description"):
            fields[key.strip()] = value.strip().strip("'\"")

    name = fields.get("name", "")
    description = fields.get("description", "")
    if not name or not description:
        raise SkillConfigError(f"{label} frontmatter 需要 name 与 description")
    return name, description


def load_skills(directory: str | None) -> SkillCatalog:
    """扫描 Skill 目录；未配置时返回空目录。"""
    if directory is None:
        text = json.dumps({"protocol": CATALOG_PROTOCOL, "skills": []})
        return SkillCatalog(text=text, digest=sha256(text.encode("utf-8")).hexdigest(), files=())

    root = Path(directory)
    if not root.is_dir():
        raise SkillConfigError("Skill 目录不存在")

    files: list[SkillFile] = []
    entries: list[dict[str, object]] = []
    total = 0

    skill_dirs = sorted(root.iterdir())
    if len(skill_dirs) > 32:
        raise SkillConfigError("Skill 数量超过上限")

    for skill_dir in skill_dirs:
        if skill_dir.is_symlink() or not skill_dir.is_dir():
            raise SkillConfigError(f"Skill 目录结构非法: {skill_dir.name}")
        if len(skill_dir.name) > 64 or not NAME_PATTERN.fullmatch(skill_dir.name):
            raise SkillConfigError(f"Skill 目录名非法: {skill_dir.name}")

        markdown = sorted(skill_dir.glob("*.md"))
        if not markdown:
            raise SkillConfigError(f"Skill 缺少 Markdown: {skill_dir.name}")
        if not any(path.name == "SKILL.md" for path in markdown):
            raise SkillConfigError(f"Skill 缺少 SKILL.md: {skill_dir.name}")

        description = ""
        dependencies: set[str] = set()
        manifest: list[dict[str, str]] = []
        for path in markdown:
            if path.is_symlink() or not path.is_file():
                raise SkillConfigError(f"Skill 文件非法: {path.name}")
            if not re.fullmatch(r"[a-zA-Z0-9][a-zA-Z0-9._-]{0,79}", path.name):
                raise SkillConfigError(f"Skill 文件名非法: {path.name}")

            raw = path.read_bytes()
            if len(raw) > MAX_FILE_BYTES:
                raise SkillConfigError(f"Skill 文件超过上限: {path.name}")

            text = raw.decode("utf-8")
            total += len(raw)
            if total > MAX_TOTAL_BYTES:
                raise SkillConfigError("Skill 总内容超过上限")

            if path.name == "SKILL.md":
                name, description = _read_frontmatter(text, path.name)
                if name != skill_dir.name:
                    raise SkillConfigError(f"Skill 名称与目录不一致: {skill_dir.name}")

            # 目录摘要绑定原始文件字节，平台在读取时重新核对并替换工具引用。
            dependencies.update(TOOL_REFERENCE.findall(text))
            manifest.append({"path": path.name, "digest": sha256(raw).hexdigest()})
            files.append(
                SkillFile(
                    uri=f"assistant-skill://{skill_dir.name}/{path.name}",
                    name=f"{skill_dir.name}/{path.name}",
                    text=text,
                    mime_type="text/markdown",
                )
            )

        if len(dependencies) > 16 or len(files) > 128:
            raise SkillConfigError("Skill 工具依赖或文件数量超过上限")
        entries.append(
            {
                "name": skill_dir.name,
                "description": description,
                "tools": sorted(dependencies),
                "files": manifest,
            }
        )

    text = json.dumps({"protocol": CATALOG_PROTOCOL, "skills": entries}, ensure_ascii=False)
    return SkillCatalog(
        text=text, digest=sha256(text.encode("utf-8")).hexdigest(), files=tuple(files)
    )
