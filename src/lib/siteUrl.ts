/** The conference's main public address. Anything we hand out to attendees should point here. */
export const MAIN_SITE_URL = 'https://egc.gofamintpsakure.org';

/**
 * Base URL for links given to people (e.g. the check-in QR code): always the main
 * domain on a deployed build, so it doesn't depend on Vercel's env settings or on
 * which address the admin happened to open; the local app URL in development.
 */
export function publicBaseUrl(): string {
  return process.env.NODE_ENV === 'production'
    ? MAIN_SITE_URL
    : (process.env.NEXT_PUBLIC_APP_URL ?? 'http://localhost:3000');
}
