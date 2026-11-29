import { z } from "zod";

/**
 * Shared by Policy.documentUrl and Organization.policyLibraryUrl. The server
 * only ever stores this string -- nothing in the codebase fetches it, so
 * there is no SSRF surface to defend regardless of what the URL resolves to.
 * The allow-list exists so the frontend can safely render it as a clickable
 * link without the API becoming an open redirect / arbitrary-link store.
 */

const ALLOWED_HOSTS = new Set(["docs.google.com", "drive.google.com"]);
const MAX_LENGTH = 2048;
export const GOOGLE_DOCS_URL_ERROR =
  "Only Google Docs or Drive links (https://docs.google.com/... or https://drive.google.com/...) are allowed";

/**
 * `new URL()` happily parses `https://docs.google.com.evil.com/...`
 * (hostname is the whole suffix, not a subdomain of the real site) and
 * `https://docs.google.com@evil.com/...` (hostname is "evil.com"; what
 * reads like the allowed host is discarded userinfo) without erroring.
 * Checking the hostname exactly, and that no userinfo or port is present,
 * is what actually closes those off -- "looks right in the string" is not
 * the same check as "resolves to the right host".
 */
function isAllowedGoogleDocsUrl(value: string): boolean {
  let url: URL;
  try {
    url = new URL(value);
  } catch {
    return false;
  }
  return (
    url.protocol === "https:" &&
    ALLOWED_HOSTS.has(url.hostname) &&
    url.username === "" &&
    url.password === "" &&
    url.port === ""
  );
}

export const googleDocsUrlSchema = z
  .string()
  .trim()
  .max(MAX_LENGTH, GOOGLE_DOCS_URL_ERROR)
  .nullable()
  .optional()
  // Only an explicit "" or null means "clear it"; an absent key must stay
  // absent so a partial update doesn't wipe a field nobody asked to change.
  .transform((value) => (value === "" ? null : value))
  .refine((value) => value === null || value === undefined || isAllowedGoogleDocsUrl(value), {
    message: GOOGLE_DOCS_URL_ERROR,
  });
