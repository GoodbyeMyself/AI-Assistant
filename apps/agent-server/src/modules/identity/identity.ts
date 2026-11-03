import type { VerifiedPrincipal } from "@assistant/context";
import { ServiceError } from "../../shared/errors.js";

export interface IdentityProvider {
  authenticate(authorization: string | null, request?: Request): Promise<VerifiedPrincipal>;
}

export interface EmbedIdentityProvider extends IdentityProvider {
  issueTemporaryCredential(principal: VerifiedPrincipal, ttlMs?: number): string;
}

/** Missing identity configuration always denies access; there are no built-in users. */
export class UnauthenticatedIdentityProvider implements EmbedIdentityProvider {
  authenticate(): Promise<VerifiedPrincipal> {
    return Promise.reject(
      new ServiceError("UNAUTHENTICATED", "Identity provider is not configured.", 401),
    );
  }
  issueTemporaryCredential(): string {
    throw new ServiceError("FORBIDDEN", "Business identity is not configured.", 403);
  }
}
