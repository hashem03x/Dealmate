/**
 * Search/social metadata for the public website, shared by the runtime (`usePageMeta`) and the build
 * (vite.config.ts writes a static HTML file per page so link previews work without JavaScript).
 * Plain data only: this file is also loaded by the Vite config.
 */
export type SitePage = 'home' | 'merchants' | 'how' | 'privacy';
export type SiteLang = 'ar' | 'en';

export const DEFAULT_SITE_URL = 'https://www.dealmate-eg.com';

export interface PageMeta {
  path: string;
  image: string;
  title: Record<SiteLang, string>;
  description: Record<SiteLang, string>;
}

export const SITE_META: Record<SitePage, PageMeta> = {
  home: {
    path: '/',
    image: '/site/og-home.png',
    title: {
      ar: 'DealMate | اتجمعوا، اختاروا، ووفروا',
      en: 'DealMate | Better deals, shared together',
    },
    description: {
      ar: 'لقيت عرض حلو بس مش محتاج كل الكمية؟ اتجمع مع ناس تانية على نفس العرض، وكل واحد يختار المنتج والمقاس واللون والكمية اللي محتاجها.',
      en: 'Join other shoppers to unlock better deals on Egyptian online stores. Choose exactly what you need, share the offer, and save together.',
    },
  },
  merchants: {
    path: '/merchants',
    image: '/site/og-merchants.png',
    title: {
      ar: 'DealMate للتجار | خلّي عروض متجرك توصل لعملاء أكتر',
      en: 'DealMate for merchants | More opportunities for your store offers',
    },
    description: {
      ar: 'اربط متجرك على Shopify أو WooCommerce، وخلّي العملاء يتجمعوا على عروضك وكل واحد يختار اللي محتاجه. أول شهر مجاناً.',
      en: 'Connect your Shopify or WooCommerce store and let shoppers team up on your bundle offers, each choosing what they need. Your first month is free.',
    },
  },
  how: {
    path: '/how-it-works',
    image: '/site/og-home.png',
    title: {
      ar: 'الشراء الجماعي على DealMate بيشتغل إزاي',
      en: 'How group buying works on DealMate',
    },
    description: {
      ar: 'من أول ما تلاقي العرض لحد ما الجروب يكمل: إزاي تعمل جروب أو تنضم لواحد، تختار مقاسك ولونك، وإيه الفرق بين المتاجر الشريكة وجروبات ما قبل الإطلاق.',
      en: 'From finding an offer to filling the group: how to start or join a group, pick your own size and colour, and how partner stores differ from Pre-Launch Groups.',
    },
  },
  privacy: {
    path: '/privacy',
    image: '/site/og-home.png',
    title: {
      ar: 'سياسة الخصوصية | DealMate',
      en: 'Privacy Policy | DealMate',
    },
    description: {
      ar: 'البيانات التي يجمعها DealMate من المتسوقين والتجار والمتاجر المربوطة، ولماذا نستخدمها، ومع من نشاركها، وحقوقك وفق قانون حماية البيانات الشخصية المصري.',
      en: 'What personal data DealMate collects from shoppers, merchants and connected stores, why we use it, who we share it with, and your rights under Egypt’s data protection law.',
    },
  },
};

/** Paths listed in the sitemap, in priority order. */
export const SITEMAP_PATHS = ['/', '/merchants', '/how-it-works', '/discover', '/merchant/register', '/register', '/privacy'];

/** Language-specific address of a page: Arabic is the default at the clean URL. */
export const localizedUrl = (site: string, path: string, lang: SiteLang) => `${site}${path}${lang === 'en' ? '?lang=en' : ''}`;
