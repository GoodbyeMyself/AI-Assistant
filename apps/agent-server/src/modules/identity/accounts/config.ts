/** 平台身份与账号认证。 */

import { z } from "zod";

export const platformAccountsConfigSchema = z
    .object({
        tenantId: z.string().regex(/^platform:[a-z0-9][a-z0-9._-]{0,79}$/),
        browserOrigins: z.array(z.string().url()).min(1).max(20),
        localHttp: z.boolean().default(false),
        sessionHours: z.number().int().min(1).max(24).default(8),
        businessCredentialHours: z.number().int().min(1).max(24).default(8),
        hostGrantTargets: z
            .array(
                z
                    .object({
                        serverId: z.string().regex(/^[a-z0-9][a-z0-9._-]{1,63}$/),
                        issuerRef: z.string().min(1).max(200).regex(/^\S+$/),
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
        if (
            new Set(config.hostGrantTargets.map((target) => target.serverId)).size !==
            config.hostGrantTargets.length
        )
            ctx.addIssue({
                code: "custom",
                message: "Each MCP target must have one explicit host issuer.",
                path: ["hostGrantTargets"],
            });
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
