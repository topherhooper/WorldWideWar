/**
 * The sites under topherhooper.com, in the order the top bar's menu lists them, each with a
 * few words on what it is. Two live in this repo (play, quorum); the front page and the garden
 * are their own repos and carry the same list by hand, so a change here needs making there too.
 * Family and Recipes are pages of the front page's site, not sites of their own.
 *
 * Recipes is for one household, so it is listed only where `hint` says it may be: the front
 * page sets the cookie `th_recipes=1` across the domain for someone it has found can open the
 * shelf. The cookie only decides whether the link shows; the shelf itself checks who is asking.
 *
 * Each address can be overridden at build time, which is how a test build points at test
 * hosts instead of the live ones.
 */
export type SiteId = 'home' | 'play' | 'quorum' | 'garden' | 'family' | 'recipes';

const env = import.meta.env as Record<string, string | undefined>;

export const SITES: readonly {
  id: SiteId;
  name: string;
  what: string;
  url: string;
  hint?: string;
}[] = [
  { id: 'home', name: 'Home', what: '', url: env.VITE_HOME_URL ?? 'https://topherhooper.com' },
  {
    id: 'play',
    name: 'Play',
    what: 'games with friends',
    url: env.VITE_PLAY_URL ?? 'https://play.topherhooper.com',
  },
  {
    id: 'quorum',
    name: 'Quorum',
    what: 'find a time',
    url: env.VITE_QUORUM_URL ?? 'https://quorum.topherhooper.com',
  },
  {
    id: 'garden',
    name: 'Garden',
    what: 'plan the year',
    url: env.VITE_GARDEN_URL ?? 'https://garden.topherhooper.com',
  },
  {
    id: 'family',
    name: 'Family',
    what: 'where we come from',
    url: env.VITE_FAMILY_URL ?? 'https://topherhooper.com/family',
  },
  {
    id: 'recipes',
    name: 'Recipes',
    what: 'what we cook',
    url: env.VITE_RECIPES_URL ?? 'https://topherhooper.com/recipes',
    hint: 'th_recipes',
  },
];

/** Whether the cookie `name` says 1: how one site leaves word for the others. */
export function hinted(name: string): boolean {
  return document.cookie.split(';').some((c) => c.trim() === `${name}=1`);
}

export function siteUrl(id: SiteId): string {
  const site = SITES.find((s) => s.id === id);
  if (site === undefined) throw new Error(`unknown site ${id}`);
  return site.url;
}
