import { queryProtectionAudit } from "./configured-tools/protection-audit.js";

try {
  const args = process.argv.slice(2);
  const values: Record<string, string> = {};
  for (let index = 0; index < args.length; index += 2) {
    const name = args[index];
    const value = args[index + 1];
    if (!name || !["--limit", "--before", "--tool"].includes(name) || !value || Object.hasOwn(values, name))
      throw new Error("Invalid query arguments.");
    values[name] = value;
  }
  const directory = process.env["PRODUCT_A_PROTECTION_AUDIT_DIR"];
  if (!directory) throw new Error("Audit directory is not configured.");
  const output = queryProtectionAudit(directory, {
    limit: Number(values["--limit"] ?? "50"),
    ...(values["--before"] === undefined ? {} : { before: values["--before"] }),
    ...(values["--tool"] === undefined ? {} : { tool: values["--tool"] }),
  });
  process.stdout.write(`${JSON.stringify(output)}\n`);
} catch {
  process.stderr.write("Audit query failed. Check configuration and arguments.\n");
  process.exitCode = 1;
}
