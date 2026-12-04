// Statistics over all laws for the /stats/ pages, computed at build time from the extracted data
// (laws.json and laws/<id>.json) and the law files in the houritsu clone. Nothing here is fetched by
// the browser.

import { law as loadLaw, laws, type LawDetail, type LawSummary } from "./data.ts";
import type { AmendmentSummary, LawRevision } from "../../scripts/extract/types.ts";
import { splitBlocks } from "../../scripts/extract/blocks.ts";
import { readLawFile } from "./lawtext.ts";
import { amendmentLawIdOf, isStaged } from "./new-laws.ts";
import { COMPANIES, companyMatcher } from "./companies.ts";
import { lawDefinitions, type Definition } from "./terms.ts";

/** The eras of e-Gov law IDs: the first digit of an ID is the era of the law's number. */
export const ERAS = [
  { code: "1", name: "明治", start: 1868 },
  { code: "2", name: "大正", start: 1912 },
  { code: "3", name: "昭和", start: 1926 },
  { code: "4", name: "平成", start: 1989 },
  { code: "5", name: "令和", start: 2019 },
] as const;
export type EraName = (typeof ERAS)[number]["name"];

export interface LawYear {
  era: EraName;
  /** Year within the era (元年 = 1). */
  eraYear: number;
  /** Western calendar year. */
  year: number;
}

/**
 * The year of a law's number (法令番号), read from its e-Gov law ID: era digit, then the year in the
 * era, e.g. "140AC0000000045" (刑法, 明治四十年法律第四十五号) → 明治40年 = 1907. That is the year the
 * law was made (promulgated), not the year it came into force. Null for an ID of another shape.
 */
export function lawYear(id: string): LawYear | null {
  const m = /^([1-5])(\d{2})/.exec(id);
  if (!m) return null;
  const era = ERAS.find((e) => e.code === m[1])!;
  const eraYear = Number(m[2]);
  if (eraYear < 1) return null;
  return { era: era.name, eraYear, year: era.start + eraYear - 1 };
}

/** "明治40年（1907年）", with 元年 for the first year. */
export function lawYearLabel(y: LawYear): string {
  return `${y.era}${y.eraYear === 1 ? "元" : y.eraYear}年（${y.year}年）`;
}

/**
 * True when e-Gov records no amendment of the law's current text: the frontmatter's
 * `amendment.law_id` is null, or "" (as for 日本国憲法). This is "never amended since it was made"
 * according to e-Gov; houritsu's own history is no use here, as it mostly starts in the 2000s.
 */
export function isUnamended(frontmatter: Record<string, unknown>): boolean {
  const a = frontmatter.amendment;
  if (!a || typeof a !== "object") return false;
  const id = (a as Record<string, unknown>).law_id;
  return id === null || id === "";
}

/**
 * A title made of a law number and a name in （）, the way e-Gov names a law without an official title.
 * The number in the title is sometimes spelled differently from `law_num` (昭和二十一年二復省令第一号 for
 * 昭和二十一年第二復員省令第一号, 総理庁令、大蔵省令、… for 総理庁・大蔵省・…省令), so it is matched by
 * its shape: an era year, then 第…号 with no bracket in between.
 */
const NUMBERED_TITLE = /^(?:明治|大正|昭和|平成|令和)[元〇一二三四五六七八九十]+年[^（）]*?第[〇一二三四五六七八九十百千]+号（(.+)）$/;

/** The name in （） of a title made of a law number and a name, or null for another title. */
function numberedName(title: string, num: string): string | null {
  const prefix = `${num}（`;
  if (title.startsWith(prefix) && title.endsWith("）")) return title.slice(prefix.length, -1);
  return NUMBERED_TITLE.exec(title)?.[1] ?? null;
}

/**
 * The name of a law to show in lists. Laws without an official title (題名) get their number as the
 * title, with the name commonly used for them in （）, as in
 * 「明治三十二年法律第四十号（失火ノ責任ニ関スル法律）」: lists show the name in （） alone, since the
 * number is shown next to it anyway.
 */
export function listTitle(title: string, num: string): string {
  return numberedName(title, num) ?? title;
}

/**
 * True for a law without an official title (題名): its title is its number, alone or with the name
 * commonly used for it in （）, as in 「明治三十二年法律第四十号（失火ノ責任ニ関スル法律）」.
 */
export function isUntitled(title: string, num: string): boolean {
  return title === num || numberedName(title, num) !== null;
}

/** The length of a title in characters (code points), brackets and their contents included. */
export function titleLength(title: string): number {
  return Array.from(title).length;
}

/** 3,182,901 → 約318万字; under 10,000 characters the exact count (8,123字). */
export function approxChars(n: number): string {
  return n >= 10_000 ? `約${Math.round(n / 10_000).toLocaleString()}万字` : `${n.toLocaleString()}字`;
}

/** Words in the titles of the laws that carry out the 日米地位協定, most of the longest titles. */
export const SOFA = "合衆国軍隊の地位に関する協定";
const SOFA_CARRY_OUT = "の実施に伴う";

/**
 * A short name for a law that carries out the 日米地位協定 (「日米地位協定の実施に伴う道路運送法等の特例に関する
 * 法律」), whose full title is over 100 characters; null for other titles.
 */
export function sofaShortTitle(title: string): string | null {
  const i = title.lastIndexOf(SOFA_CARRY_OUT);
  if (!title.includes(SOFA) || i < 0) return null;
  return `日米地位協定${SOFA_CARRY_OUT}${title.slice(i + SOFA_CARRY_OUT.length)}`;
}

/** A long title cut into its start, middle and end, so a list can hide the middle and keep the end. */
export interface ElidedTitle {
  head: string;
  middle: string;
  tail: string;
}

/**
 * Splits a title longer than `head + tail + 4` characters; shorter titles return null. The end is kept
 * because long titles often differ only there (「…に伴う道路運送法等の特例に関する法律」, 「…水先法の…」).
 */
export function elideTitle(title: string, head = 11, tail = 15): ElidedTitle | null {
  const cs = Array.from(title);
  if (cs.length <= head + tail + 4) return null;
  return { head: cs.slice(0, head).join(""), middle: cs.slice(head, -tail).join(""), tail: cs.slice(-tail).join("") };
}

/** The median of the numbers, the mean of the middle two for an even count; null for none. */
export function median(ns: number[]): number | null {
  if (ns.length === 0) return null;
  const sorted = [...ns].sort((a, b) => a - b);
  const mid = sorted.length >> 1;
  return sorted.length % 2 ? sorted[mid] : (sorted[mid - 1] + sorted[mid]) / 2;
}

export interface StatLaw {
  id: string;
  /** The name to show in lists (see listTitle). */
  title: string;
  /** No official title (題名): `title` is the name commonly used for the law, or its number (see isUntitled). */
  untitled: boolean;
  num: string;
  dir: string;
  year: LawYear | null;
  /** No amendment of the current text according to e-Gov (see isUnamended). */
  unamended: boolean;
  /** Enforcement date (YYYY-MM-DD) of the latest amendment according to e-Gov; null when never amended. */
  lastAmended: string | null;
  /** Amendments in force recorded in houritsu (mostly since the 2000s); 段階施行 is not counted. */
  amendments: number;
  /** Of those, the ones that came into force in the year up to the data's date. */
  amendmentsLastYear: number;
  upcomingCount: number;
  /** The diff of each amendment in force (see lawDiffs). */
  diffs: StatDiff[];
}

/** The size of the change one amendment made to one law. */
export interface StatDiff {
  /** Amendment key. */
  key: string;
  /** Title of the amending law. */
  title: string;
  enforced: string | null;
  /** Lines added and deleted, as on the amendment pages (a changed line is one of each). */
  additions: number;
  deletions: number;
  /** Changed blocks: articles, chapter headings, 附則, 別表 and the like. */
  blocks: number;
}

/**
 * The length in lines of a law text that has only its title heading and no provisions. houritsu first
 * recorded 11 laws (地方税法 and 地方交付税法 in 2017, among others) like that, and a later revision added
 * the whole text, which is no amendment. Every other law starts with at least 4 lines, so a text this
 * short is such an empty record, not a short law.
 */
export const EMPTY_TEXT_LINES = 2;

/**
 * The diffs of the amendments in force of a law, oldest first: revisions of kind "amended" on main,
 * without 段階施行 (a later part of the law itself coming into force) and without a revision that
 * filled in a text recorded empty (EMPTY_TEXT_LINES). The length of the text before each revision is
 * the running sum of the lines added and deleted, from the first revision on (whose additions are
 * the whole text).
 */
export function lawDiffs(id: string, revisions: LawRevision[]): StatDiff[] {
  const out: StatDiff[] = [];
  let lines = 0;
  for (const r of revisions) {
    if (r.branch !== "main") continue;
    const before = lines;
    lines += r.additions - r.deletions;
    if (r.kind !== "amended" || isStaged(r.kind, id, r.amendmentLawId) || before <= EMPTY_TEXT_LINES) continue;
    out.push({ key: r.amendment, title: r.amendmentTitle, enforced: r.enforced, additions: r.additions, deletions: r.deletions, blocks: r.changedCount });
  }
  return out;
}

/** An amendment in force and how many laws it amended. */
export interface WideAmendment {
  key: string;
  title: string;
  enforced: string | null;
  /** Laws (current or since repealed) whose text it amended; enacting, repealing and 段階施行 are not counted. */
  laws: number;
}

/** The amendments in force with the number of laws each amended, from the timeline. */
export function wideAmendments(list: Iterable<AmendmentSummary>): WideAmendment[] {
  const out: WideAmendment[] = [];
  for (const a of list) {
    if (a.branch !== "main") continue;
    const by = amendmentLawIdOf(a.key);
    const n = a.laws.filter((l) => l.kind === "amended" && !isStaged(l.kind, l.id, by)).length;
    if (n > 0) out.push({ key: a.key, title: a.title, enforced: a.enforced, laws: n });
  }
  return out;
}

/** The enforcement date e-Gov records for the latest amendment, or null for a law never amended. */
export function lastAmended(frontmatter: Record<string, unknown>): string | null {
  if (isUnamended(frontmatter)) return null;
  const a = frontmatter.amendment as Record<string, unknown> | null | undefined;
  const d = a?.enforced;
  return typeof d === "string" && /^\d{4}-\d{2}-\d{2}$/.test(d) ? d : null;
}

/** The day one year before an ISO date (YYYY-MM-DD); 29 February goes to 1 March. */
export function yearBefore(iso: string): string {
  const d = new Date(`${iso}T00:00:00Z`);
  d.setUTCFullYear(d.getUTCFullYear() - 1);
  return d.toISOString().slice(0, 10);
}

/** The stats of one law in force. `today` bounds the amendments of the last year. */
/**
 * The amendments of a law in force. The enactment and a later part of a new law coming into force (段階施行) are
 * not amendments. The first revision houritsu has can also be an amendment by another law (収録開始,
 * coverage_start), which counts.
 */
export function amendmentsInForce(detail: Pick<LawDetail, "id" | "revisions">): LawRevision[] {
  return detail.revisions.filter((r) => r.branch === "main" && r.kind !== "enacted" && !isStaged(r.kind, detail.id, r.amendmentLawId));
}

/** How many of a law's amendments in force (see amendmentsInForce) were made by laws with the given title. */
export function amendmentsTitled(detail: Pick<LawDetail, "id" | "revisions">, title: string): number {
  return amendmentsInForce(detail).filter((r) => r.amendmentTitle === title).length;
}

export function statLaw(detail: LawDetail, today: string): StatLaw {
  const since = yearBefore(today);
  const amendments = amendmentsInForce(detail);
  return {
    id: detail.id,
    title: listTitle(detail.title, detail.num),
    untitled: isUntitled(detail.title, detail.num),
    num: detail.num,
    dir: detail.dir,
    year: lawYear(detail.id),
    unamended: isUnamended(detail.frontmatter),
    lastAmended: lastAmended(detail.frontmatter),
    amendments: amendments.length,
    amendmentsLastYear: amendments.filter((r) => r.enforced && r.enforced > since && r.enforced <= today).length,
    upcomingCount: detail.upcomingCount,
    diffs: lawDiffs(detail.id, detail.revisions),
  };
}

let cache: { today: string; laws: StatLaw[] } | null = null;
/** Every law in force, in the order of laws.json. Reads every laws/<id>.json once per build. */
export function statLaws(today: string): StatLaw[] {
  if (cache?.today === today) return cache.laws;
  const list = laws()
    .filter((l: LawSummary) => l.status === "in_force")
    .map((l) => statLaw(loadLaw(l.id), today));
  cache = { today, laws: list };
  return list;
}

/** Oldest first: by the year of the law's number, then by law ID (type and number within the year). */
export function byAge(a: StatLaw, b: StatLaw): number {
  return (a.year?.year ?? 9999) - (b.year?.year ?? 9999) || (a.id < b.id ? -1 : a.id > b.id ? 1 : 0);
}

/** Years since a law was made, as of `today` (YYYY-MM-DD). */
export function yearsSince(y: LawYear | null, today: string): number | null {
  return y ? Number(today.slice(0, 4)) - y.year : null;
}

const NUMERALS = "〇一二三四五六七八九";
/** A kanji numeral as used in article numbers (三百二十四 → 324). */
export function kanjiNumber(s: string): number {
  let total = 0;
  let digit = 0;
  for (const ch of s) {
    const d = NUMERALS.indexOf(ch);
    if (d >= 0) digit = digit * 10 + d;
    else {
      const unit = ch === "十" ? 10 : ch === "百" ? 100 : ch === "千" ? 1000 : 0;
      if (!unit) continue;
      total += (digit || 1) * unit;
      digit = 0;
    }
  }
  return total + digit;
}

const ARTICLE_HEADING = /^第([〇一二三四五六七八九十百千]+)条((?:の[〇一二三四五六七八九十百千]+)*)(?:(から|及び)第([〇一二三四五六七八九十百千]+)条((?:の[〇一二三四五六七八九十百千]+)*)(?:まで)?)?/;

/**
 * How many articles a heading stands for: 第三条から第五条まで is three, 第十二条及び第十三条 two.
 * 0 for a heading that is not an article.
 */
export function articleSpan(heading: string): number {
  const m = ARTICLE_HEADING.exec(heading);
  if (!m) return 0;
  const [, fromNum, fromBranch, joiner, toNum, toBranch] = m;
  if (!joiner) return 1;
  if (joiner === "及び") return 2;
  const [from, to] = [kanjiNumber(fromNum), kanjiNumber(toNum)];
  // 第六百九十九条から第七百条の五十まで: 第六百九十九条, 第七百条 and 第七百条の二 to の五十
  if (from !== to) return to > from ? to - from + 1 + (toBranch ? lastBranch(toBranch) - 1 : 0) : 1;
  // 第三条の二から第三条の五まで
  const [a, b] = [fromBranch ? lastBranch(fromBranch) : 1, toBranch ? lastBranch(toBranch) : 1];
  return b > a ? b - a + 1 : 1;
}

/** The last branch number of "の二の三" (3). */
function lastBranch(branch: string): number {
  return kanjiNumber(branch.split("の").pop() ?? "");
}

/**
 * How many of the articles a heading stands for have a branch number: 第三条の二 is one,
 * 第三条の二から第三条の五まで four, 第三条から第三条の三まで two (第三条 has none). In a range across
 * article numbers, the branches of the last article up to the end are counted (第三条から第五条の三まで:
 * two); branches of the articles in between are not in the heading, so they are not.
 */
export function branchedSpan(heading: string): number {
  const m = ARTICLE_HEADING.exec(heading);
  if (!m) return 0;
  const [, fromNum, fromBranch, joiner, toNum, toBranch] = m;
  if (joiner !== "から") return (fromBranch ? 1 : 0) + (joiner && toBranch ? 1 : 0);
  if (kanjiNumber(fromNum) !== kanjiNumber(toNum)) return (fromBranch ? 1 : 0) + (toBranch ? lastBranch(toBranch) - 1 : 0);
  return articleSpan(heading) - (fromBranch ? 0 : 1);
}

export interface TextStats {
  /** Characters of the text as shown, without the title, whitespace and markup. */
  chars: number;
  /** Articles in the main provisions (本則), counting each article a range heading stands for. */
  articles: number;
  /** Of those, articles whose whole text is 削除. */
  deleted: number;
  /** Of those, articles with a branch number (第三条の二). */
  branched: number;
  /** The main provisions are written with katakana (文語体), like 失火ノ責任ニ関スル法律. */
  katakana: boolean;
}

const KANJI = "\\u4E00-\\u9FFF\\u3005";
const KATAKANA_PARTICLE = new RegExp(`[${KANJI}][ノニヲハヘトモ](?=[${KANJI}])`, "g");
const HIRAGANA_PARTICLE = new RegExp(`[${KANJI}][のにをはへとも](?=[${KANJI}])`, "g");

/** Visible characters of a markdown line: no tags, list markers or whitespace. Counts code points, not UTF-16 units. */
function visible(text: string): number {
  const s = text.replace(/<[^>]*>/g, "").replace(/^\s*- /gm, "").replace(/\s/g, "");
  return s.length - (s.match(/[\uD800-\uDBFF][\uDC00-\uDFFF]/g)?.length ?? 0);
}

/**
 * Measures the text of a law from its blocks (scripts/extract/blocks.ts). Katakana is told from
 * the particles between kanji: 条ノ規定ハ against 条の規定は, in the main provisions only, since
 * supplementary provisions of later amending laws are in hiragana.
 */
export function measureBlocks(blocks: { key: string; level: number; heading: string; text: string }[]): TextStats {
  let chars = 0;
  let articles = 0;
  let deleted = 0;
  let branched = 0;
  let kata = 0;
  let hira = 0;
  for (const b of blocks) {
    if (b.level === 1) {
      // Text under the title: the 制定文, or the whole of a law without articles (失火ノ責任ニ関スル法律).
      chars += visible(b.text);
      kata += b.text.match(KATAKANA_PARTICLE)?.length ?? 0;
      hira += b.text.match(HIRAGANA_PARTICLE)?.length ?? 0;
      continue;
    }
    chars += visible(b.heading) + visible(b.text);
    if (!b.key.startsWith("本則|")) continue;
    kata += b.text.match(KATAKANA_PARTICLE)?.length ?? 0;
    hira += b.text.match(HIRAGANA_PARTICLE)?.length ?? 0;
    const span = b.level > 0 ? articleSpan(b.heading) : 0;
    if (!span) continue;
    articles += span;
    if (/^削除\s*$/.test(b.text.trim())) deleted += span;
    branched += branchedSpan(b.heading);
  }
  return { chars, articles, deleted, branched, katakana: kata > hira };
}

/** A law number (法令番号) as laws cite it: 「昭和二十二年法律第六十七号」, 「平成十二年厚生省令第百二十七号」. */
const LAW_NUMBER = /(?:明治|大正|昭和|平成|令和)[元〇一二三四五六七八九十]+年[^\s（）「」、。年]{1,30}?第[〇一二三四五六七八九十百千]+号/g;

/** The law numbers that occur in a text, each once. */
export function lawNumbers(text: string): Set<string> {
  return new Set(text.match(LAW_NUMBER) ?? []);
}

/** The law cited by its title rather than by a number. */
const CONSTITUTION = "日本国憲法";

export interface LawScan {
  /** The text stats of each law in force. */
  text: Map<string, TextStats>;
  /** For each law in force, the other laws in force that cite it, by law ID. */
  citedBy: Map<string, string[]>;
  /** For each law in force, the other laws in force it cites, by law ID. */
  cites: Map<string, string[]>;
  /** For each entry of COMPANIES, in the same order, the laws in force that name it. */
  companies: string[][];
  /** For each defined term, the laws in force that define it and how, in the order of laws.json. */
  definitions: Map<string, { id: string; def: Definition }[]>;
  /** For each law in force, the keys of the articles of its main provisions, by article (第二条 → 本則|第一章|第二条). */
  articles: Map<string, Map<string, string>>;
}

let scanCache: LawScan | null = null;
/**
 * Reads the text of every law in force from the houritsu clone once per build (about 20 seconds for
 * all laws) and measures it. Laws missing from the clone, as in a partial local build, are left out.
 *
 * - Citations: a law cites another when it has the other's law number, or for 日本国憲法, which is
 *   always cited by title, its title outside longer law titles. Only laws in force count, on both
 *   sides. The dated numbers in the headings of 附則 (「昭和二二年四月一六日法律第六一号」) name
 *   the laws that amended the law, not laws it cites, and do not match.
 * - Companies: a law names a company when the name occurs outside the titles of laws (companyMatcher).
 * - Definitions: the terms each law defines in its main provisions (lawDefinitions), a reference to
 *   another law in （以下「X」という。） kept only when that law names or defines X.
 */
export function scanLaws(): LawScan {
  if (scanCache) return scanCache;
  const all = laws();
  const inForce = all.filter((l) => l.status === "in_force");
  const byNumber = new Map<string, string | null>();
  for (const l of inForce) byNumber.set(l.num, byNumber.has(l.num) ? null : l.id);
  const titles = new Set(all.map((l) => l.title));
  const constitution = inForce.find((l) => l.title === CONSTITUTION)?.id;
  // 「日本国憲法の改正手続に関する法律」 alone does not cite the constitution.
  const citesConstitution = companyMatcher({ name: CONSTITUTION }, titles);
  const matchers = COMPANIES.map((c) => companyMatcher(c, titles));
  const text = new Map<string, TextStats>();
  const citedBy = new Map<string, string[]>();
  const cites = new Map<string, string[]>();
  const companies: string[][] = COMPANIES.map(() => []);
  const definitions = new Map<string, { id: string; def: Definition }[]>();
  const articles = new Map<string, Map<string, string>>();
  /** The bracketed words (「…」) in each law in force. */
  const quoted = new Map<string, Set<string>>();
  /** The terms each law in force defines. */
  const defined = new Map<string, Set<string>>();
  /** Laws in force by title (null when two have the same title). */
  const inForceByTitle = new Map<string, string | null>();
  for (const l of inForce) inForceByTitle.set(l.title, inForceByTitle.has(l.title) ? null : l.id);
  for (const l of inForce) {
    const doc = readLawFile(l.path);
    if (!doc) continue;
    const blocks = splitBlocks(doc.body);
    text.set(l.id, measureBlocks(blocks));
    const keys = new Map<string, string>();
    for (const b of blocks) {
      const article = /^第[〇一二三四五六七八九十百千]+条(?:の[〇一二三四五六七八九十百千]+)*/.exec(b.heading)?.[0];
      if (article && b.key.startsWith("本則|") && !keys.has(article)) keys.set(article, b.key);
    }
    articles.set(l.id, keys);
    quoted.set(l.id, new Set(Array.from(doc.body.matchAll(/「([^「」]{2,30})」/g), (m) => m[1])));
    const defs = lawDefinitions(blocks, titles);
    defined.set(l.id, new Set(defs.map((d) => d.term)));
    for (const def of defs) {
      const list = definitions.get(def.term);
      if (list) list.push({ id: l.id, def });
      else definitions.set(def.term, [{ id: l.id, def }]);
    }
    const targets = new Set<string>();
    for (const n of lawNumbers(doc.body)) {
      const id = byNumber.get(n);
      if (id) targets.add(id);
    }
    if (constitution && citesConstitution(doc.body)) targets.add(constitution);
    targets.delete(l.id);
    for (const id of targets) {
      const list = citedBy.get(id);
      if (list) list.push(l.id);
      else citedBy.set(id, [l.id]);
    }
    cites.set(l.id, [...targets]);
    matchers.forEach((m, i) => {
      if (m(doc.body)) companies[i].push(l.id);
    });
  }
  // 地方自治法第二百五十二条の十九第一項の指定都市（以下「指定都市」という。） takes the meaning that
  // 地方自治法 gives 「指定都市」, but 道路交通法第百八条の四第一項の指定（以下「指定」という。） only
  // names what is done under that article: a bare reference in （以下「X」という。） counts only when the law
  // it names has the term in brackets or defines it (暴力団員による不当な行為の防止等に関する法律 defines
  // 暴力団員 in an item of its glossary article, without brackets).
  for (const [term, uses] of definitions) {
    const kept = uses.filter(({ def }) => {
      if (!def.bare || !def.source) return true;
      const id = inForceByTitle.get(def.source.law);
      return id !== undefined && id !== null && (quoted.get(id)?.has(term) === true || defined.get(id)?.has(term) === true);
    });
    if (kept.length) definitions.set(term, kept);
    else definitions.delete(term);
  }
  scanCache = { text, citedBy, cites, companies, definitions, articles };
  return scanCache;
}

/** The text stats of every law in force, by law ID (see scanLaws). */
export function textStats(): Map<string, TextStats> {
  return scanLaws().text;
}
