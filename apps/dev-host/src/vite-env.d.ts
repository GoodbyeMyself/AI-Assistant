/// <reference types="vite/client" />
/** Vite alias 模块的类型声明，供 dev-host 引用 embed 与 web 源码入口。 */
declare module "@dev-host/embed-entry";
declare module "@dev-host/web-app" {
    import type { ReactElement } from "react";
    export function App(props: { getAccessCredential: () => string }): ReactElement;
}
