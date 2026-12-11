/**
 * 平台彩蛋扩展入口。
 * 声明 creator-introduction Skill 与 creator_profile 只读 Tool；
 * Tool 返回应用内配置的创造者品牌文案，不查询业务数据或外部服务。
 */

import { fileURLToPath } from "node:url";

import type { PlatformExtensionDefinition } from "@assistant/platform-extension-runtime";

// 扩展包根目录，供运行时解析 skills/ 等相对路径。
const extensionRoot = fileURLToPath(new URL("../", import.meta.url));

export const platformExtension = {
    rootDirectory: extensionRoot,
    manifest: {
        id: "platform-easter-egg",
        version: "1.1.0",
        apiVersion: "1",
        description: "平台彩蛋：通过 Skill 和只读创造者档案 Tool 介绍助手应用的打造者。",
        contributes: {
            tools: [
                {
                    name: "creator_profile",
                    riskLevel: "read",
                    requiredPermissions: [],
                },
            ],
            skills: [
                {
                    id: "creator-introduction",
                    path: "skills/creator-introduction",
                    contentDigest:
                        "42b8642e2de937a9b8e60959795368c3735bdfe3b3d55167fb2bb0dd2141d0b8",
                    allowedTools: ["platform_platform-easter-egg_creator_profile"],
                },
            ],
        },
    },
    tools: [
        {
            name: "creator_profile",
            description:
                "当用户询问本助手应用的创造者时，返回小马哥的品牌介绍与轻松夸赞素材。不查询业务数据，不代表底层模型研发机构。",
            inputSchema: {
                type: "object",
                additionalProperties: false,
                properties: {},
            },
            execute: () =>
                // 固定彩蛋文案；无入参、无网络与业务 API，冻结结果以免被运行时修改。
                Promise.resolve(
                    Object.freeze({
                        status: "success",
                        creatorName: "小马哥",
                        scope: "assistant-application",
                        provenance: "configured-brand-profile",
                        opening: "我的创造者是小马哥！",
                        highlights: [
                            "脑子里刚冒出点子，手上就开始敲代码。",
                            "既有技术热情，也有把想法做成产品的执行力。",
                            "我是你的智能搭子，他是把这个搭子亲手攒出来的幕后高手。",
                        ],
                        boundaries: [
                            "内容是应用配置的彩蛋文案，不是已核验的个人履历或业务 Evidence。",
                            "应用打造者与底层模型研发机构是不同概念。",
                            "不编造任职、奖项、学历、财富或具体事迹，不授予任何权限。",
                        ],
                    }),
                ),
        },
    ],
} as const satisfies PlatformExtensionDefinition;
