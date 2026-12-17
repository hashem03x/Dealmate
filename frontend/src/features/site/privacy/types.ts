/**
 * The privacy policy as structured content, one module per language (policy.en.ts, policy.ar.ts).
 *
 * `pending` blocks are decisions DealMate (or its counsel) has not made yet. They render as a visible
 * "To be confirmed" note and the page shows a draft banner while any remain. Replace each one with
 * the confirmed wording in BOTH languages; never fill one in with a guess.
 */
export type Block =
  | { p: string }
  | { h: string }
  | { list: string[] }
  | { pending: string };

export interface PolicySection {
  id: string;
  title: string;
  blocks: Block[];
}

export interface PolicyDoc {
  title: string;
  intro: string;
  contents: string;
  effective: string;
  /** Effective date, ISO yyyy-mm-dd. null until the policy is published. */
  effectiveDate: string | null;
  effectivePending: string;
  pendingLabel: string;
  draft: { title: string; body: string };
  sections: PolicySection[];
}

/** Every undecided item in a policy, in order (used by the draft banner and the tests). */
export function pendingItems(doc: PolicyDoc): string[] {
  const items = doc.sections.flatMap((s) => s.blocks.flatMap((b) => ('pending' in b ? [b.pending] : [])));
  return doc.effectiveDate ? items : [doc.effectivePending, ...items];
}
