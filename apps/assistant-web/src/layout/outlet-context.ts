import type { AssistantApiTransport } from "@assistant/assistant-transport";
import type { SelectedBusinessObject } from "@assistant/assistant-ui";
import { useOutletContext } from "react-router-dom";

import type { Profile } from "../config/identity.js";

export type AppOutletContext = {
  transport: AssistantApiTransport;
  profile: Profile;
  isAdmin: boolean;
  platformAccount?: boolean;
  selectedObject: SelectedBusinessObject | undefined;
};

export function useAppOutletContext(): AppOutletContext {
  const context = useOutletContext<AppOutletContext>();
  if (context === undefined) {
    throw new Error("App routes must render inside AppLayout.");
  }
  return context;
}
