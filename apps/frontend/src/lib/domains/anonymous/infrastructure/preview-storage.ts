import type { AnonymousPreview } from '../domain/anonymous-preview';

const PREVIEW_STORAGE_KEY = 'logdash_anonymous_preview_v0';

type StoredAnonymousPreview = {
  preview: AnonymousPreview & { token?: string };
  createdAt: number;
};

export function readStoredPreview(): AnonymousPreview | null {
  if (typeof sessionStorage === 'undefined') {
    return null;
  }

  const stored = parseStoredPreview(
    sessionStorage.getItem(PREVIEW_STORAGE_KEY),
  );

  if (!stored?.preview?.monitorId) {
    clearStoredPreview();

    return null;
  }

  const { token, ...preview } = stored.preview;

  if (token) {
    persistPreview(preview);
  }

  return preview;
}

export function persistPreview(preview: AnonymousPreview): void {
  if (typeof sessionStorage === 'undefined') {
    return;
  }

  const stored: StoredAnonymousPreview = { preview, createdAt: Date.now() };

  sessionStorage.setItem(PREVIEW_STORAGE_KEY, JSON.stringify(stored));
}

export function clearStoredPreview(): void {
  if (typeof sessionStorage === 'undefined') {
    return;
  }

  sessionStorage.removeItem(PREVIEW_STORAGE_KEY);
}

function parseStoredPreview(raw: string | null): StoredAnonymousPreview | null {
  try {
    return JSON.parse(raw ?? 'null') as StoredAnonymousPreview | null;
  } catch {
    return null;
  }
}
