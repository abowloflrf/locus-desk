export const MAX_CAPTURE_TAGS = 64;
const MAX_TAG_CHARACTERS = 64;
const VALID_TAG_PATTERN = /^[\p{L}\p{N}_/-]+$/u;
const BARE_HOST_PATTERN =
  /^(?:[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?\.)+[a-z]{2,}(?::\d{1,5})?(?:[/?#][^\s]*)?$/i;

export interface CaptureUrlPreview {
  url: string;
  host: string;
  faviconUrl: string;
  fallback: string;
  inferredHttps: boolean;
}

export function isStrictHttpUrl(value: string): boolean {
  try {
    const parsed = new URL(value);
    return parsed.protocol === 'http:' || parsed.protocol === 'https:';
  } catch {
    return false;
  }
}

export function normalizeCaptureUrl(raw: string): string | null {
  const trimmed = raw.trim();
  if (!trimmed || /\s/.test(trimmed)) return null;

  if (isStrictHttpUrl(trimmed)) return trimmed;
  if (!BARE_HOST_PATTERN.test(trimmed)) return null;

  const candidate = `https://${trimmed}`;
  return isStrictHttpUrl(candidate) ? candidate : null;
}

export function getCaptureUrlPreview(raw: string): CaptureUrlPreview | null {
  const trimmed = raw.trim();
  const normalized = normalizeCaptureUrl(trimmed);
  if (!normalized) return null;

  try {
    const parsed = new URL(normalized);
    const host = parsed.hostname.replace(/^www\./, '');
    if (!host) return null;
    return {
      url: normalized,
      host,
      faviconUrl: `https://www.google.com/s2/favicons?domain_url=${encodeURIComponent(parsed.origin)}&sz=64`,
      fallback: host.charAt(0).toLocaleUpperCase(),
      inferredHttps: !isStrictHttpUrl(trimmed),
    };
  } catch {
    return null;
  }
}

export function normalizeCaptureTag(raw: string): string | null {
  const cleaned = raw.trim().replace(/^#+/, '').trim().toLocaleLowerCase();
  if (!cleaned) return '';
  if (!VALID_TAG_PATTERN.test(cleaned) || Array.from(cleaned).length > MAX_TAG_CHARACTERS) {
    return null;
  }
  return cleaned;
}
