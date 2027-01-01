export interface MatchingCandidate {
  workerId: string;
  distanceKm: number;
  feeAmount: string;
}

export interface NearbyWorker {
  workerId: string;
  distanceKm: number;
  completedJobs: number | null;
  activeAssignmentsCount: number;
}
