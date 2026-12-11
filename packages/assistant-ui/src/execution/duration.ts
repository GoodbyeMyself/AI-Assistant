/** 为步骤与回答操作栏格式化同一套耗时文案。 */

export function formatExecutionDuration(milliseconds: number | undefined): string | undefined {
    if (milliseconds === undefined || !Number.isSafeInteger(milliseconds) || milliseconds < 0)
        return undefined;
    if (milliseconds > 0 && milliseconds < 100) return "< 0.1 秒";
    if (milliseconds < 10_000) return `${(milliseconds / 1_000).toFixed(1)} 秒`;

    const seconds = Math.round(milliseconds / 1_000);
    if (seconds < 60) return `${seconds} 秒`;
    return `${Math.floor(seconds / 60)} 分 ${seconds % 60} 秒`;
}
