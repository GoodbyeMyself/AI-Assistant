/** 提供部署构建信息的类型声明。 */

export function createBuildInfo(): {
    builtAt: string;
    branch: string;
    commit: string;
    dirty: boolean | "unknown";
};
