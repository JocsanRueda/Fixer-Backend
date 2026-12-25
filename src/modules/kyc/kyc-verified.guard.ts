import { CanActivate, ExecutionContext, ForbiddenException, Injectable } from "@nestjs/common";
import type { AuthenticatedRequest } from "../iam/auth/current-user.decorator.js";
import { KycDocumentsRepository } from "./kyc-documents.repository.js";

@Injectable()
export class KycVerifiedGuard implements CanActivate {
  constructor(private readonly repository: KycDocumentsRepository) {}

  async canActivate(context: ExecutionContext): Promise<boolean> {
    const user = context.switchToHttp().getRequest<AuthenticatedRequest>().user;
    if (!user || !(await this.repository.isVerified(user.id))) throw new ForbiddenException();
    return true;
  }
}
