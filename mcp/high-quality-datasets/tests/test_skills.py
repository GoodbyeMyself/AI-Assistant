"""静态 Skills 加载与 Resource 发布测试。"""

from __future__ import annotations

import json
from pathlib import Path

import pytest

from hqd_mcp.skills import CATALOG_URI, SkillConfigError, load_skills

SKILLS_DIR = Path(__file__).resolve().parents[1] / "skills"


def test_loads_three_skills():
    catalog = load_skills(str(SKILLS_DIR))

    names = {item.uri.split("/")[2] for item in catalog.files}
    assert names == {"dataset-quality-triage", "dataset-overview", "workflow-tasks"}

    parsed = json.loads(catalog.text)
    assert parsed["protocol"] == "assistant-skill-v1"
    assert len(parsed["skills"]) == 3
    assert catalog.digest

    uris = {item.uri for item in catalog.files}
    assert CATALOG_URI not in uris
    assert "assistant-skill://dataset-overview/SKILL.md" in uris


def test_rejects_missing_frontmatter(tmp_path: Path):
    skill = tmp_path / "bad-skill"
    skill.mkdir()
    (skill / "SKILL.md").write_text("# 没有 frontmatter\n", encoding="utf-8")

    with pytest.raises(SkillConfigError):
        load_skills(str(tmp_path))


def test_rejects_name_mismatch(tmp_path: Path):
    skill = tmp_path / "dir-name"
    skill.mkdir()
    (skill / "SKILL.md").write_text(
        "---\nname: other-name\ndescription: 说明\n---\n\n正文\n",
        encoding="utf-8",
    )

    with pytest.raises(SkillConfigError):
        load_skills(str(tmp_path))
