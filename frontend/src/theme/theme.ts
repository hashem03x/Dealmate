import { alpha, createTheme } from '@mui/material/styles';

/**
 * DealMate tokens.
 *  limestone – page background (cool, slightly green neutral)
 *  ink       – text and dark UI
 *  teal      – claimed spots, primary actions, money you'll pay
 *  saffron   – things on hold / time-sensitive
 *  brick     – errors and destructive actions
 */
export const tokens = {
  limestone: '#F2F3EF',
  surface: '#FFFFFF',
  ink: '#1A2421',
  inkMuted: '#56635F',
  inkSubtle: '#7D8985',
  line: '#DCE0DA',
  lineStrong: '#C3C9C1',
  teal: '#0B6E63',
  tealDark: '#07534A',
  tealTint: '#E3F0EC',
  saffron: '#E9A23B',
  saffronDark: '#8A5A12',
  saffronTint: '#FBF0DC',
  brick: '#B4432F',
  brickTint: '#F7E4E0',
  radius: { sm: 6, md: 10, lg: 12, xl: 16 },
} as const;

const FONT = '"Readex Pro", "Segoe UI", system-ui, -apple-system, sans-serif';

/** Optional typefaces; the public website passes its own, the app keeps the defaults. */
export interface ThemeFonts {
  body: string;
  /** Headings h1–h4. Defaults to `body`. */
  display?: string;
}

/**
 * Theme factory. `direction` drives MUI's RTL support (paired with the RTL Emotion cache in
 * i18n/LocaleProvider). Arabic is a connected script, so negative letter-spacing is LTR-only.
 */
export function createAppTheme(direction: 'ltr' | 'rtl' = 'ltr', fonts: ThemeFonts = { body: FONT }) {
  const display = fonts.display ?? fonts.body;
  const track = (v: string) => (direction === 'rtl' ? 0 : v);
  // Arabic glyphs have tall ascenders/descenders and diacritics: give lines more room.
  const lh = (ltr: number, rtl: number) => (direction === 'rtl' ? rtl : ltr);
  return createTheme({
  direction,
  palette: {
    mode: 'light',
    background: { default: tokens.limestone, paper: tokens.surface },
    text: { primary: tokens.ink, secondary: tokens.inkMuted, disabled: tokens.inkSubtle },
    primary: { main: tokens.teal, dark: tokens.tealDark, light: tokens.tealTint, contrastText: '#fff' },
    secondary: { main: tokens.ink, contrastText: '#fff' },
    warning: { main: tokens.saffron, dark: tokens.saffronDark, light: tokens.saffronTint, contrastText: tokens.ink },
    error: { main: tokens.brick, light: tokens.brickTint },
    success: { main: tokens.teal },
    divider: tokens.line,
  },
  shape: { borderRadius: tokens.radius.md },
  breakpoints: { values: { xs: 0, sm: 600, md: 900, lg: 1200, xl: 1440 } },
  typography: {
    fontFamily: fonts.body,
    // Scale: 12 · 14 · 16 · 18 · 22 · 28 · 36 (≈1.25 ratio)
    h1: { fontFamily: display, fontSize: '2.25rem', fontWeight: 600, lineHeight: lh(1.15, 1.35), letterSpacing: track('-0.02em') },
    h2: { fontFamily: display, fontSize: '1.75rem', fontWeight: 600, lineHeight: lh(1.2, 1.4), letterSpacing: track('-0.015em') },
    h3: { fontFamily: display, fontSize: '1.375rem', fontWeight: 600, lineHeight: lh(1.25, 1.45), letterSpacing: track('-0.01em') },
    h4: { fontFamily: display, fontSize: '1.125rem', fontWeight: 600, lineHeight: lh(1.35, 1.5) },
    h5: { fontSize: '1rem', fontWeight: 600, lineHeight: 1.4 },
    h6: { fontSize: '0.875rem', fontWeight: 600, lineHeight: 1.4 },
    body1: { fontSize: '1rem', lineHeight: lh(1.55, 1.75) },
    body2: { fontSize: '0.875rem', lineHeight: lh(1.5, 1.7) },
    caption: { fontSize: '0.75rem', lineHeight: lh(1.4, 1.6), color: tokens.inkMuted },
    button: { textTransform: 'none', fontWeight: 600, letterSpacing: 0 },
    overline: { textTransform: 'none', letterSpacing: 0, fontWeight: 500 },
  },
  components: {
    MuiCssBaseline: {
      styleOverrides: {
        body: { backgroundColor: tokens.limestone, WebkitTapHighlightColor: 'transparent', overscrollBehaviorY: 'none' },
        // Installed app: no text-selection callouts on chrome, but content stays selectable.
        '@media (display-mode: standalone)': { 'header, nav': { WebkitUserSelect: 'none', userSelect: 'none' } },
        '.tnum': { fontVariantNumeric: 'tabular-nums' },
        ':focus-visible': { outline: `3px solid ${alpha(tokens.teal, 0.45)}`, outlineOffset: 2 },
        '@media (prefers-reduced-motion: reduce)': {
          '*, *::before, *::after': { animationDuration: '0.01ms !important', transitionDuration: '0.01ms !important' },
        },
      },
    },
    MuiButtonBase: { defaultProps: { disableRipple: false } },
    MuiButton: {
      defaultProps: { disableElevation: true },
      styleOverrides: {
        root: { borderRadius: tokens.radius.md, paddingInline: 18, minHeight: 44 },
        sizeLarge: { minHeight: 50, fontSize: '1rem', paddingInline: 22 },
        sizeSmall: { minHeight: 36, paddingInline: 12 },
        outlined: { borderColor: tokens.lineStrong, '&:hover': { borderColor: tokens.ink, background: 'transparent' } },
      },
    },
    MuiIconButton: { styleOverrides: { root: { borderRadius: tokens.radius.md, minWidth: 44, minHeight: 44 } } },
    MuiCard: {
      defaultProps: { elevation: 0 },
      styleOverrides: { root: { border: `1px solid ${tokens.line}`, borderRadius: tokens.radius.lg } },
    },
    MuiPaper: {
      defaultProps: { elevation: 0 },
      styleOverrides: { outlined: { borderColor: tokens.line }, rounded: { borderRadius: tokens.radius.lg } },
    },
    MuiDialogTitle: { styleOverrides: { root: { fontSize: '1.125rem', fontWeight: 600, paddingTop: 20 } } },
    MuiDialog: {
      styleOverrides: {
        paper: { borderRadius: tokens.radius.xl, boxShadow: '0 24px 64px rgba(26,36,33,.22)' },
      },
    },
    MuiMenu: { styleOverrides: { paper: { border: `1px solid ${tokens.line}`, boxShadow: '0 12px 32px rgba(26,36,33,.12)' } } },
    MuiOutlinedInput: {
      styleOverrides: {
        root: {
          borderRadius: tokens.radius.md,
          background: tokens.surface,
          '& .MuiOutlinedInput-notchedOutline': { borderColor: tokens.lineStrong },
        },
      },
    },
    MuiChip: {
      styleOverrides: {
        root: { borderRadius: 999, fontWeight: 500 },
        outlined: { borderColor: tokens.lineStrong },
      },
    },
    MuiTab: { styleOverrides: { root: { textTransform: 'none', fontWeight: 600, minHeight: 44 } } },
    MuiTabs: { styleOverrides: { root: { minHeight: 44 }, indicator: { height: 3, borderRadius: 3 } } },
    MuiAlert: { styleOverrides: { root: { borderRadius: tokens.radius.md, alignItems: 'flex-start' } } },
    MuiTooltip: { styleOverrides: { tooltip: { background: tokens.ink, fontSize: '0.75rem' } } },
    MuiSkeleton: { defaultProps: { animation: 'wave' }, styleOverrides: { root: { backgroundColor: '#E6E9E3' } } },
    MuiLinearProgress: { styleOverrides: { root: { borderRadius: 4 } } },
  },
});
}

export const theme = createAppTheme('ltr');
