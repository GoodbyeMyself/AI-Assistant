/** SSR 安全的 layout effect 别名。 */
import { useEffect, useLayoutEffect } from "react";

const hasWindow =
    typeof (globalThis as typeof globalThis & { window?: unknown }).window !== "undefined";

export const useIsomorphicLayoutEffect = hasWindow ? useLayoutEffect : useEffect;
