/// <reference types="vite/client" />
declare module "@dev-host/embed-entry";
declare module "@dev-host/web-app" {
    import type { ReactElement } from "react";
    export function App(props: { getAccessCredential: () => string }): ReactElement;
}
