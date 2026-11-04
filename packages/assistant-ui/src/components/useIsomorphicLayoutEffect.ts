/** useIsomorphicLayoutEffect模块，负责 src/components 下的实现。 */

import { useEffect, useLayoutEffect } from "react";

const hasWindow =
    typeof (globalThis as typeof globalThis & { window?: unknown }).window !== "undefined";

export const useIsomorphicLayoutEffect = hasWindow ? useLayoutEffect : useEffect;
