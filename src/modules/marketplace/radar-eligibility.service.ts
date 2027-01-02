import { Injectable } from "@nestjs/common";
import type { AuthenticatedUser } from "../iam/auth/types/auth-user.js";
import { KycDocumentsService } from "../kyc/kyc-documents.service.js";
import { RADAR_ELIGIBILITY_CACHE_MS } from "./marketplace.constant.js";
import { RadarPresenceRepository } from "./radar-presence.repository.js";

type Eligibility = { eligible: boolean; expiresAt: number };

@Injectable()
export class RadarEligibilityService {
  private readonly cache = new Map<string, Eligibility>();

  constructor(
    private readonly repository: RadarPresenceRepository,
    private readonly kyc: KycDocumentsService,
  ) {}

  async isEligible(user: AuthenticatedUser): Promise<boolean> {
    if (!user.roles.includes("WORKER")) return false;
    const cached = this.cache.get(user.id);
    if (cached && cached.expiresAt > Date.now()) return cached.eligible;

    const [profile, verified] = await Promise.all([
      this.repository.findEligibility(user.id),
      this.kyc.isVerified(user.id),
    ]);
    const eligible = profile?.available === true && profile.onboardingCompleted && verified;
    this.cache.set(user.id, { eligible, expiresAt: Date.now() + RADAR_ELIGIBILITY_CACHE_MS });
    return eligible;
  }

  invalidate(workerId: string): void {
    this.cache.delete(workerId);
  }
}
