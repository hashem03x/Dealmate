import type { Fee, Selection } from '../types';

/** Client-side display of a member's share. The server recalculates authoritatively and returns the quote. */
export function computeShare(components: Array<{ key: string; unitAmount: number }>, selection: Selection[], fees: Fee[]) {
  const unit = new Map(components.map((c) => [c.key, c.unitAmount]));
  const items = selection.reduce((s, l) => s + (unit.get(l.componentKey) ?? 0) * l.quantity, 0);
  const feeTotal = selection.length ? fees.reduce((s, f) => s + f.amount, 0) : 0;
  return { items, fees: feeTotal, total: items + feeTotal, quantity: selection.reduce((n, l) => n + l.quantity, 0) };
}
