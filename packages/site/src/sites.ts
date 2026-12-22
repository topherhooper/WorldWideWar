/**
 * The sites under topherhooper.com, in the order the top bar lists them. Two live in this
 * repo (play, quorum); the front page and the garden are their own repos and carry the same
 * list by hand, so a change here needs making there too. Family is a page of the front page's
 * site, not a site of its own.
 *
 * Each address can be overridden at build time, which is how a test build points at test
 * hosts instead of the live ones.
 */
export type SiteId = 'home' | 'play' | 'quorum' | 'garden' | 'family';

const env = import.meta.env as Record<string, string | undefined>;

export const SITES: readonly { id: SiteId; name: string; url: string }[] = [
  { id: 'home', name: 'Home', url: env.VITE_HOME_URL ?? 'https://topherhooper.com' },
  { id: 'play', name: 'Play', url: env.VITE_PLAY_URL ?? 'https://play.topherhooper.com' },
  { id: 'quorum', name: 'Quorum', url: env.VITE_QUORUM_URL ?? 'https://quorum.topherhooper.com' },
  { id: 'garden', name: 'Garden', url: env.VITE_GARDEN_URL ?? 'https://garden.topherhooper.com' },
  { id: 'family', name: 'Family', url: env.VITE_FAMILY_URL ?? 'https://topherhooper.com/family' },
];

export function siteUrl(id: SiteId): string {
  const site = SITES.find((s) => s.id === id);
  if (site === undefined) throw new Error(`unknown site ${id}`);
  return site.url;
}
