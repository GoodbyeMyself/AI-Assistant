"""静态 Skills 加载与 Resource 发布测试。"""

from __future__ import annotations

import json
from hashlib import sha256
from pathlib import Path

import pytest

from hqd_mcp.skills import CATALOG_URI, SkillConfigError, load_skills
from hqd_mcp.tools.loader import load_tools

SKILLS_DIR = Path(__file__).resolve().parents[1] / "skills"


EXPECTED_SKILLS = {
    "collection-task-diagnosis",
    "dataset-quality-triage",
    "dataset-overview",
    "dataset-sample-browsing",
    "datasource-exploration",
    "label-task-progress",
    "metadata-template-overview",
    "preprocess-task-overview",
    "project-overview",
    "quality-rule-catalog",
    "sample-processing-overview",
    "workflow-tasks",
}


def test_loads_all_skills():
    catalog = load_skills(str(SKILLS_DIR))

    names = {item.uri.split("/")[2] for item in catalog.files}
    assert names == EXPECTED_SKILLS

    parsed = json.loads(catalog.text)
    assert parsed["protocol"] == "assistant-mcp-skills-v1"
    assert len(parsed["skills"]) == len(EXPECTED_SKILLS)
    assert catalog.digest == sha256(catalog.text.encode("utf-8")).hexdigest()

    read_tools = {
        tool.name for tool in load_tools(str(SKILLS_DIR.parent / "tools")) if tool.risk == "read"
    }
    files = {item.uri: item.text for item in catalog.files}
    for skill in parsed["skills"]:
        assert skill["tools"]
        assert set(skill["tools"]) <= read_tools
        for entry in skill["files"]:
            text = files[f"assistant-skill://{skill['name']}/{entry['path']}"]
            assert entry["digest"] == sha256(text.encode("utf-8")).hexdigest()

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
