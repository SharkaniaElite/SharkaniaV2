/**
 * Marketing V2: pure, fail-closed publication policy.
 * No data fetching, tracking, rendering, legacy fallback or production activation.
 * The caller must supply trusted server-validated context and approved records.
 */
export const MARKETING_V2_DEFAULT_ENABLED = false;

export type Device = "desktop" | "mobile";
export type Family = "home" | "ranking" | "calendar" | "tournament" | "club" | "league" |
  "news_index" | "article" | "education" | "promotion_directory" | "promotion_detail" |
  "tools" | "private" | "account" | "legal" | "responsible_gaming" | "unknown";
export type Format = "billboard" | "compact" | "rectangle" | "card";
export type PlacementKey = "home_featured" | "home_directory" | "ranking_info" | "calendar_info" |
  "tournament_info" | "club_info" | "league_info" | "news_directory" | "article_mid" |
  "article_end" | "article_sidebar" | "education_end" | "promotion_directory" | "promotion_detail";

type Rule = { family: Family; format: Format; desktopOnly?: boolean };
export const PLACEMENTS: Readonly<Record<PlacementKey, Rule>> = {
  home_featured: { family: "home", format: "compact" },
  home_directory: { family: "home", format: "card" },
  ranking_info: { family: "ranking", format: "compact" },
  calendar_info: { family: "calendar", format: "compact" },
  tournament_info: { family: "tournament", format: "compact" },
  club_info: { family: "club", format: "compact" },
  league_info: { family: "league", format: "compact" },
  news_directory: { family: "news_index", format: "card" },
  article_mid: { family: "article", format: "billboard" },
  article_end: { family: "article", format: "billboard" },
  article_sidebar: { family: "article", format: "rectangle", desktopOnly: true },
  education_end: { family: "education", format: "compact" },
  promotion_directory: { family: "promotion_directory", format: "card" },
  promotion_detail: { family: "promotion_detail", format: "compact" },
};
const LIMITS: Readonly<Partial<Record<Family, number>>> = {
  home: 2, ranking: 1, calendar: 1, tournament: 1, club: 1, league: 1,
  news_index: 1, article: 2, education: 1, promotion_directory: 1, promotion_detail: 1,
};
// One dedicated directory block, bounded cards, one per partner. Other routes
// retain exactly the previous block limits; no directory pagination or fallback.
export const MARKETING_V2_DIRECTORY_CARD_LIMIT = 12;
const DIMENSIONS: Readonly<Record<Format, Readonly<Record<Device, readonly [number, number]>>>> = {
  billboard: { desktop: [970, 250], mobile: [640, 200] },
  compact: { desktop: [728, 90], mobile: [320, 100] },
  rectangle: { desktop: [300, 250], mobile: [300, 250] },
  card: { desktop: [720, 405], mobile: [720, 405] },
};

export interface Partner {
  id: string;
  active: boolean;
  approvedDestinationHosts: readonly string[];
  slug?: string;
}
export interface Campaign {
  id: string; partnerId: string; status: "draft" | "approved" | "paused" | "archived";
  title: string; disclosure: string; sourceUrl: string; destinationUrl: string;
  startsAt: string; endsAt: string | null; documentedIndefinite: boolean;
  verifiedAt: string; reviewDueAt: string; minAge: number;
}
export interface MarketPermission {
  campaignId: string; countryCode: string; advertising: "pending" | "allowed" | "denied";
  operatorEligible: boolean; evidenceUrl: string; legalReviewedAt: string; legalReviewDueAt: string;
  /** Missing means verified-only. Explicit per-campaign/country approval is required for a declaration. */
  ageControlMethod?: "verified" | "declared_18";
  /** Explicit WPT pilot permission only. Unknown is never asserted clear. */
  networkRiskMethod?: "clear_required" | "wpt_location_only";
}
export interface Creative {
  id: string; campaignId: string; device: Device; format: Format;
  src: string; width: number; height: number; alt: string; approved: boolean;
}
export interface Assignment {
  id: string; campaignId: string; placement: PlacementKey; enabled: boolean;
  priority: number; contentId?: string; category?: string;
  startsAt?: string; endsAt?: string; creativeId?: string;
}
export interface Context {
  family: Family; device: Device; countryCode: string | null;
  /** Minimum age threshold already verified by a trusted eligibility mechanism; not DOB. */
  verifiedAgeThreshold: number | null;
  /** A session-bound declaration is not verified age and proves no threshold above 18. */
  declaredAgeThreshold?: 18;
  networkRisk?: "clear" | "unknown" | "suspected";
  now: string; contentId?: string; category?: string; exclusivePartnerId?: string;
  articleLength?: "short" | "long"; editoriallyRelevant?: boolean;
}
export interface Input {
  enabled?: boolean; emergencyOff: boolean; context: Context;
  partners: readonly Partner[]; campaigns: readonly Campaign[];
  permissions: readonly MarketPermission[]; creatives: readonly Creative[];
  assignments: readonly Assignment[]; enabledPlacements: readonly PlacementKey[];
  requestedPlacements: readonly PlacementKey[]; approvedAssetHosts: readonly string[];
}
export type BlockReason = "disabled" | "route_excluded" | "unresolved_context" | "ineligible_audience" |
  "placement_disabled" | "placement_incompatible" | "campaign_not_approved" | "partner_inactive" |
  "invalid_campaign" | "not_started" | "expired" | "review_required" | "market_blocked" |
  "exclusive_partner" | "assignment_ineligible" | "creative_missing" | "duplicate" | "page_limit" |
  "no_candidate";
export interface Selection {
  placement: PlacementKey; campaignId: string; partnerId: string; creativeId: string;
}
export interface Decision {
  placement: PlacementKey; selection: Selection | null; reasons: BlockReason[];
}
function instant(value: string | null | undefined): number | null {
  if (typeof value !== "string" || !/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:\.\d{3})?Z$/.test(value)) return null;
  const parsed = Date.parse(value);
  if (!Number.isFinite(parsed)) return null;
  return new Date(parsed).toISOString() === (value.length === 20 ? value.replace("Z", ".000Z") : value) ? parsed : null;
}
function https(value: string): URL | null {
  try {
    const url = new URL(value);
    return url.protocol === "https:" && !url.username && !url.password && !url.port ? url : null;
  } catch { return null; }
}
function allowedUrl(value: string, hosts: readonly string[]): boolean {
  const url = https(value);
  return !!url && hosts.includes(url.hostname);
}
function reviewed(start: string, end: string, now: number): boolean {
  const a = instant(start), b = instant(end);
  return a !== null && b !== null && a <= now && now < b;
}
function unique<T>(items: readonly T[], predicate: (item: T) => boolean): T | undefined {
  const matches = items.filter(predicate);
  return matches.length === 1 ? matches[0] : undefined;
}
function validVerifiedAge(age: number | null): boolean {
  return Number.isInteger(age) && (age ?? 0) >= 18 && (age ?? 0) <= 120;
}
function declaredAdult(context: Context): boolean {
  return context.verifiedAgeThreshold === null && context.declaredAgeThreshold === 18;
}
function campaignReason(input: Input, campaign: Campaign, now: number): BlockReason | null {
  const context = input.context;
  if (campaign.status !== "approved") return "campaign_not_approved";
  const partner = unique(input.partners, p => p.id === campaign.partnerId);
  if (!partner || partner.active !== true) return "partner_inactive";
  if (context.exclusivePartnerId !== undefined && campaign.partnerId !== context.exclusivePartnerId) return "exclusive_partner";
  if (!campaign.title.trim() || !campaign.disclosure.trim() || !https(campaign.sourceUrl) ||
      !allowedUrl(campaign.destinationUrl, partner.approvedDestinationHosts) ||
      !Number.isInteger(campaign.minAge) || campaign.minAge < 18) return "invalid_campaign";
  const age = context.verifiedAgeThreshold ?? (declaredAdult(context) ? 18 : 0);
  if (age < campaign.minAge) return "ineligible_audience";
  const start = instant(campaign.startsAt);
  const end = instant(campaign.endsAt);
  if (start === null || (campaign.endsAt !== null && (end === null || end <= start)) ||
      (campaign.endsAt === null && campaign.documentedIndefinite !== true)) return "invalid_campaign";
  if (now < start) return "not_started";
  if (end !== null && now >= end) return "expired";
  if (!reviewed(campaign.verifiedAt, campaign.reviewDueAt, now)) return "review_required";
  const permission = unique(input.permissions, p => p.campaignId === campaign.id && p.countryCode === context.countryCode);
  if (!permission || permission.advertising !== "allowed" || permission.operatorEligible !== true ||
      !https(permission.evidenceUrl) || !reviewed(permission.legalReviewedAt, permission.legalReviewDueAt, now)) return "market_blocked";
  const method = permission.ageControlMethod ?? "verified";
  if (method !== "verified" && method !== "declared_18") return "market_blocked";
  if (declaredAdult(context) && (method !== "declared_18" || campaign.minAge !== 18)) return "ineligible_audience";
  const riskMethod = permission.networkRiskMethod ?? "clear_required";
  if (riskMethod !== "clear_required" && riskMethod !== "wpt_location_only") return "market_blocked";
  if (context.networkRisk === "unknown" && (!declaredAdult(context) || riskMethod !== "wpt_location_only" || partner.slug !== "wpt-global")) return "ineligible_audience";
  return null;
}
function assignmentMatches(a: Assignment, context: Context, now: number): boolean {
  if (a.enabled !== true || !Number.isFinite(a.priority)) return false;
  if (a.contentId !== undefined && (!a.contentId || a.contentId !== context.contentId)) return false;
  if (a.category !== undefined && (!a.category || a.category !== context.category)) return false;
  if (a.startsAt !== undefined) { const date = instant(a.startsAt); if (date === null || date > now) return false; }
  if (a.endsAt !== undefined) { const date = instant(a.endsAt); if (date === null || now >= date) return false; }
  return true;
}
function creativeMatches(c: Creative, a: Assignment, rule: Rule, input: Input): boolean {
  const device = input.context.device;
  const [width, height] = DIMENSIONS[rule.format][device];
  return c.approved === true && c.campaignId === a.campaignId && c.device === device &&
    c.format === rule.format && c.width === width && c.height === height && !!c.alt.trim() &&
    (a.creativeId === undefined || a.creativeId === c.id) && allowedUrl(c.src, input.approvedAssetHosts);
}
function stable(a: string, b: string): number { return a < b ? -1 : a > b ? 1 : 0; }
function scope(a: Assignment): number { return a.contentId !== undefined ? 2 : a.category !== undefined ? 1 : 0; }

/** Resolve once per page, not independently per component, to enforce shared caps and deduplication. */
export function resolveMarketingPage(input: Input): Decision[] {
  const ctx = input.context;
  const requested = [...new Set(input.requestedPlacements)];
  const all = (reason: BlockReason): Decision[] => requested.map(placement => ({ placement, selection: null, reasons: [reason] }));
  if ((input.enabled ?? MARKETING_V2_DEFAULT_ENABLED) !== true || input.emergencyOff !== false) return all("disabled");
  const now = instant(ctx.now);
  const limit = Object.prototype.hasOwnProperty.call(LIMITS, ctx.family) ? LIMITS[ctx.family] ?? 0 : 0;
  if (!limit) return all("route_excluded");
  if (now === null || !ctx.countryCode || !/^[A-Z]{2}$/.test(ctx.countryCode) ||
      !(ctx.declaredAgeThreshold === undefined ? validVerifiedAge(ctx.verifiedAgeThreshold) : declaredAdult(ctx)) ||
      (ctx.networkRisk !== undefined && ctx.networkRisk !== "clear" && ctx.networkRisk !== "unknown") ||
      (ctx.networkRisk === "unknown" && !declaredAdult(ctx)) ||
      (ctx.device !== "desktop" && ctx.device !== "mobile")) return all("ineligible_audience");
  if ((["article", "club", "league", "tournament", "promotion_detail"] as Family[]).includes(ctx.family) && !ctx.contentId?.trim()) return all("unresolved_context");
  if ((ctx.family === "promotion_detail" || ctx.family === "club" || ctx.family === "league") && !ctx.exclusivePartnerId?.trim()) return all("unresolved_context");
  if (ctx.family === "article" && ctx.articleLength !== "short" && ctx.articleLength !== "long") return all("unresolved_context");
  if (ctx.family === "education" && ctx.editoriallyRelevant !== true) return all("route_excluded");

  const usedPartners = new Set<string>(), usedCampaigns = new Set<string>();
  const decisions: Decision[] = [];
  for (const placement of requested) {
    const reasons = new Set<BlockReason>();
    const reject = (reason: BlockReason) => decisions.push({ placement, selection: null, reasons: [reason] });
    const rule = Object.prototype.hasOwnProperty.call(PLACEMENTS, placement) ? PLACEMENTS[placement] : undefined;
    if (!rule || rule.family !== ctx.family || (rule.desktopOnly && ctx.device !== "desktop") ||
        (ctx.family === "article" && ctx.articleLength === "short" && placement !== "article_end")) {
      reject("placement_incompatible"); continue;
    }
    if (!input.enabledPlacements.includes(placement)) { reject("placement_disabled"); continue; }
    if (usedCampaigns.size >= (ctx.articleLength === "short" && ctx.family === "article" ? 1 : limit)) { reject("page_limit"); continue; }
    const candidates = input.assignments.filter(a => a.placement === placement)
      .sort((a,b) => scope(b) - scope(a) || b.priority - a.priority || stable(a.id,b.id));
    const directory = ctx.family === "promotion_directory" && placement === "promotion_directory";
    let selection: Selection | null = null, directoryCount = 0;
    for (const a of candidates) {
      if (!assignmentMatches(a, ctx, now)) { reasons.add("assignment_ineligible"); continue; }
      const campaign = unique(input.campaigns, c => c.id === a.campaignId);
      if (!campaign) { reasons.add("invalid_campaign"); continue; }
      const reason = campaignReason(input, campaign, now);
      if (reason) { reasons.add(reason); continue; }
      if (usedPartners.has(campaign.partnerId) || usedCampaigns.has(campaign.id)) { reasons.add("duplicate"); continue; }
      const creative = input.creatives.filter(c => creativeMatches(c,a,rule,input)).sort((a,b) => stable(a.id,b.id))[0];
      if (!creative) { reasons.add("creative_missing"); continue; }
      selection = { placement, campaignId: campaign.id, partnerId: campaign.partnerId, creativeId: creative.id };
      usedPartners.add(campaign.partnerId); usedCampaigns.add(campaign.id);
      if (!directory) break;
      decisions.push({ placement, selection, reasons: [] });
      directoryCount++;
      if (directoryCount >= MARKETING_V2_DIRECTORY_CARD_LIMIT) break;
    }
    if (directoryCount > 0) continue;
    decisions.push({ placement, selection, reasons: selection ? [] : [...(reasons.size ? reasons : new Set<BlockReason>(["no_candidate"]))] });
  }
  return decisions;
}
