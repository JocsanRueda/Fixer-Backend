import { Injectable, InternalServerErrorException } from "@nestjs/common";
import { PrismaService } from "../../core/prisma/prisma.service.js";
import { ApiException } from "../../core/http/api-exception.js";
import { Prisma } from "../../generated/prisma/client.js";
import type { KycFileKind, StorageProviderCode } from "../../storage/kyc-storage.constants.js";
import type { ReviewStatus } from "./dto/review-document.dto.js";
import {
  KYC_COUNTRIES,
  KYC_DOCUMENT_TYPES,
  KYC_ERRORS,
  KYC_VERIFICATION_STATUSES,
} from "./kyc.const.js";

export type VerifiedKycFile = {
  storageKey: string;
  mimeType: string;
  sizeBytes: number;
  fileKind: KycFileKind;
  providerCode: StorageProviderCode;
};

type NewDocument = {
  userId: string;
  numberHash: string;
  numberLast4: string;
  files: VerifiedKycFile[];
};

function isBlockedTriggerError(error: unknown): boolean {
  if (typeof error !== "object" || error === null) return false;
  if ("code" in error && error.code === "P0001") return true;
  if (!("meta" in error) || typeof error.meta !== "object" || error.meta === null) return false;
  const meta = error.meta;
  if ("code" in meta && meta.code === "P0001") return true;
  if (
    !("driverAdapterError" in meta) ||
    typeof meta.driverAdapterError !== "object" ||
    meta.driverAdapterError === null ||
    !("cause" in meta.driverAdapterError)
  ) {
    return false;
  }
  const cause = meta.driverAdapterError.cause;
  return (
    typeof cause === "object" &&
    cause !== null &&
    "originalCode" in cause &&
    cause.originalCode === "P0001"
  );
}

@Injectable()
export class KycDocumentsRepository {
  constructor(private readonly prisma: PrismaService) {}

  async isVerified(userId: string): Promise<boolean> {
    const document = await this.prisma.documents.findFirst({
      where: {
        userId,
        isUniqueValid: true,
        documentTypes: { code: KYC_DOCUMENT_TYPES.DNI },
        verificationStatuses: { code: "APPROVED" },
      },
      select: { numberHash: true },
    });
    if (!document) return false;
    const blocked = await this.prisma.blockedDocuments.findUnique({
      where: { numberHash: document.numberHash },
      select: { id: true },
    });
    return blocked === null;
  }

  async review(
    id: string,
    adminUserId: string,
    status: ReviewStatus,
    reason: string | undefined,
    revokeSessions: (userId: string) => Promise<void>,
  ) {
    const documentId = BigInt(id);
    try {
      return await this.prisma.$transaction(
        async (tx) => {
          const document = await tx.documents.findUnique({
            where: { id: documentId },
            select: {
              userId: true,
              countryId: true,
              documentTypeId: true,
              numberHash: true,
              verificationStatusId: true,
              verificationStatuses: { select: { code: true } },
            },
          });
          if (!document) throw new ApiException(...KYC_ERRORS.REVIEW_NOT_FOUND);
          const previous = document.verificationStatuses.code;
          if (previous !== "PENDING" && !(previous === "APPROVED" && status === "BANNED")) {
            throw new ApiException(...KYC_ERRORS.INVALID_TRANSITION);
          }
          const blocked = await tx.blockedDocuments.findUnique({
            where: { numberHash: document.numberHash },
            select: { id: true },
          });
          if (blocked && status === "APPROVED") {
            throw new ApiException(...KYC_ERRORS.DOCUMENT_BLOCKED);
          }
          const next = await tx.verificationStatuses.findUniqueOrThrow({
            where: { code: status },
            select: { id: true },
          });
          const updated = await tx.documents.updateMany({
            where: { id: documentId, verificationStatusId: document.verificationStatusId },
            data: {
              verificationStatusId: next.id,
              isUniqueValid: status === "APPROVED",
              rejectionReason: status === "APPROVED" ? null : reason,
              verifiedAt: status === "APPROVED" ? new Date() : null,
              updatedAt: new Date(),
            },
          });
          if (updated.count !== 1) throw new ApiException(...KYC_ERRORS.INVALID_TRANSITION);

          if (status === "BANNED") {
            if (!reason?.trim()) throw new Error("Ban reason is required");
            if (!blocked) {
              await tx.blockedDocuments.create({
                data: {
                  countryId: document.countryId,
                  documentTypeId: document.documentTypeId,
                  numberHash: document.numberHash,
                  blockedBy: adminUserId,
                  reason,
                },
              });
            }
          }
          await tx.auditLogs.create({
            data: {
              actorUserId: adminUserId,
              actionType: "KYC_DOCUMENT_REVIEW",
              entityName: "kyc.documents",
              entityPk: id,
              beforeState: { status: previous },
              afterState: { status },
            },
          });
          if (status === "BANNED") await revokeSessions(document.userId);
          return { id, status };
        },
        { isolationLevel: Prisma.TransactionIsolationLevel.Serializable },
      );
    } catch (error) {
      if (
        typeof error === "object" &&
        error !== null &&
        "code" in error &&
        error.code === "P2002"
      ) {
        throw new ApiException(...KYC_ERRORS.REVIEW_CONFLICT);
      }
      if (
        typeof error === "object" &&
        error !== null &&
        "code" in error &&
        error.code === "P2034"
      ) {
        throw new ApiException(...KYC_ERRORS.REVIEW_CONCURRENT);
      }
      throw error;
    }
  }

  async create(input: NewDocument) {
    const maxAttempts = 3;
    for (let attempt = 0; attempt < maxAttempts; attempt++) {
      try {
        return await this.prisma.$transaction(
          async (tx) => {
            const [country, type, status, active, providers] = await Promise.all([
              tx.countries.findUniqueOrThrow({
                where: { iso2: KYC_COUNTRIES.HONDURAS },
                select: { id: true },
              }),

              tx.documentTypes.findUniqueOrThrow({
                where: { code: KYC_DOCUMENT_TYPES.DNI },
                select: { id: true },
              }),

              tx.verificationStatuses.findUniqueOrThrow({
                where: { code: "PENDING" },
                select: { id: true },
              }),
              tx.documents.findFirst({
                where: {
                  verificationStatuses: { code: { in: Object.values(KYC_VERIFICATION_STATUSES) } },
                  OR: [
                    { userId: input.userId },
                    {
                      countries: { iso2: KYC_COUNTRIES.HONDURAS },
                      documentTypes: { code: KYC_DOCUMENT_TYPES.DNI },
                      numberHash: input.numberHash,
                    },
                  ],
                },
                select: { id: true },
              }),
              tx.storageProviders.findMany({
                where: { code: { in: [...new Set(input.files.map((file) => file.providerCode))] } },
                select: { id: true, code: true },
              }),
            ]);
            if (active) {
              const blocked = await tx.blockedDocuments.findUnique({
                where: { numberHash: input.numberHash },
                select: { id: true },
              });
              if (blocked) throw new ApiException(...KYC_ERRORS.DOCUMENT_BLOCKED);
              throw new ApiException(...KYC_ERRORS.DOCUMENT_ACTIVE);
            }

            const providerIds = new Map(providers.map((provider) => [provider.code, provider.id]));
            if (input.files.some((file) => !providerIds.has(file.providerCode))) {
              throw new InternalServerErrorException("Storage provider is not configured");
            }

            let document: { id: bigint; createdAt: Date };
            try {
              document = await tx.documents.create({
                data: {
                  userId: input.userId,
                  countryId: country.id,
                  documentTypeId: type.id,
                  numberRaw: null,
                  numberHash: input.numberHash,
                  numberLast4: input.numberLast4,
                  verificationStatusId: status.id,
                  isUniqueValid: false,
                },
                select: { id: true, createdAt: true },
              });
            } catch (error) {
              if (isBlockedTriggerError(error)) {
                throw new ApiException(...KYC_ERRORS.DOCUMENT_BLOCKED);
              }
              throw error;
            }

            await tx.documentFiles.createMany({
              data: input.files.map((file) => {
                const providerId = providerIds.get(file.providerCode);
                if (providerId === undefined) {
                  throw new InternalServerErrorException("Storage provider is not configured");
                }
                return {
                  documentId: document.id,
                  fileKind: file.fileKind,
                  storageProviderId: providerId,
                  storageKey: file.storageKey,
                  mimeType: file.mimeType,
                  sizeBytes: BigInt(file.sizeBytes),
                };
              }),
            });
            return {
              id: document.id.toString(),
              status: "PENDING" as const,
              createdAt: document.createdAt,
            };
          },
          { isolationLevel: Prisma.TransactionIsolationLevel.Serializable },
        );
      } catch (error) {
        if (error instanceof ApiException) throw error;
        if (
          attempt + 1 < maxAttempts &&
          typeof error === "object" &&
          error !== null &&
          "code" in error &&
          error.code === "P2034"
        ) {
          continue;
        }
        throw new InternalServerErrorException("Document submission failed");
      }
    }
    throw new InternalServerErrorException("Document submission failed");
  }
}
