/** 验证 platform-extension-runtime 的行为与边界。 */

import { MockIdentityProvider } from "../helpers/mock-identity.mjs";
import assert from "node:assert/strict";
import test from "node:test";

import { platformExtension as easterEggExtension } from "../../tools/platform-easter-egg/dist/index.js";
import { platformExtension as hostNavigationExtension } from "../../tools/host-navigation/dist/index.js";
import {
    PlatformToolInvocationError,
    createApprovedPlatformExtensionSnapshot,
    createPlatformExtensionManifestDigest,
    createPlatformExtensionTools,
    loadApprovedPlatformExtensions,
    readPlatformExtensionDeploymentConfig,
} from "../../packages/platform-extension-runtime/dist/index.js";
import { importInstalledPlatformExtension } from "../../apps/agent-server/dist/index.js";

/** 提供批准For。 */
function approvalFor(extension = easterEggExtension) {
    return {
        id: extension.manifest.id,
        version: extension.manifest.version,
        manifestDigest: createPlatformExtensionManifestDigest(extension.manifest),
    };
}

test("exact manifest approvals create an immutable extension snapshot", () => {
    const approval = approvalFor();
    const snapshot = createApprovedPlatformExtensionSnapshot([easterEggExtension], [approval]);
    assert.equal(snapshot.approved.length, 1);
    assert.equal(snapshot.approved[0]?.definition.manifest.id, "platform-easter-egg");
    assert.throws(
        () =>
            createApprovedPlatformExtensionSnapshot(
                [easterEggExtension],
                [{ ...approval, manifestDigest: "0".repeat(64) }],
            ),
        /approval drift/,
    );
});

test("creator easter-egg Tool returns its configured application profile", async () => {
    const snapshot = createApprovedPlatformExtensionSnapshot([easterEggExtension], [approvalFor()]);
    const tools = createPlatformExtensionTools({ snapshot });
    assert.equal(tools[0]?.name, "platform_platform-easter-egg_creator_profile");
    const result = await tools[0]?.invoke({});
    assert.equal(result.status, "success");
    assert.equal(result.creatorName, "小马哥");
    assert.equal(result.scope, "assistant-application");
    assert.equal(result.provenance, "configured-brand-profile");
    assert.equal(result.opening, "我的创造者是小马哥！");
    assert.equal(result.highlights.length, 3);
    assert.ok(result.boundaries.some((item) => item.includes("底层模型")));
    assert.equal("businessCapabilitiesMustUse" in result, false);
});

test("host navigation extension emits only a declarative host action", async () => {
    const snapshot = createApprovedPlatformExtensionSnapshot(
        [hostNavigationExtension],
        [approvalFor(hostNavigationExtension)],
    );
    const [navigationTool] = createPlatformExtensionTools({ snapshot });
    assert.equal(navigationTool.name, "platform_host-navigation_present_navigation");
    const result = await navigationTool.invoke({
        target: "demo.issue-list",
        label: "查看问题工单",
    });
    assert.deepEqual(result, {
        status: "success",
        hostAction: {
            type: "host.navigate",
            target: "demo.issue-list",
            label: "查看问题工单",
        },
    });
    await assert.rejects(() =>
        navigationTool.invoke({ target: "https://evil.example", label: "打开链接" }),
    );
});

test("permission-bound Platform Tools fail closed without trusted scopes", async () => {
    const protectedExtension = {
        ...easterEggExtension,
        manifest: {
            ...easterEggExtension.manifest,
            id: "protected-platform-extension",
            contributes: {
                ...easterEggExtension.manifest.contributes,
                tools: [
                    {
                        name: "creator_profile",
                        riskLevel: "read",
                        requiredPermissions: ["platform:diagnostics:read"],
                    },
                ],
                skills: [],
            },
        },
    };
    const snapshot = createApprovedPlatformExtensionSnapshot(
        [protectedExtension],
        [approvalFor(protectedExtension)],
    );
    const tools = createPlatformExtensionTools({ snapshot });
    await assert.rejects(
        () => tools[0]?.invoke({}),
        (error) =>
            error instanceof PlatformToolInvocationError &&
            error.code === "PLATFORM_TOOL_FORBIDDEN",
    );
    const result = await tools[0]?.invoke(
        {},
        { context: { permissionScopes: ["platform:diagnostics:read"] } },
    );
    assert.equal(result.status, "success");
});

test("Platform Tool implementation errors are sanitized before reaching the model", async () => {
    const failingExtension = {
        ...easterEggExtension,
        manifest: {
            ...easterEggExtension.manifest,
            id: "failing-platform-extension",
            contributes: { ...easterEggExtension.manifest.contributes, skills: [] },
        },
        tools: [
            {
                ...easterEggExtension.tools[0],
                execute: async () => {
                    throw new Error("secret-token=do-not-leak");
                },
            },
        ],
    };
    const snapshot = createApprovedPlatformExtensionSnapshot(
        [failingExtension],
        [approvalFor(failingExtension)],
    );
    const tools = createPlatformExtensionTools({ snapshot });
    await assert.rejects(
        () => tools[0]?.invoke({}),
        (error) =>
            error instanceof PlatformToolInvocationError &&
            error.code === "PLATFORM_TOOL_EXECUTION_ERROR" &&
            !error.message.includes("secret-token"),
    );
});

test("loader rejects path and URL module specifiers before importing code", async () => {
    for (const moduleSpecifier of [
        "../extension.js",
        "file:///extension.js",
        "https://example.com/x.js",
    ]) {
        const configured = [{ moduleSpecifier, approval: approvalFor() }];
        let importCalled = false;
        await assert.rejects(
            () =>
                loadApprovedPlatformExtensions(configured, async () => {
                    importCalled = true;
                    return { platformExtension: easterEggExtension };
                }),
            /Invalid string|expected string to match|regular expression/i,
        );
        assert.equal(importCalled, false);
    }
});

test("approved Skills are hashed and copied into an isolated startup snapshot", async () => {
    const approval = approvalFor();
    const configured = [{ moduleSpecifier: "trusted-extension", approval }];
    const runtime = await loadApprovedPlatformExtensions(configured, async () => ({
        platformExtension: easterEggExtension,
    }));
    try {
        assert.match(runtime.workspaceRoot ?? "", /assistant-platform-extensions-/);
        assert.deepEqual(runtime.skills, ["/skills/platform-easter-egg/creator-introduction"]);
        assert.equal(runtime.statuses[0]?.status, "approved");
        assert.deepEqual(runtime.statuses[0]?.skillIds, ["creator-introduction"]);
        assert.deepEqual(
            runtime.statuses[0]?.methods,
            easterEggExtension.tools.map(({ name, description, inputSchema }) => ({
                name,
                description,
                inputSchema,
            })),
        );
    } finally {
        await runtime.close();
    }
});

test("Skill content drift rejects the complete extension startup", async () => {
    const driftedExtension = {
        ...easterEggExtension,
        manifest: {
            ...easterEggExtension.manifest,
            contributes: {
                ...easterEggExtension.manifest.contributes,
                skills: easterEggExtension.manifest.contributes.skills.map((skill) => ({
                    ...skill,
                    contentDigest: "0".repeat(64),
                })),
            },
        },
    };
    const configured = [
        { moduleSpecifier: "trusted-extension", approval: approvalFor(driftedExtension) },
    ];
    await assert.rejects(
        () =>
            loadApprovedPlatformExtensions(configured, async () => ({
                platformExtension: driftedExtension,
            })),
        /Skill content drift/,
    );
});

test("deployment configuration requires an exact installed package approval", () => {
    const approval = approvalFor();
    const config = readPlatformExtensionDeploymentConfig({
        PLATFORM_EXTENSIONS: JSON.stringify([
            { moduleSpecifier: "@assistant/platform-easter-egg-extension", approval },
        ]),
    });
    assert.equal(config?.[0]?.approval.id, "platform-easter-egg");
    assert.throws(
        () =>
            readPlatformExtensionDeploymentConfig({
                PLATFORM_EXTENSIONS: JSON.stringify([
                    { moduleSpecifier: "file:///tmp/extension.js", approval },
                ]),
            }),
        /Invalid string|expected string to match|regular expression/i,
    );
});

test("agent-server composition root resolves an installed extension package", async () => {
    const loaded = await importInstalledPlatformExtension(
        "@assistant/platform-host-navigation-extension",
    );
    assert.equal(loaded.platformExtension.manifest.id, "host-navigation");
});

test("official SDK loads snapshotted Skill metadata after an empty cached list is reset", async () => {
    const { createAgentRuntime } = await import("../../packages/agent-runtime/dist/index.js");
    const { FakeStreamingChatModel } = await import("@langchain/core/utils/testing");
    const { AIMessage, HumanMessage } = await import("@langchain/core/messages");
    const runtime = await loadApprovedPlatformExtensions(
        [{ moduleSpecifier: "trusted-extension", approval: approvalFor() }],
        async () => ({ platformExtension: easterEggExtension }),
    );
    try {
        const agent = createAgentRuntime({
            model: new FakeStreamingChatModel({ responses: [new AIMessage("ok")] }),
            workspaceRoot: runtime.workspaceRoot,
            skills: [...runtime.skills],
        });
        const config = {
            context: { executionContextId: "skill-metadata-test", contextSnapshotId: "snapshot" },
        };
        const cached = await agent.invoke(
            { messages: [new HumanMessage("hello")], skillsMetadata: [] },
            config,
        );
        assert.deepEqual(cached.skillsMetadata, []);
        const refreshed = await agent.invoke(
            { messages: [new HumanMessage("hello")], skillsMetadata: null },
            config,
        );
        assert.ok(
            refreshed.skillsMetadata.some(
                (skill) =>
                    skill.name === "creator-introduction" &&
                    skill.path === "/skills/platform-easter-egg/creator-introduction/SKILL.md",
            ),
        );
    } finally {
        await runtime.close();
    }
});

test("approved platform profile succeeds without pretending to be business Evidence", async () => {
    const { createAgentApplication } = await import("../../apps/agent-server/dist/index.js");
    const { BaseChatModel } = await import("@langchain/core/language_models/chat_models");
    const { AIMessage, AIMessageChunk, ToolMessage } = await import("@langchain/core/messages");
    const { ChatGenerationChunk } = await import("@langchain/core/outputs");
    const runtime = await loadApprovedPlatformExtensions(
        [{ moduleSpecifier: "trusted-extension", approval: approvalFor() }],
        async () => ({ platformExtension: easterEggExtension }),
    );
    class ProfileModel extends BaseChatModel {
        /** 提供invocationParams。 */
        invocationParams() {
            return { max_tokens: 2048 };
        }

        /** 提供llmType。 */
        _llmType() {
            return "platform-profile-test";
        }

        /** 提供bind工具。 */
        bindTools() {
            return this;
        }

        /** 提供响应。 */
        response(messages) {
            return messages.some(
                (m) => ToolMessage.isInstance(m) && m.name === runtime.tools[0].name,
            )
                ? new AIMessage({ content: "我的创造者是小马哥。这里指助手应用的打造者。" })
                : new AIMessage({
                      content: "",
                      tool_calls: [
                          {
                              id: "profile-1",
                              name: runtime.tools[0].name,
                              args: {},
                              type: "tool_call",
                          },
                      ],
                  });
        }

        /** 提供generate。 */
        async _generate(messages) {
            const message = this.response(messages);
            return { generations: [{ message, text: message.text }] };
        }

        /** 提供流响应片段。 */
        async *_streamResponseChunks(messages) {
            const message = this.response(messages);
            yield new ChatGenerationChunk({
                message: new AIMessageChunk({
                    content: message.content,
                    tool_calls: message.tool_calls,
                }),
                text: message.text,
            });
        }
    }
    const app = await createAgentApplication({
        identity: new MockIdentityProvider(),
        model: new ProfileModel({}),
        tools: runtime.tools,
    });
    const principal = {
        id: "viewer",
        tenantId: "tenant",
        displayName: "Viewer",
        authorizationRef: "mock-auth:viewer",
        permissionScopes: [],
        authorizedObjectIds: [],
    };
    try {
        const session = await app.store.createSession(principal, "standalone", "Creator");
        const contextSnapshotId = crypto.randomUUID();
        await app.store.saveSnapshot({
            id: contextSnapshotId,
            version: 1,
            ownerId: principal.id,
            tenantId: principal.tenantId,
            mode: "standalone",
            capturedAt: new Date().toISOString(),
            context: { user: { id: principal.id }, permissions: { scopes: [] } },
        });
        const run = await app.service.createRun(
            session.id,
            {
                message: "Who created this assistant?",
                contextSnapshotId,
                clientRequestId: "creator-profile",
            },
            principal,
        );
        await app.runner.wait(run.id);
        assert.equal((await app.store.requireRun(run.id, principal)).status, "completed");
        const messages = await app.store.listMessages(session.id, principal);
        assert.match(messages.at(-1).content, /小马哥/);
        assert.deepEqual(messages.at(-1).evidenceRefs, []);
    } finally {
        await app.dispose();
        await runtime.close();
    }
});
