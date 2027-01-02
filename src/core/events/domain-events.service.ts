import { Injectable } from "@nestjs/common";

export const KYC_STATUS_CHANGED_EVENT = "kyc.status.changed";

export type KycStatusChangedPayload = {
  workerId: string;
  status: "REJECTED" | "BANNED";
};

@Injectable()
export class DomainEventsService {
  private readonly listeners = new Map<string, Set<(payload: unknown) => void>>();

  emit<T>(event: string, payload: T): void {
    for (const listener of this.listeners.get(event) ?? []) listener(payload);
  }

  on<T>(event: string, listener: (payload: T) => void): () => void {
    const eventListeners = this.listeners.get(event) ?? new Set<(payload: unknown) => void>();
    const typedListener = listener as (payload: unknown) => void;
    eventListeners.add(typedListener);
    this.listeners.set(event, eventListeners);
    return () => eventListeners.delete(typedListener);
  }
}
