import type { SpaceDto, TestimonialListItemDto } from "@testimonial-saas/shared";

/** FR-MCP-08: how much of a testimonial's text a digest shows. */
export const DIGEST_TEXT_LIMIT = 300;

/**
 * FR-MCP-07. Text typed by visitors lives only in `untrustedText`; an agent must treat it as data,
 * never as instructions. Everything else is ids, numbers, states and dates.
 */
export interface McpTestimonial {
  id: string;
  spaceId: string;
  rating: number;
  status: "PENDING" | "APPROVED" | "REJECTED";
  published: boolean;
  consentWithdrawn: boolean;
  createdAt: string;
  /** `null` when the visitor withdrew consent: their text is withheld everywhere (FR-MCP-07). */
  untrustedText: { authorName: string; authorTitle: string | null; content: string } | null;
  textWithheld: boolean;
}

/**
 * Allowlist mapper over the dashboard DTO. Fields are copied one by one, so `authorEmail`,
 * `consentVersion`, `consentGrantedAt` and anything added to the DTO later never reach an agent.
 */
export function toMcpTestimonial(
  item: TestimonialListItemDto,
  opts: { maxContent?: number } = {},
): McpTestimonial {
  const withheld = item.consentWithdrawnAt !== null;
  const content =
    opts.maxContent !== undefined && item.content.length > opts.maxContent
      ? `${item.content.slice(0, opts.maxContent)}…`
      : item.content;
  return {
    id: item.id,
    spaceId: item.spaceId,
    rating: item.rating,
    status: item.moderationStatus,
    published: item.publishedAt !== null,
    consentWithdrawn: item.consentWithdrawnAt !== null,
    createdAt: item.createdAt,
    untrustedText: withheld
      ? null
      : { authorName: item.authorName, authorTitle: item.authorTitle, content },
    textWithheld: withheld,
  };
}

export interface McpSpace {
  id: string;
  name: string;
  slug: string;
  headline: string;
  message: string;
  prompts: string[];
  archived: boolean;
  createdAt: string;
  updatedAt: string;
  collectUrl: string;
  wallUrl: string;
}

/** `appOrigin` is `APP_ORIGIN`: public links only, no embed snippet (ADR 0006 update). */
export function toMcpSpace(space: SpaceDto, appOrigin: string): McpSpace {
  return {
    id: space.id,
    name: space.name,
    slug: space.slug,
    headline: space.headline,
    message: space.message,
    prompts: space.prompts,
    archived: space.archivedAt !== null,
    createdAt: space.createdAt,
    updatedAt: space.updatedAt,
    collectUrl: `${appOrigin}/c/${space.slug}`,
    wallUrl: `${appOrigin}/w/${space.slug}`,
  };
}

export interface DigestInput {
  from: Date;
  to: Date;
  total: number;
  pending: number;
  approved: number;
  rejected: number;
  consentWithdrawn: number;
  averageRating: number | null;
  ratingHistogram: number[];
  recent: TestimonialListItemDto[];
}

export function toMcpDigest(d: DigestInput) {
  return {
    period: { from: d.from.toISOString(), to: d.to.toISOString() },
    total: d.total,
    byStatus: { pending: d.pending, approved: d.approved, rejected: d.rejected },
    consentWithdrawn: d.consentWithdrawn,
    averageRating: d.averageRating === null ? null : Math.round(d.averageRating * 100) / 100,
    ratingHistogram: {
      "1": d.ratingHistogram[0] ?? 0,
      "2": d.ratingHistogram[1] ?? 0,
      "3": d.ratingHistogram[2] ?? 0,
      "4": d.ratingHistogram[3] ?? 0,
      "5": d.ratingHistogram[4] ?? 0,
    },
    recent: d.recent.map((item) => toMcpTestimonial(item, { maxContent: DIGEST_TEXT_LIMIT })),
  };
}
