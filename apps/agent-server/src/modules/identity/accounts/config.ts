/** 平台身份与账号认证；本文件实现 config.ts。 */

import { httpProfileConfigSchema } from "../http-profile-identity.js";
import { z } from "zod";

export const platformAccountsConfigSchema = z
    .object({
        tenantId: z.string().regex(/^platform:[a-z0-9][a-z0-9._-]{0,79}$/),
        browserOrigins: z.array(z.string().url()).min(1).max(20),
        localHttp: z.boolean().default(false),
        sessionHours: z.number().int().min(1).max(24).default(8),
        mcpIdentityOrigins: z.array(z.string().url()).max(50).default([]),
        mcpAccounts: z
            .array(
                z
                    .object({
                        serverId: z.string().regex(/^[a-z0-9][a-z0-9._-]{1,63}$/),
                        identity: httpProfileConfigSchema,
                        loginUrl: z.string().url().optional(),
                        bindingHours: z.number().int().min(1).max(24).default(8),
                    })
                    .strict(),
            )
            .max(50)
            .default([]),
        bootstrapAdmin: z
            .object({
                username: z.string().regex(/^[a-z][a-z0-9._-]{2,63}$/),
                displayName: z.string().min(1).max(100),
                passwordHash: z.string().regex(/^scrypt-v1:[a-f0-9]{48}:[a-f0-9]{64}$/),
            })
            .strict()
            .optional(),
    })
    .strict()
    .superRefine((config, ctx) => {
        for (const raw of config.mcpIdentityOrigins) {
            const url = new URL(raw);
            if (url.origin !== raw || !["http:", "https:"].includes(url.protocol))
                ctx.addIssue({
                    code: "custom",
                    message: "Invalid approved business identity origin.",
                    path: ["mcpIdentityOrigins"],
                });
        }
        if (new Set(config.mcpAccounts.map((p) => p.serverId)).size !== config.mcpAccounts.length)
            ctx.addIssue({
                code: "custom",
                message: "Duplicate MCP account providers.",
                path: ["mcpAccounts"],
            });
        for (const provider of config.mcpAccounts) {
            if (provider.loginUrl) {
                const url = new URL(provider.loginUrl);
                if (
                    url.username ||
                    url.password ||
                    url.hash ||
                    url.search ||
                    (url.protocol !== "https:" &&
                        !(
                            provider.identity.localHttp &&
                            url.protocol === "http:" &&
                            ["127.0.0.1", "localhost"].includes(url.hostname)
                        ))
                )
                    ctx.addIssue({
                        code: "custom",
                        message: "Invalid approved business login URL.",
                        path: ["mcpAccounts"],
                    });
            }
        }
        for (const raw of config.browserOrigins) {
            const url = new URL(raw);
            if (
                url.origin !== raw ||
                (url.protocol !== "https:" &&
                    !(
                        config.localHttp &&
                        url.protocol === "http:" &&
                        ["127.0.0.1", "localhost"].includes(url.hostname)
                    ))
            )
                ctx.addIssue({
                    code: "custom",
                    message:
                        "Use canonical HTTPS origins or explicit loopback development origins.",
                    path: ["browserOrigins"],
                });
        }
    });
export type PlatformAccountsConfig = z.infer<typeof platformAccountsConfigSchema>;
