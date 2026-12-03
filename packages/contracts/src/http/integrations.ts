/** 独立工具包和扩展包的目录与生命周期契约。 */
export type IntegrationKind = "tool" | "extension";

export interface IntegrationPackage {
    kind: IntegrationKind;
    id: string;
    name: string;
    version: string;
    description: string;
    digest: string;
    publisher?: string;
    iconPng?: string;
    tags?: string[];
    actions: { id: string; name: string; description: string }[];
    disabledActions?: string[];
}

export interface IntegrationCatalog {
    revision: number;
    installed: IntegrationPackage[];
    available: IntegrationPackage[];
}

export interface IntegrationChange {
    kind: IntegrationKind;
    id: string;
    digest: string;
    revision: number;
    action: "install" | "upgrade" | "uninstall";
}

export interface IntegrationToolActionChange {
    kind: "tool";
    id: string;
    digest: string;
    revision: number;
    action: "configure-action";
    actionId: string;
    enabled: boolean;
}
