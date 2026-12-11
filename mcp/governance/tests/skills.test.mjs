/** 验证 skills 的行为与边界。 */

import assert from "node:assert/strict";
import test from "node:test";
import { mkdtempSync, mkdirSync, writeFileSync, rmSync, symlinkSync, realpathSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { Client, InMemoryTransport } from "@modelcontextprotocol/client";
import { loadGovernanceSkills, SKILL_CATALOG_URI } from "../dist/skills/load.js";
import { loadConfiguredTools } from "../dist/configured-tools/load.js";
import { createGovernanceMcpServer } from "../dist/server.js";
const skillsDirectory = fileURLToPath(new URL("../skills/", import.meta.url));
const toolsDirectory = fileURLToPath(new URL("../tools/", import.meta.url));

test("Skill catalog and documents are served over MCP Resources without changing Tool inventory", async () => {
    const skills = loadGovernanceSkills(skillsDirectory);
    const server = createGovernanceMcpServer({ tools: loadConfiguredTools(toolsDirectory), skills });
    const client = new Client({ name: "skill-protocol-test", version: "1" });
    const [a, b] = InMemoryTransport.createLinkedPair();
    try {
        await Promise.all([server.connect(b), client.connect(a)]);
        assert.equal((await client.listTools()).tools.length, 23);
        const catalog = await client.readResource({ uri: SKILL_CATALOG_URI });
        assert.equal(catalog.contents[0].text, skills.text);
        const manifest = JSON.parse(skills.text);
        assert.deepEqual(
            manifest.skills.find((skill) => skill.name === "metadata-task-diagnosis").tools,
            ["list_metadata_tasks", "get_metadata_task"],
        );
        const result = await client.readResource({
            uri: "assistant-skill://metadata-task-diagnosis/SKILL.md",
        });
        assert.equal(
            result.contents[0].text,
            skills.files.find(
                (file) => file.uri === "assistant-skill://metadata-task-diagnosis/SKILL.md",
            ).text,
        );
        const overview = manifest.skills.find((skill) => skill.name === "platform-capabilities");
        assert.deepEqual(overview.tools, []);
        const overviewResource = await client.readResource({
            uri: "assistant-skill://platform-capabilities/SKILL.md",
        });
        assert.equal(
            overviewResource.contents[0].text,
            skills.files.find(
                (file) => file.uri === "assistant-skill://platform-capabilities/SKILL.md",
            ).text,
        );
        await assert.rejects(
            client.readResource({ uri: "assistant-skill://metadata-task-diagnosis/secret.md" }),
        );
    } finally {
        await client.close();
        await server.close();
    }
});

test("Skill startup rejects missing or mutating Tool dependencies", () => {
    const skills = loadGovernanceSkills(skillsDirectory);
    assert.throws(() => createGovernanceMcpServer({ tools: [], skills }), /read-only/);
    const tools = loadConfiguredTools(toolsDirectory).map((tool) => ({ ...tool, risk: "write" }));
    assert.throws(() => createGovernanceMcpServer({ tools, skills }), /read-only/);
});

test("Skill content digest changes with content and rejects links, scripts and malformed frontmatter", () => {
    const root = mkdtempSync(join(realpathSync(tmpdir()), "mcp-skills-test-"));
    const skill = join(root, "example");
    mkdirSync(skill);
    const source =
        "---\nname: example\ndescription: Example workflow\nmetadata:\n  tools:\n    - list_metadata_tasks\n---\nCheck task state.\n";
    const document = join(skill, "SKILL.md");
    try {
        writeFileSync(document, source);
        const before = loadGovernanceSkills(root).digest;
        writeFileSync(document, source + "Report missing information.\n");
        assert.notEqual(loadGovernanceSkills(root).digest, before);
        const link = join(skill, "linked.md");
        symlinkSync(document, link);
        assert.throws(() => loadGovernanceSkills(root), /symbolic/);
        rmSync(link);
        writeFileSync(join(skill, "execute.js"), "throw new Error();");
        assert.throws(() => loadGovernanceSkills(root), /Invalid/);
        rmSync(join(skill, "execute.js"));
        writeFileSync(document, source.replace("name: example", "name: other"));
        assert.throws(() => loadGovernanceSkills(root), /name/);
    } finally {
        rmSync(root, { recursive: true, force: true });
    }
});

test("capability overview has no business Tool dependency and its inventory matches current YAML Tools", () => {
    const skills = loadGovernanceSkills(skillsDirectory);
    const manifest = JSON.parse(skills.text);
    const overview = manifest.skills.find((skill) => skill.name === "platform-capabilities");
    assert.deepEqual(overview.tools, []);
    const document = skills.files.find(
        (file) => file.uri === "assistant-skill://platform-capabilities/SKILL.md",
    );
    const declared = [...document.text.matchAll(/`([a-z]+(?:_[a-z]+)+)`/g)].map(
        (match) => match[1],
    );
    const tools = loadConfiguredTools(toolsDirectory);
    assert.deepEqual([...new Set(declared)].sort(), tools.map((tool) => tool.name).sort());
    const catalog = {
        ...skills,
        text: JSON.stringify({ ...manifest, skills: [overview] }),
        files: [document],
    };
    const server = createGovernanceMcpServer({ tools: [], skills: catalog });
    return server.close();
});
