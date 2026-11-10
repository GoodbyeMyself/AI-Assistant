// 用 TypeScript 语法树验证生产源码与 workspace 包的依赖边界。
import assert from "node:assert/strict";
import { readdirSync, readFileSync } from "node:fs";
import { dirname, join, resolve, sep } from "node:path";
import { fileURLToPath } from "node:url";
import test from "node:test";
import ts from "typescript";

const root = fileURLToPath(new URL("../../", import.meta.url));
const layers = ["apps", "packages", "core", "extensions"];
const dependencyFields = [
    "dependencies",
    "devDependencies",
    "peerDependencies",
    "optionalDependencies",
];

/** 读取 workspace 包及其声明的依赖。 */
function readPackages() {
    return layers.flatMap((layer) =>
        readdirSync(join(root, layer), { withFileTypes: true })
            .filter(
                (entry) =>
                    entry.isDirectory() &&
                    // 历史实验目录保留源码，已从 pnpm workspace 排除。
                    !(layer === "apps" && entry.name === "copilotkit-shell-spike"),
            )
            .map((entry) => {
                const directory = join(root, layer, entry.name);
                const manifest = JSON.parse(readFileSync(join(directory, "package.json"), "utf8"));
                const dependencies = Object.assign(
                    {},
                    ...dependencyFields.map((field) => manifest[field]),
                );
                return { directory, layer, manifest, dependencies };
            }),
    );
}

const packages = readPackages();
const byName = new Map(packages.map((pkg) => [pkg.manifest.name, pkg]));

/** 检查跨包依赖的方向。 */
function allowsDependency(source, target) {
    if (source === target) return true;
    if (target.layer === "apps") return false;
    if (source.layer === "core") return target.layer === "core";
    if (target.layer === "extensions") return source.manifest.name === "@assistant/agent-server";
    return true;
}

/** 从语法树提取模块名和诊断位置。 */
function references(file, contents) {
    const source = ts.createSourceFile(file, contents, ts.ScriptTarget.Latest, true);
    const result = [];

    /** 递归识别静态与字面量模块引用。 */
    function visit(node) {
        let specifier;
        if (ts.isImportDeclaration(node) || ts.isExportDeclaration(node)) {
            specifier = node.moduleSpecifier;
        } else if (ts.isExternalModuleReference(node)) {
            specifier = node.expression;
        } else if (ts.isImportTypeNode(node) && ts.isLiteralTypeNode(node.argument)) {
            specifier = node.argument.literal;
        } else if (
            ts.isCallExpression(node) &&
            (node.expression.kind === ts.SyntaxKind.ImportKeyword ||
                (ts.isIdentifier(node.expression) && node.expression.text === "require"))
        ) {
            specifier = node.arguments[0];
        }
        if (specifier && ts.isStringLiteralLike(specifier)) {
            const { line } = source.getLineAndCharacterOfPosition(specifier.getStart(source));
            result.push({ name: specifier.text, line: line + 1 });
        }
        ts.forEachChild(node, visit);
    }

    visit(source);
    return result;
}

/** 模块不得反向依赖应用装配层，类型引用也遵循同一边界。 */
function internalViolation(source, file, destination) {
    if (source.manifest.name !== "@assistant/agent-server") return undefined;
    const modules = join(source.directory, "src", "modules") + sep;
    const composition = join(source.directory, "src", "composition") + sep;
    if (file.startsWith(modules) && destination.startsWith(composition)) {
        return "模块不得依赖 composition 装配层";
    }
    return undefined;
}

/** 核对公开入口和文件路径，避免别名绕过包边界。 */
function violation(source, file, name, options) {
    const packageName = name
        .split("/")
        .slice(0, name.startsWith("@") ? 2 : 1)
        .join("/");
    const target = byName.get(packageName);
    if (target) {
        const entry = name === packageName ? "." : `.${name.slice(packageName.length)}`;
        if (!allowsDependency(source, target)) return "依赖方向不允许";
        if (source !== target && !Object.hasOwn(source.dependencies, packageName)) {
            return "未声明 workspace 依赖";
        }
        if (!Object.hasOwn(target.manifest.exports ?? {}, entry)) return "引用了非公开入口";
        return undefined;
    }

    if (name.startsWith("@assistant/")) return "未知的平台包";
    if (/^(?:file:|\/)/.test(name)) return "禁止引用绝对文件路径";
    if (name.startsWith(".")) {
        const destination = resolve(dirname(file), name);
        if (!destination.startsWith(source.directory + sep)) return "相对路径越过包边界";
        return internalViolation(source, file, destination);
    }

    const resolved = ts.resolveModuleName(name, file, options, ts.sys).resolvedModule;
    if (resolved && !resolved.isExternalLibraryImport) {
        const destination = resolve(resolved.resolvedFileName);
        if (!destination.startsWith(source.directory + sep)) return "别名越过包边界";
        return internalViolation(source, file, destination);
    }
    return undefined;
}

/** 按包的 TypeScript 配置扫描生产源码，测试和构建产物不计入。 */
test("生产源码及依赖声明遵守架构边界", () => {
    const errors = [];
    let files = 0;
    let imports = 0;
    for (const pkg of packages) {
        for (const [name, version] of Object.entries(pkg.dependencies)) {
            const target = byName.get(name);
            if (
                /^(?:file:|link:|portal:|\.{1,2}\/|\/)/.test(version) ||
                (version.startsWith("workspace:") && !target) ||
                (name.startsWith("@assistant/") && !target) ||
                (target && (!version.startsWith("workspace:") || !allowsDependency(pkg, target)))
            ) {
                errors.push(`${pkg.manifest.name}/package.json: ${name} 的依赖声明越过边界`);
            }
        }

        const config = ts.readConfigFile(join(pkg.directory, "tsconfig.json"), ts.sys.readFile);
        assert.ok(!config.error, `${pkg.manifest.name} 缺少可读的 tsconfig.json`);
        const { options } = ts.parseJsonConfigFileContent(config.config, ts.sys, pkg.directory);
        const sources = ts.sys.readDirectory(join(pkg.directory, "src"), [
            ".ts",
            ".tsx",
            ".mts",
            ".cts",
            ".js",
            ".jsx",
            ".mjs",
            ".cjs",
        ]);
        assert.ok(sources.length > 0, `${pkg.manifest.name} 未扫描到生产源码`);
        files += sources.length;
        for (const file of sources) {
            for (const { name, line } of references(file, readFileSync(file, "utf8"))) {
                imports += 1;
                const reason = violation(pkg, file, name, options);
                if (reason) errors.push(`${file.slice(root.length)}:${line} ${name}：${reason}`);
            }
        }
    }
    assert.ok(files > 0 && imports > 0, "必须扫描到真实源码及依赖引用");
    assert.deepEqual(errors, [], errors.join("\n"));
});

/** 用真实包布局验证合法入口和各类绕行引用。 */
test("架构约束接受公开入口并拦截跨包反例", () => {
    const source = byName.get("@assistant/assistant-ui");
    const file = join(source.directory, "src", "boundary-fixture.ts");
    const options = {
        baseUrl: root,
        paths: { "@outside": ["apps/agent-server/src/server-main.ts"] },
    };
    const fixtures = [
        ['import type { T } from "@assistant/contracts";', undefined],
        ['export * from "@assistant/contracts/src/index.js";', "引用了非公开入口"],
        ['await import("../../../apps/agent-server/src/server-main.js");', "相对路径越过包边界"],
        ['type T = import("@outside").T;', "别名越过包边界"],
        ['import server = require("@assistant/agent-server");', "依赖方向不允许"],
        ['require("@assistant/unknown-business-package");', "未知的平台包"],
    ];
    for (const [contents, expected] of fixtures) {
        const found = references(file, contents);
        assert.equal(found.length, 1, contents);
        assert.equal(violation(source, file, found[0].name, options), expected, contents);
    }
});

/** 正反例验证模块引用方向，别名不能绕过包内装配边界。 */
test("服务端模块禁止直接或通过别名依赖装配层", () => {
    const source = byName.get("@assistant/agent-server");
    const file = join(source.directory, "src", "modules", "mcp", "fixture.ts");
    const options = {
        baseUrl: root,
        paths: { "@composition": ["apps/agent-server/src/composition/http-mcp-bootstrap.ts"] },
    };
    const blocked = "模块不得依赖 composition 装配层";
    const fixtures = [
        ['import type { T } from "../../composition/http-mcp-bootstrap.js";', blocked],
        ['export * from "../../composition/http-mcp-bootstrap.js";', blocked],
        ['await import("../../composition/http-mcp-bootstrap.js");', blocked],
        ['require("../../composition/http-mcp-bootstrap.js");', blocked],
        ['type T = import("@composition").T;', blocked],
        ['import type { T } from "./http-management.js";', undefined],
    ];
    for (const [contents, expected] of fixtures) {
        const found = references(file, contents);
        assert.equal(found.length, 1, contents);
        assert.equal(violation(source, file, found[0].name, options), expected, contents);
    }
    const compositionFile = join(source.directory, "src", "composition", "fixture.ts");
    assert.equal(
        violation(source, compositionFile, "../modules/mcp/http-management.js", options),
        undefined,
    );
});
