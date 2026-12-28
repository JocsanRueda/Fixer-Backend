export const JOB_MEDIA_TYPES = {
  IMAGE: "IMAGE",
  AUDIO: "AUDIO",
} as const;

export const JOB_MEDIA = {
  [JOB_MEDIA_TYPES.IMAGE]: {
    maxBytes: 10 * 1024 * 1024,
    types: { "image/jpeg": "jpg", "image/png": "png", "image/webp": "webp" },
  },
  [JOB_MEDIA_TYPES.AUDIO]: {
    maxBytes: 5 * 1024 * 1024,
    types: {
      "audio/mp4": "mp4",
      "audio/mpeg": "mp3",
      "audio/aac": "aac",
      "audio/ogg": "ogg",
      "audio/webm": "webm",
      "audio/m4a": "m4a",
      "audio/x-m4a": "m4a",
    },
  },
} as const;

export type JobMediaType = keyof typeof JOB_MEDIA;
export type JobUpload = { mediaType: JobMediaType; mimeType: string; sizeBytes: number };
