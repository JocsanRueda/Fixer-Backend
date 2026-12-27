import { CanActivate, ExecutionContext, ForbiddenException, Injectable } from "@nestjs/common";
import type { AuthenticatedRequest } from "../iam/auth/current-user.decorator.js";
import { KycDocumentsService } from "./kyc-documents.service.js";

@Injectable()
export class KycVerifiedGuard implements CanActivate {
  constructor(private readonly kycDocuments: KycDocumentsService) {}

  async canActivate(context: ExecutionContext): Promise<boolean> {
    const user = context.switchToHttp().getRequest<AuthenticatedRequest>().user;
    if (!user || !(await this.kycDocuments.isVerified(user.id))) throw new ForbiddenException();
    return true;
  }
}
