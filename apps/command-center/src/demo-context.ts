import type { TrustedExecutionContext } from "@trialrelay/application";

import { resolveDemoFixture } from "./demo-identity.ts";
import { DEMO_MODE } from "./http-boundary.ts";

/**
 * Local synthetic context provider. It is not a production identity provider
 * and it must not be constructed for any other mode.
 */
export class DemoContextProvider {
  constructor(mode: string) {
    if (mode !== DEMO_MODE) {
      throw new Error("demo_provider_forbidden");
    }
  }

  resolve(
    fixture: string,
    sites: { north: string | null; south: string | null },
  ): TrustedExecutionContext | null {
    return resolveDemoFixture(fixture, sites);
  }
}
