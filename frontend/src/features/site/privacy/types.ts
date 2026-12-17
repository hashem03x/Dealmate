/** The privacy policy as structured content, one module per language (policy.en.ts, policy.ar.ts). */
export type Block = { p: string } | { h: string } | { list: string[] };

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
  /** Effective date, ISO yyyy-mm-dd. Update it whenever the policy changes. */
  effectiveDate: string;
  sections: PolicySection[];
}
