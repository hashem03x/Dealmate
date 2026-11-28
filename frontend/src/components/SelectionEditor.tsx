import { faMinus, faPlus, faXmark } from '@fortawesome/free-solid-svg-icons';
import { FontAwesomeIcon } from '@fortawesome/react-fontawesome';
import { Box, Button, Chip, IconButton, Stack, Typography } from '@mui/material';
import { useMemo, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { useFormat } from '../i18n/format';
import { tokens } from '../theme/theme';
import type { Fee, Selection, Variant } from '../types';
import { Bdi, Money } from './common';

export interface EditableComponent {
  key: string;
  title: string;
  unitAmount: number;
  variantIds: string[];
  /** Units this person can still take for this component. */
  capacity: number;
}

interface Props {
  components: EditableComponent[];
  variants: Variant[];
  value: Selection[];
  onChange: (s: Selection[]) => void;
  currency: string;
  maxPerMember: number | null;
}

export function Stepper({ value, min = 0, max, onChange, label }: { value: number; min?: number; max: number; onChange: (n: number) => void; label: string }) {
  const { t } = useTranslation();
  return (
    <Stack direction="row" sx={{ alignItems: 'center', border: `1px solid ${tokens.lineStrong}`, borderRadius: `${tokens.radius.md}px`, width: 'fit-content' }}>
      <IconButton size="small" aria-label={t('selection.fewer', { label })} disabled={value <= min} onClick={() => onChange(value - 1)}>
        <FontAwesomeIcon icon={faMinus} style={{ fontSize: 12 }} />
      </IconButton>
      <Typography className="tnum" sx={{ minWidth: 28, textAlign: 'center', fontWeight: 600 }} aria-live="polite">
        {value}
      </Typography>
      <IconButton size="small" aria-label={t('selection.more', { label })} disabled={value >= max} onClick={() => onChange(value + 1)}>
        <FontAwesomeIcon icon={faPlus} style={{ fontSize: 12 }} />
      </IconButton>
    </Stack>
  );
}

const total = (s: Selection[]) => s.reduce((n, l) => n + l.quantity, 0);
const isAvailable = (v: Variant) => v.available !== false && (v.inventory === null || v.inventory === undefined || v.inventory > 0);

function OptionPicker({ variants, onAdd, max }: { variants: Variant[]; onAdd: (variantId: string, qty: number) => void; max: number }) {
  const { t } = useTranslation();
  const dims = useMemo(() => {
    const names: string[] = [];
    for (const v of variants) for (const k of Object.keys(v.options)) if (!names.includes(k)) names.push(k);
    return names.map((n) => ({ name: n, values: [...new Set(variants.map((v) => v.options[n]).filter(Boolean))] }));
  }, [variants]);
  const [picked, setPicked] = useState<Record<string, string>>({});
  const [qty, setQty] = useState(1);

  const match = variants.find((v) => dims.every((d) => v.options[d.name] === picked[d.name]));
  const valueReachable = (dim: string, val: string) =>
    variants.some((v) => v.options[dim] === val && isAvailable(v) && dims.every((d) => d.name === dim || !picked[d.name] || v.options[d.name] === picked[d.name]));

  if (dims.length === 0) {
    return (
      <Stack direction="row" spacing={1} useFlexGap sx={{ flexWrap: 'wrap' }}>
        {variants.map((v) => (
          <Chip key={v.id} label={<Bdi>{v.title}</Bdi>} disabled={!isAvailable(v) || max < 1} onClick={() => onAdd(v.id, 1)} variant="outlined" />
        ))}
      </Stack>
    );
  }
  return (
    <Stack spacing={1.5}>
      {dims.map((d) => (
        <Box key={d.name}>
          <Typography variant="body2" color="text.secondary" sx={{ mb: 0.75 }}>
            <Bdi>{d.name}</Bdi>
            {picked[d.name] && (
              <Box component="span" sx={{ color: tokens.ink, fontWeight: 600 }}>
                {': '}
                <Bdi>{picked[d.name]}</Bdi>
              </Box>
            )}
          </Typography>
          <Stack direction="row" spacing={1} useFlexGap role="radiogroup" aria-label={d.name} sx={{ flexWrap: 'wrap' }}>
            {d.values.map((val) => {
              const on = picked[d.name] === val;
              return (
                <Chip
                  key={val}
                  label={<Bdi>{val}</Bdi>}
                  role="radio"
                  aria-checked={on}
                  disabled={!valueReachable(d.name, val)}
                  onClick={() => setPicked({ ...picked, [d.name]: on ? '' : val })}
                  color={on ? 'secondary' : 'default'}
                  variant={on ? 'filled' : 'outlined'}
                  sx={{ minWidth: 44 }}
                />
              );
            })}
          </Stack>
        </Box>
      ))}
      <Stack direction="row" spacing={1.5} sx={{ alignItems: 'center' }}>
        <Stepper value={Math.min(qty, Math.max(1, max))} min={1} max={Math.max(1, max)} onChange={setQty} label={t('common.items', { count: 2 })} />
        <Button
          variant="outlined"
          color="secondary"
          disabled={!match || !isAvailable(match) || max < 1}
          onClick={() => {
            if (!match) return;
            onAdd(match.id, Math.min(qty, max));
            setQty(1);
          }}
        >
          {match && !isAvailable(match) ? t('selection.soldOut') : t('selection.add')}
        </Button>
      </Stack>
    </Stack>
  );
}

export function SelectionEditor({ components, variants, value, onChange, currency, maxPerMember }: Props) {
  const { t } = useTranslation();
  const f = useFormat();
  const byId = useMemo(() => new Map(variants.map((v) => [v.id, v])), [variants]);
  const memberLeft = maxPerMember ? maxPerMember - total(value) : Infinity;

  const setQty = (componentKey: string, variantId: string, quantity: number) => {
    const rest = value.filter((l) => !(l.componentKey === componentKey && l.variantId === variantId));
    onChange(quantity > 0 ? [...rest, { componentKey, variantId, quantity }] : rest);
  };

  return (
    <Stack spacing={2}>
      {maxPerMember && (
        <Typography variant="body2" color="text.secondary">
          {t('selection.perPersonLimit', { items: f.items(maxPerMember) })}
        </Typography>
      )}
      {components.map((c) => {
        const lines = value.filter((l) => l.componentKey === c.key);
        const taken = total(lines);
        const left = Math.min(c.capacity - taken, memberLeft);
        const vs = c.variantIds.map((id) => byId.get(id)).filter(Boolean) as Variant[];
        const closed = c.capacity === 0 && taken === 0;
        return (
          <Box key={c.key} sx={{ border: `1px solid ${tokens.line}`, borderRadius: `${tokens.radius.lg}px`, p: 2, bgcolor: closed ? 'transparent' : 'background.paper', opacity: closed ? 0.7 : 1 }}>
            <Stack direction="row" spacing={2} sx={{ justifyContent: 'space-between', alignItems: 'baseline', mb: closed ? 0 : 1.5 }}>
              <Box sx={{ minWidth: 0 }}>
                <Typography sx={{ fontWeight: 600 }}>
                  <Bdi>{c.title}</Bdi>
                </Typography>
                <Typography variant="body2" color="text.secondary" className="tnum">
                  {c.capacity > 0 ? t('selection.spotsOpen', { spots: f.spots(c.capacity) }) : t('selection.allClaimed')}
                </Typography>
              </Box>
              <Typography color="primary.dark" sx={{ fontWeight: 600, flexShrink: 0 }}>
                {c.unitAmount === 0 ? t('common.free') : <Money amount={c.unitAmount} currency={currency} />}{' '}
                <Typography component="span" variant="body2" color="text.secondary">
                  {c.unitAmount === 0 ? t('selection.freeInBundle') : t('common.each')}
                </Typography>
              </Typography>
            </Stack>

            {closed ? null : vs.length === 1 ? (
              <Stepper value={taken} max={Math.min(c.capacity, taken + memberLeft)} onChange={(n) => setQty(c.key, vs[0].id, n)} label={c.title} />
            ) : (
              <>
                {lines.length > 0 && (
                  <Stack spacing={1} sx={{ mb: 2 }}>
                    {lines.map((l) => (
                      <Stack key={l.variantId} direction="row" spacing={1} sx={{ alignItems: 'center', justifyContent: 'space-between', bgcolor: tokens.limestone, borderRadius: `${tokens.radius.md}px`, pl: 1.5, pr: 0.5, py: 0.5 }}>
                        <Typography variant="body2" sx={{ fontWeight: 600, minWidth: 0 }}>
                          <Bdi>{byId.get(l.variantId)?.title ?? l.variantId}</Bdi>
                        </Typography>
                        <Stack direction="row" spacing={0.5} sx={{ alignItems: 'center' }}>
                          <Stepper value={l.quantity} min={1} max={l.quantity + Math.max(0, left)} onChange={(n) => setQty(c.key, l.variantId, n)} label={byId.get(l.variantId)?.title ?? ''} />
                          <IconButton aria-label={t('selection.remove')} onClick={() => setQty(c.key, l.variantId, 0)}>
                            <FontAwesomeIcon icon={faXmark} style={{ fontSize: 14 }} />
                          </IconButton>
                        </Stack>
                      </Stack>
                    ))}
                  </Stack>
                )}
                {left > 0 ? (
                  <OptionPicker variants={vs} max={left} onAdd={(variantId, qty) => setQty(c.key, variantId, (lines.find((l) => l.variantId === variantId)?.quantity ?? 0) + qty)} />
                ) : (
                  taken > 0 && (
                    <Typography variant="body2" color="text.secondary">
                      {memberLeft <= 0 ? t('selection.reachedLimit') : t('selection.tookAll')}
                    </Typography>
                  )
                )}
              </>
            )}
          </Box>
        );
      })}
    </Stack>
  );
}

export function ShareSummary({ items, fees, feeLines, currency, quantity, title }: { items: number; fees: number; feeLines: Fee[]; currency: string; quantity: number; title?: string }) {
  const { t } = useTranslation();
  const f = useFormat();
  return (
    <Box sx={{ bgcolor: tokens.tealTint, borderRadius: `${tokens.radius.lg}px`, p: 2 }}>
      <Stack direction="row" sx={{ justifyContent: 'space-between' }}>
        <Typography variant="body2">{f.items(quantity)}</Typography>
        <Typography variant="body2">
          <Money amount={items} currency={currency} />
        </Typography>
      </Stack>
      {quantity > 0 &&
        feeLines.map((fee) => (
          <Stack key={fee.code} direction="row" sx={{ justifyContent: 'space-between' }}>
            <Typography variant="body2">
              <Bdi>{fee.label}</Bdi>
            </Typography>
            <Typography variant="body2">
              <Money amount={fee.amount} currency={currency} />
            </Typography>
          </Stack>
        ))}
      <Stack direction="row" sx={{ justifyContent: 'space-between', alignItems: 'baseline', mt: 1, pt: 1, borderTop: `1px solid ${tokens.teal}33` }}>
        <Typography sx={{ fontWeight: 600 }}>{title ?? t('selection.yourShare')}</Typography>
        <Typography variant="h3" component="p" color="primary.dark">
          <Money amount={items + fees} currency={currency} />
        </Typography>
      </Stack>
    </Box>
  );
}
