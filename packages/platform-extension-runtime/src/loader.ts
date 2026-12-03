/**
 * 平台扩展 Loader：解析部署环境变量、按 bare 模块名动态加载扩展包，
 * 与审批记录对齐后产出 LangChain Tool、Skill 工作区及可观测 status。
 *
 * 仅接受已安装的 npm bare specifier（见 `moduleSpecifierSchema`），
 * 不接受路径、URL 或运行时上传；可选 `localSkillDirectory` 合并数据式本地 Skill 目录。
 */

import { z } from "zod";

import { createApprovedPlatformExtensionSnapshot } from "./approval.js";
import { createPlatformSkillSnapshot } from "./skill-snapshot.js";
import { readPlatformSkillDirectory } from "./skill-directory.js";
import { createPlatformExtensionTools } from "./tool-factory.js";
import type {
    ConfiguredPlatformExtension,
    PlatformExtensionModuleImporter,
    PlatformExtensionRuntime,
} from "./types.js";

/** 与 Node 动态 import 一致：scoped 或 unscoped 包名，禁止相对路径与 file URL。 */
const moduleSpecifierSchema = z
    .string()
    .regex(/^(?:@[a-z0-9][a-z0-9._-]*\/[a-z0-9][a-z0-9._-]*|[a-z0-9][a-z0-9._-]*)$/);

/** Manifest 审批绑定的 SHA-256 十六进制摘要。 */
const digestSchema = z.string().regex(/^[a-f0-9]{64}$/);

/** `PLATFORM_EXTENSIONS` JSON 数组元素形状：一条模块 specifier + 冻结审批字段。 */
const configuredExtensionsSchema = z.array(
    z
        .object({
            moduleSpecifier: moduleSpecifierSchema,
            approval: z
                .object({
                    id: z.string().regex(/^[a-z0-9][a-z0-9._-]{1,63}$/),
                    version: z.string().regex(/^\d+\.\d+\.\d+(?:-[0-9A-Za-z.-]+)?$/),
                    manifestDigest: digestSchema,
                })
                .strict(),
        })
        .strict(),
);

/**
 * 默认模块加载器：Node 动态 `import(moduleSpecifier)`。
 * 测试或宿主注入自定义 importer 时可替换，仍须返回 `{ platformExtension }` 形状。
 */
const defaultImporter: PlatformExtensionModuleImporter = async (moduleSpecifier) =>
    (await import(moduleSpecifier)) as PlatformExtensionModuleImporter extends (
        moduleSpecifier: string,
    ) => Promise<infer Module>
        ? Module
        : never;

/**
 * 读取并校验 `PLATFORM_EXTENSIONS` 环境变量。
 *
 * 未设置或仅空白时返回 `undefined`，表示本进程不挂载包式扩展；
 * 否则解析 JSON 并通过 Zod 校验每条配置的 specifier 与 approval 字段。
 */
export function readPlatformExtensionDeploymentConfig(
    environment: NodeJS.ProcessEnv,
): readonly ConfiguredPlatformExtension[] | undefined {
    const raw = environment["PLATFORM_EXTENSIONS"]?.trim();
    if (raw === undefined || raw.length === 0) return undefined;

    let parsed: unknown;
    try {
        parsed = JSON.parse(raw);
    } catch {
        throw new Error("PLATFORM_EXTENSIONS must be valid JSON.");
    }
    const configured = configuredExtensionsSchema.parse(parsed);

    // 同一模块或同一扩展 id 重复配置会导致审批与加载歧义，启动前即拒绝。
    const moduleSpecifiers = new Set<string>();
    const extensionIds = new Set<string>();
    for (const item of configured) {
        if (moduleSpecifiers.has(item.moduleSpecifier)) {
            throw new Error(`Duplicate Platform Extension module '${item.moduleSpecifier}'.`);
        }
        if (extensionIds.has(item.approval.id)) {
            throw new Error(`Duplicate Platform Extension approval '${item.approval.id}'.`);
        }
        moduleSpecifiers.add(item.moduleSpecifier);
        extensionIds.add(item.approval.id);
    }
    return Object.freeze(configured);
}

/**
 * 加载 `configured` 中的扩展模块，构建运行时 Tool 与 Skill 快照。
 *
 * @param configured - 通常来自 `readPlatformExtensionDeploymentConfig` 或等价部署配置
 * @param importer - 模块加载实现，默认动态 import
 * @param localSkillDirectory - 可选；运维配置的本地 Skill 根目录（如 `PLATFORM_SKILLS_DIR`）
 */
export async function loadApprovedPlatformExtensions(
    configured: readonly ConfiguredPlatformExtension[],
    importer: PlatformExtensionModuleImporter = defaultImporter,
    localSkillDirectory?: string,
): Promise<PlatformExtensionRuntime> {
    // 并行加载各扩展包；加载前再次校验 specifier，防止调用方绕过环境变量解析路径。
    const modules = await Promise.all(
        configured.map(async (item) => {
            moduleSpecifierSchema.parse(item.moduleSpecifier);
            return importer(item.moduleSpecifier);
        }),
    );

    const local =
        localSkillDirectory === undefined
            ? undefined
            : await readPlatformSkillDirectory(localSkillDirectory);

    // 包式扩展与本地 Skill 虚拟扩展一并进入快照，审批列表须与 definition 条数、id 对齐。
    const snapshot = createApprovedPlatformExtensionSnapshot(
        [
            ...modules.map((module) => module.platformExtension),
            ...(local ? [local.definition] : []),
        ],
        [...configured.map((item) => item.approval), ...(local ? [local.approval] : [])],
    );

    const tools = Object.freeze(createPlatformExtensionTools({ snapshot }));
    const skillSnapshot = await createPlatformSkillSnapshot(snapshot);
    const statuses = Object.freeze(
        snapshot.approved.map(({ definition, manifestDigest }) =>
            Object.freeze({
                id: definition.manifest.id,
                version: definition.manifest.version,
                manifestDigest,
                toolCount: definition.manifest.contributes.tools.length,
                skillCount: definition.manifest.contributes.skills.length,
                methods: definition.tools.map(({ name, description, inputSchema }) => ({
                    name,
                    description,
                    inputSchema,
                })),
                skillIds: definition.manifest.contributes.skills.map(({ id }) => id),
                status: "approved",
            }),
        ),
    );

    // workspaceRoot 仅在有 Skill 物化时出现；close 释放临时目录，与 Tool 无额外 teardown。
    return Object.freeze({
        tools,
        skills: skillSnapshot.skills,
        statuses,
        ...(skillSnapshot.workspaceRoot === undefined
            ? {}
            : { workspaceRoot: skillSnapshot.workspaceRoot }),
        close: () => skillSnapshot.close(),
    });
}
