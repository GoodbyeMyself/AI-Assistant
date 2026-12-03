/** 通过部署凭据检查制品目录，只输出条目数量。 */
const endpoint = process.argv.includes("--local")
    ? `http://127.0.0.1:${process.env.INTEGRATION_RUNNER_PORT ?? 4319}`
    : process.env.INTEGRATION_RUNNER_URL;

try {
    const response = await fetch(new URL("/catalog", endpoint), {
        headers: { authorization: `Bearer ${process.env.INTEGRATION_RUNNER_TOKEN ?? ""}` },
        redirect: "error",
        signal: AbortSignal.timeout(3000),
    });
    if (!response.ok) throw new Error("Catalog request failed");
    const { installed, available } = await response.json();
    if (!Array.isArray(installed) || !Array.isArray(available)) throw new Error("Invalid catalog");
    console.log(
        `Integration runner ready: ${installed.length} installed, ${available.length} available.`,
    );
} catch {
    console.error("Integration runner catalog is unavailable.");
    process.exitCode = 1;
}
