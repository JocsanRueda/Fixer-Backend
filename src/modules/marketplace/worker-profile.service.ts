import { Injectable } from "@nestjs/common";
import { ApiException } from "../../core/http/api-exception.js";
import { GeoService } from "../geo/geo.service.js";
import { KycDocumentsService } from "../kyc/kyc-documents.service.js";
import { UpdateWorkerProfileDto } from "./dto/worker-profile.dto.js";
import { MARKETPLACE_ERRORS } from "./marketplace.constant.js";
import { WorkerProfileRepository } from "./worker-profile.repository.js";
import { RadarPresenceService } from "./radar-presence.service.js";
import { RadarEligibilityService } from "./radar-eligibility.service.js";
import { Optional } from "@nestjs/common";

type WorkerProfile = NonNullable<Awaited<ReturnType<WorkerProfileRepository["findProfile"]>>>;

@Injectable()
export class WorkerProfileService {
  constructor(
    private readonly repository: WorkerProfileRepository,
    private readonly geo: GeoService,
    private readonly kyc: KycDocumentsService,
    @Optional() private readonly radarPresence?: RadarPresenceService,
    @Optional() private readonly radarEligibility?: RadarEligibilityService,
  ) {}

  async listCategories() {
    const categories = await this.repository.listCategories();
    return categories.map((category) => ({
      ...category,
      id: category.id.toString(),
      parentId: category.parentId?.toString() ?? null,
    }));
  }

  async getProfile(userId: string) {
    return this.serialize(this.requireProfile(await this.repository.findProfile(userId)));
  }

  async updateProfile(userId: string, dto: UpdateWorkerProfileDto) {
    for (const id of [dto.baseCityId, ...dto.skills.map((skill) => skill.categoryId)]) {
      if (BigInt(id) > 9_223_372_036_854_775_807n) {
        throw new ApiException(...MARKETPLACE_ERRORS.INVALID_ID_RANGE);
      }
    }
    await this.geo.assertCityExists(dto.baseCityId);
    const profile = await this.repository.transaction(async (tx) => {
      const profile = await this.repository.saveProfile(userId, dto, tx);
      return this.serialize(this.requireProfile(profile));
    });
    await this.radarPresence?.removeWorker(userId);
    this.radarEligibility?.invalidate(userId);
    return profile;
  }

  async setAvailability(userId: string, available: boolean) {
    const result = await this.repository.transaction(async (tx) => {
      const profile = this.requireProfile(await this.repository.lockProfile(userId, tx));
      if (available) {
        if (!(await this.kyc.isVerified(userId, tx))) {
          throw new ApiException(...MARKETPLACE_ERRORS.IDENTITY_NOT_VERIFIED);
        }
        const radius = profile.maxRadiusKm.toNumber();
        if (
          !profile.onboardingCompleted ||
          !profile.baseCityId ||
          !profile.hasBaseLocation ||
          radius < 1 ||
          radius > 50 ||
          profile.workerSkills.length === 0 ||
          profile.workerSkills.some(
            (skill) => !skill.categories.active || skill.level < 1 || skill.level > 5,
          )
        ) {
          throw new ApiException(...MARKETPLACE_ERRORS.ONBOARDING_INCOMPLETE);
        }
      }
      const result = this.serialize(
        this.requireProfile(await this.repository.setAvailability(userId, available, tx)),
      );
      return result;
    });
    if (!available) {
      await this.radarPresence?.removeWorker(userId);
    }
    this.radarEligibility?.invalidate(userId);
    return result;
  }

  private requireProfile(profile: WorkerProfile | null): WorkerProfile {
    if (!profile) {
      throw new ApiException(...MARKETPLACE_ERRORS.PROFILE_NOT_FOUND);
    }
    return profile;
  }

  private serialize(profile: WorkerProfile) {
    return {
      bio: profile.bio,
      yearsExperience: profile.yearsExperience,
      available: profile.available,
      onboardingCompleted: profile.onboardingCompleted,
      maxRadiusKm: profile.maxRadiusKm.toNumber(),
      baseCityId: profile.baseCityId?.toString() ?? null,
      hasBaseLocation: profile.hasBaseLocation,
      skills: profile.workerSkills.map((skill) => ({
        categoryId: skill.categoryId.toString(),
        level: skill.level,
        yearsExperience: skill.yearsExperience,
      })),
    };
  }
}
