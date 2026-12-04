// Structured data (JSON-LD, https://schema.org) for search engines, the sitemap's lastmod, and which pages are indexed.
// Google reads JSON-LD anywhere in the page: https://developers.google.com/search/docs/appearance/structured-data/intro-structured-data
import type { FileChangeKind } from "../../scripts/extract/types.ts";
import { SITE_NAME } from "./site-name.ts";

/**
 * A JSON-LD <script> body. JSON.stringify leaves "<" as it is, so "</script>" in a law title
 * would end the script: every "<" becomes the escape \u003c, which JSON parsers read back as "<".
 */
export function jsonLdText(data: unknown): string {
  return JSON.stringify(data).replace(/</g, "\\u003c");
}

/**
 * schema.org WebSite for the home page, which is where Google reads the site's name for search results
 * (https://developers.google.com/search/docs/appearance/site-names). The name must match the title and og:site_name.
 */
export function website(site: URL | string): object {
  return { "@context": "https://schema.org", "@type": "WebSite", name: SITE_NAME, url: new URL("/", site).href, inLanguage: "ja" };
}

/**
 * schema.org BreadcrumbList for a page's breadcrumbs and the page itself (the last item has no
 * URL, as Google allows: https://developers.google.com/search/docs/appearance/structured-data/breadcrumb).
 */
export function breadcrumbList(site: URL | string, crumbs: { href: string; label: string }[], current: string): object {
  return {
    "@context": "https://schema.org",
    "@type": "BreadcrumbList",
    itemListElement: [
      ...crumbs.map((c, i) => ({ "@type": "ListItem", position: i + 1, name: c.label, item: new URL(c.href, site).href })),
      { "@type": "ListItem", position: crumbs.length + 1, name: current },
    ],
  };
}

export interface LegislationFacts {
  url: string;
  title: string;
  num: string;
  abbrev: string | null;
  typeLabel: string;
  status: "in_force" | "repealed" | "upcoming_only";
  /** Enforcement date of the latest revision in force (YYYY-MM-DD). */
  lastAmended: string | null;
  /** The law on e-Gov 法令検索. */
  source: string | null;
}

/** schema.org Legislation (https://schema.org/Legislation) for a law page. */
export function legislation(f: LegislationFacts): object {
  return {
    "@context": "https://schema.org",
    "@type": "Legislation",
    "@id": `${f.url}#legislation`,
    url: f.url,
    name: f.title,
    ...(f.abbrev ? { alternateName: f.abbrev } : {}),
    legislationIdentifier: f.num,
    legislationType: f.typeLabel,
    legislationJurisdiction: "JP",
    inLanguage: "ja",
    legislationLegalForce: f.status === "in_force" ? "https://schema.org/InForce" : "https://schema.org/NotInForce",
    ...(f.lastAmended ? { dateModified: f.lastAmended } : {}),
    ...(f.source ? { sameAs: f.source } : {}),
  };
}

/** Search Console reports a sitemap lastmod before 1970 as "Invalid date". */
const EARLIEST_LASTMOD = "1970-01-01";

/**
 * The sitemap's lastmod for a law page: the day its latest revision came into force, which is when
 * the text on the page last changed. Never later than the data (an amendment dated in the future
 * is not in force yet), and nothing when the law has no such date or it is before 1970 (laws last
 * amended in the Meiji to early Showa eras).
 */
export function lawLastmod(lastAmended: string | null, dataDate: string): string | undefined {
  if (!lastAmended || !/^\d{4}-\d{2}-\d{2}$/.test(lastAmended) || lastAmended < EARLIEST_LASTMOD) return undefined;
  return lastAmended > dataDate ? dataDate : lastAmended;
}

/**
 * The sitemap's lastmod for an amendment page: the day the amendment came into force, or, while it is not in force
 * yet (or its date is undetermined), the day it was promulgated, when the page first had something to show. Never
 * later than the data, and nothing before 1970 (see lawLastmod).
 */
export function amendmentLastmod(enforced: string | null, promulgated: string | null, dataDate: string): string | undefined {
  const valid = (d: string | null): d is string => !!d && /^\d{4}-\d{2}-\d{2}$/.test(d) && d >= EARLIEST_LASTMOD && d <= dataDate;
  if (valid(enforced)) return enforced;
  if (valid(promulgated)) return promulgated;
  return undefined;
}

/**
 * Whether an amendment's page is worth indexing. Two kinds of page get noindex and stay out of the sitemap (Google's
 * crawl budget guide: keep the URLs Google crawls to the pages worth indexing); their URLs keep working, and the site
 * keeps linking to them:
 *
 * - a page whose laws were all only enacted (制定) or first recorded by houritsu (収録開始): it shows no diff, only a
 *   link to each law's page;
 * - a page of an amendment made by a ministerial ordinance (府省令, law IDs `<era year>M…`): about 11,500 of the
 *   site's pages, mostly small technical changes. After the November 2026 core update the site lost almost all of its
 *   search impressions; core updates judge a site as a whole, so the index is kept to the Acts, Cabinet Orders and
 *   rules. The changes stay on the amended laws' pages and versions pages.
 */
export function amendmentIndexable(a: { readonly key: string; readonly laws: readonly { kind: FileChangeKind }[] }): boolean {
  if (MINISTERIAL_ORDINANCE.test(a.key)) return false;
  return a.laws.some((l) => l.kind === "amended" || l.kind === "repealed");
}

/** An amendment key or law ID of a ministerial ordinance (府省令): three digits of era and year, then M. */
const MINISTERIAL_ORDINANCE = /^\d{3}M/;

export interface AmendingLawFacts {
  url: string;
  title: string;
  /** Its law number; null when e-Gov does not name the amending law (src/lib/law-num.ts). */
  num: string | null;
  promulgated: string | null;
  enforced: string | null;
  /** The laws it changed, with their pages on this site. */
  changes: { title: string; num: string; url: string }[];
}

/**
 * schema.org Legislation for an amendment page: the amending law, the day it was promulgated, and the laws it
 * changed (legislationChanges).
 */
export function amendingLegislation(f: AmendingLawFacts): object {
  return {
    "@context": "https://schema.org",
    "@type": "Legislation",
    "@id": `${f.url}#legislation`,
    url: f.url,
    name: f.title,
    ...(f.num ? { legislationIdentifier: f.num } : {}),
    legislationJurisdiction: "JP",
    inLanguage: "ja",
    ...(f.promulgated ? { legislationDate: f.promulgated } : {}),
    ...(f.enforced ? { legislationDateVersion: f.enforced } : {}),
    legislationChanges: f.changes.map((c) => ({ "@type": "Legislation", name: c.title, legislationIdentifier: c.num, url: c.url })),
  };
}
