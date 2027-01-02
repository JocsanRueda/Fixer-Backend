import { Injectable, InternalServerErrorException, Logger } from "@nestjs/common";
import { PrismaService } from "../../core/prisma/prisma.service.js";
import { hasPostgresErrorCode } from "../../core/prisma/postgres-error.js";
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

@Injectable()
export class KycDocumentsRepository {
  private readonly logger = new Logger(KycDocumentsRepository.name);

  constructor(private readonly prisma: PrismaService) {}

  async findPending(limit: number, cursor?: string) {
    return this.prisma.documents.findMany({
      where: {
        verificationStatuses: { code: "PENDING" },
        ...(cursor === undefined ? {} : { id: { gt: BigInt(cursor) } }),
      },
      orderBy: { id: "asc" },
      take: limit + 1,
      select: {
        id: true,
        createdAt: true,
        documentFiles: {
          orderBy: { id: "asc" },
          select: { id: true, fileKind: true },
        },
      },
    });
  }

  async isVerified(userId: string, tx: Prisma.TransactionClient = this.prisma): Promise<boolean> {
    const document = await tx.documents.findFirst({
      where: {
        userId,
        isUniqueValid: true,
        documentTypes: { code: KYC_DOCUMENT_TYPES.DNI },
        verificationStatuses: { code: "APPROVED" },
      },
      select: { numberHash: true },
    });
    if (!document) return false;
    const blocked = await tx.blockedDocuments.findUnique({
      where: { numberHash: document.numberHash },
      select: { id: true },
    });
    return blocked === null;
  }

  async findApprovedUserIds(userIds: string[]): Promise<string[]> {
    if (userIds.length === 0) return [];

    const documents = await this.prisma.documents.findMany({
      where: {
        userId: { in: userIds },
        isUniqueValid: true,
        documentTypes: { code: KYC_DOCUMENT_TYPES.DNI },
        verificationStatuses: { code: KYC_VERIFICATION_STATUSES.APPROVED },
      },
      select: { userId: true, numberHash: true },
    });
    if (documents.length === 0) return [];

    const blockedDocuments = await this.prisma.blockedDocuments.findMany({
      where: { numberHash: { in: [...new Set(documents.map((doc) => doc.numberHash))] } },
      select: { numberHash: true },
    });
    const blockedHashes = new Set(blockedDocuments.map((doc) => doc.numberHash));
    return documents.filter((doc) => !blockedHashes.has(doc.numberHash)).map((doc) => doc.userId);
  }

  async review(
    id: string,
    adminUserId: string,
    status: ReviewStatus,
    reason: string | undefined,
    revokeSessions: (userId: string) => Promise<void>,
    onApproved: (userId: string, tx: Prisma.TransactionClient) => Promise<void>,
    onUnavailable?: (userId: string, tx: Prisma.TransactionClient) => Promise<void>,
  ) {
    if (status === "BANNED" && !reason?.trim()) {
      throw new ApiException(...KYC_ERRORS.BAN_REASON_REQUIRED);
    }
    const documentId = BigInt(id);
    let result: { id: string; status: ReviewStatus; userId: string };
    try {
      result = await this.prisma.$transaction(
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
          const repeatedTerminal =
            previous === status && (status === "REJECTED" || status === "BANNED");
          if (
            previous !== "PENDING" &&
            !(previous === "APPROVED" && (status === "BANNED" || status === "APPROVED")) &&
            !repeatedTerminal
          ) {
            throw new ApiException(...KYC_ERRORS.INVALID_TRANSITION);
          }
          if (repeatedTerminal) {
            await onUnavailable?.(document.userId, tx);
            return { id, status, userId: document.userId };
          }
          const blocked = await tx.blockedDocuments.findUnique({
            where: { numberHash: document.numberHash },
            select: { id: true },
          });
          if (blocked && status === "APPROVED") {
            throw new ApiException(...KYC_ERRORS.DOCUMENT_BLOCKED);
          }
          if (previous === "APPROVED" && status === "APPROVED") {
            await onApproved(document.userId, tx);
            return { id, status, userId: document.userId };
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
            if (!reason) throw new ApiException(...KYC_ERRORS.BAN_REASON_REQUIRED);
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
          if (status === "APPROVED") await onApproved(document.userId, tx);
          if (status === "REJECTED" || status === "BANNED") {
            await onUnavailable?.(document.userId, tx);
          }
          return { id, status, userId: document.userId };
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
    if (status === "BANNED") await revokeSessions(result.userId);
    return { id: result.id, status: result.status, userId: result.userId };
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
                  numberHash: input.numberHash,
                  numberLast4: input.numberLast4,
                  verificationStatusId: status.id,
                  isUniqueValid: false,
                },
                select: { id: true, createdAt: true },
              });
            } catch (error) {
              if (hasPostgresErrorCode(error, "P0001")) {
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
        this.logger.error("Document submission failed due to an unexpected database error");
        throw new InternalServerErrorException("Document submission failed");
      }
    }
    throw new InternalServerErrorException("Document submission failed");
  }
}
