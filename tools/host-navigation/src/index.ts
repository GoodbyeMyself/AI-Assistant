/**
 * 宿主导航平台扩展入口。
 * 注册 present_navigation 只读 Tool，将模型输入规范化为 host.navigate 展示数据；
 * 实际跳转由嵌入宿主在用户点击后按本地白名单解析 opaque target。
 */

import { hostNavigationActionSchema } from "@assistant/contracts";
import type { PlatformExtensionDefinition } from "@assistant/platform-extension-runtime";

import { fileURLToPath } from "node:url";

// 扩展包根目录，供运行时解析 Manifest 与资源相对路径。
const extensionRoot = fileURLToPath(new URL("../", import.meta.url));

export const platformExtension = {
    rootDirectory: extensionRoot,
    manifest: {
        id: "host-navigation",
        version: "1.0.0",
        apiVersion: "1",
        description: "在用户点击后、经宿主白名单校验的声明式导航动作。",
        contributes: {
            tools: [
                {
                    name: "present_navigation",
                    riskLevel: "read",
                    requiredPermissions: [],
                },
            ],
            skills: [],
        },
    },
    tools: [
        {
            name: "present_navigation",
            description:
                "仅在用户明确要求打开或访问宿主页面时，生成导航按钮。只能使用宿主上下文中已声明的不透明 target 动作键；不得编造 URL 或路径。",
            inputSchema: {
                type: "object",
                additionalProperties: false,
                required: ["target", "label"],
                properties: {
                    target: {
                        type: "string",
                        minLength: 3,
                        maxLength: 120,
                        pattern: "^[a-z][a-z0-9]*(?:[._:-][a-z0-9]+)*$",
                    },
                    label: { type: "string", minLength: 1, maxLength: 80 },
                    parameters: {
                        type: "object",
                        maxProperties: 16,
                        additionalProperties: {
                            type: ["string", "number", "boolean", "null"],
                        },
                    },
                },
            },
            execute: (input) => {
                // 经契约 Schema 校验字段与 target 形态；parameters 可选，未传时不写入动作体。
                const hostAction = hostNavigationActionSchema.parse({
                    type: "host.navigate",
                    target: input["target"],
                    label: input["label"],
                    ...(input["parameters"] === undefined
                        ? {}
                        : { parameters: input["parameters"] }),
                });

                // 冻结成功载荷，避免运行时被改写后误传给宿主事件通道。
                return Promise.resolve(Object.freeze({ status: "success", hostAction }));
            },
        },
    ],
} as const satisfies PlatformExtensionDefinition;
