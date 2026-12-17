import type { PolicyDoc } from './types';

/**
 * Written from what the website shows and what the code does (reviewed 17 Dec 2026). Facts that
 * neither can establish are `pending`. Keep policy.ar.ts in step: same sections, same order.
 */
const policy: PolicyDoc = {
  title: 'Privacy Policy',
  intro:
    'This policy explains what personal data DealMate collects, why we use it, who we share it with and what you can do about it. It covers shoppers, merchants and their connected stores, and people who send us their details through a DealMate form on Facebook or Instagram.',
  contents: 'Contents',
  effective: 'Effective date',
  effectiveDate: null,
  effectivePending: 'The date this policy takes effect.',
  pendingLabel: 'To be confirmed',
  draft: {
    title: 'Draft under review',
    body: 'This policy is not in effect yet. The items marked “To be confirmed” are still being decided and will be completed before it is published.',
  },
  sections: [
    {
      id: 'who',
      title: 'Who we are',
      blocks: [
        { p: 'DealMate is a group-buying service for online stores in Egypt, available at dealmate-eg.com and as an installable web app. In this policy, “DealMate”, “we” and “us” mean the company that runs it.' },
        { pending: 'The company’s legal name, commercial registration number and registered address.' },
        { p: 'For privacy questions and requests, email dealmateeg@gmail.com.' },
        { pending: 'Whether DealMate has a data protection officer.' },
      ],
    },
    {
      id: 'collect',
      title: 'Data we collect',
      blocks: [
        { h: 'Shoppers' },
        {
          list: [
            'Account details: your full name, email address and password, and your mobile number if you add it. We never store your password itself, only a one-way hash of it.',
            'Profile: your preferred language and, if you upload one, a profile photo.',
            'Groups: the groups you start or join, the product options you pick (such as size and colour), quantities, any note you add, and the product links you paste to start a group. For Pre-Launch Groups we also record whether you accept or decline the final offer.',
            'Delivery addresses: the addresses you save (recipient name, phone number, address, building, floor, apartment, landmark and delivery notes). Starting or joining a partner store group needs a delivery address, and a copy of the address you choose is kept with your place in that group.',
            'Notifications: your notifications inside DealMate. If you turn on browser notifications, we also store the subscription your browser gives us and your browser type.',
          ],
        },
        { p: 'Checkout is not open yet, so DealMate does not collect card or other payment details. Before it opens, we will update this policy and name our payment provider.' },
        { h: 'Merchants' },
        {
          list: [
            'Sign-up details: full name, business email, phone number, password, store name, platform (Shopify or WooCommerce), store website, country, and your confirmation that you are authorised to manage the store.',
            'Details you add later in the merchant dashboard: a store description, and a public contact email and phone number that are shown on your store’s DealMate page.',
          ],
        },
        { h: 'Connected stores' },
        {
          list: [
            'Catalogue and offers: products, variants, prices, stock and bundle offers, read through the DealMate Shopify app or the DealMate for WooCommerce plugin, and the store’s domain, used to confirm who owns it.',
            'Connection credentials, which we store encrypted.',
            'The Shopify app asks for permission to read products, inventory, discounts and metaobjects, to create metaobject definitions, draft orders and orders, to read orders and fulfilments, and to set payment terms. DealMate uses its order access only for the orders it creates for its own group members. Shopify also tells DealMate about updates to the store’s orders and fulfilments; from those messages we keep only order identifiers and statuses, not customer details.',
            'The WooCommerce plugin creates orders only for DealMate group members, and its messages to DealMate carry order identifiers, not customer details.',
          ],
        },
        { h: 'People who fill in a DealMate form on Facebook or Instagram' },
        { p: 'We may use lead forms on Facebook and Instagram to hear from store owners who want to join DealMate. A form can ask for:' },
        {
          list: [
            'your full name and phone number;',
            'your business or brand name;',
            'your store’s website address;',
            'your e-commerce platform (Shopify, WooCommerce, another platform, or no online store yet);',
            'your business category;',
            'whether you own the business or make decisions for it;',
            'your email address, if you choose to give it.',
          ],
        },
        { p: 'Meta may fill in some answers from your Facebook or Instagram profile before you send the form. When you send it, Meta passes your answers to us together with the lead, ad and form identifiers and the time you submitted it.' },
        { h: 'Collected automatically' },
        {
          list: [
            'Server logs: each request to the DealMate API is logged with your IP address, browser type, the address requested and the time. Passwords, cookies and sign-in tokens are removed from logs.',
            'Abuse protection: to limit repeated requests, we count requests per IP address or per account. These counters are deleted automatically within minutes.',
            'Sign-in sessions: when you sign in, we keep a hashed copy of your session token and your browser type, so you can stay signed in and we can detect stolen sessions.',
            'Activity records: we record important actions, such as a merchant registering or a group changing status, together with the account that took them, to keep a reliable history and investigate problems.',
          ],
        },
      ],
    },
    {
      id: 'sources',
      title: 'How we collect it',
      blocks: [
        {
          list: [
            'From you, when you fill in DealMate forms or use the app.',
            'From your store, when you connect it through Shopify or WooCommerce.',
            'From Meta, when you send a DealMate lead form on Facebook or Instagram.',
            'From your browser, automatically, as described above.',
            'From public web pages: when a shopper pastes a product link from a store that isn’t a DealMate partner, DealMate may read that public page to suggest the product’s name, image and price.',
          ],
        },
      ],
    },
    {
      id: 'use',
      title: 'Why we use it',
      blocks: [
        {
          list: [
            'To create your account, sign you in, verify your email address and let you reset your password.',
            'To run groups: show their progress, hold your spot for a few minutes while you confirm, and notify you about changes.',
            'To count interest in Pre-Launch Groups and show stores how much interest their products have, in totals that don’t identify anyone, so we can invite them to become partners.',
            'Once checkout opens, to send each member’s order to the store.',
            'To register merchants, confirm that they control their store, and run the store connection.',
            'To contact people who send us a lead form about joining DealMate as a merchant.',
            'To keep DealMate secure and prevent abuse.',
            'To meet our legal obligations.',
          ],
        },
        { pending: 'The legal basis for each of these uses under Egypt’s Personal Data Protection Law.' },
        { pending: 'How we follow up lead form submissions (phone call, WhatsApp, SMS or email), and where lead data is kept after we receive it from Meta.' },
        { p: 'DealMate connects only Shopify and WooCommerce stores today. If you tell us you use another platform or don’t have an online store yet, we still contact you to work out a solution together.' },
      ],
    },
    {
      id: 'share',
      title: 'Who we share it with',
      blocks: [
        {
          list: [
            'Other group members see your first name and the first letter of your last name, and your profile photo if you added one.',
            'Stores. Today a store’s dashboard shows group progress and the options members picked, without customers’ names or addresses. For Pre-Launch Groups, stores see only totals that don’t identify anyone. Once checkout opens, each member’s order will be created in the store as a normal order with the member’s name, phone number, email address and delivery address, so the store can ship it. The store then handles that data under its own privacy policy.',
            'Shopify and WooCommerce, which carry the connection between DealMate and each store.',
            'Meta, which runs our lead forms on Facebook and Instagram under its own privacy policy.',
            'Service providers that run DealMate for us: Vercel hosts the website and the API, and MongoDB Atlas hosts our database. Google Fonts serves the website’s fonts, so Google receives your IP address when your browser loads them.',
            'If you turn on browser notifications, they travel through your browser maker’s push service (for example Google, Mozilla, Apple or Microsoft). A notification contains only a short general message and a link, never your group or order details.',
            'Authorities, when the law requires it.',
          ],
        },
        { pending: 'The provider we use to send account emails, such as email verification and password reset messages.' },
      ],
    },
    {
      id: 'transfers',
      title: 'Transfers outside Egypt',
      blocks: [
        { p: 'Some of the providers above, including Meta, Google and Vercel, are international companies that may process data outside Egypt.' },
        { p: 'Our servers and database are located in Frankfurt, Germany, so the personal data we hold is stored outside Egypt.' },
        { pending: 'DealMate’s licence and cross-border transfer permit status with Egypt’s Personal Data Protection Center.' },
      ],
    },
    {
      id: 'retention',
      title: 'How long we keep it',
      blocks: [
        { p: 'We keep your account details, and the groups you start or join, for as long as your account exists. This applies to both shopper and merchant accounts.' },
        { p: 'Some data is deleted or removed automatically:' },
        {
          list: [
            'Sign-in sessions end after 30 days, and their records are deleted then.',
            'Abuse-protection counters are deleted within minutes.',
            'When you delete a saved address, it is removed from your address book and can’t be used again, but the record is kept, and a copy stays with any group you already joined with it.',
            'When a store asks us through Shopify to erase a customer’s data, we remove that customer’s name, contact details and address from the orders DealMate sent to that store. Amounts, items and order references are kept for accounting.',
          ],
        },
        { pending: 'How long we keep lead form submissions that don’t lead to a partnership, and server logs.' },
      ],
    },
    {
      id: 'security',
      title: 'How we protect it',
      blocks: [
        {
          list: [
            'Connections to DealMate use HTTPS.',
            'Passwords are stored as scrypt hashes, a one-way method. We never store the password itself.',
            'Sign-in tokens are short-lived, the sign-in cookie can’t be read by page scripts, and a reused session token ends the whole session.',
            'Store connection credentials are encrypted (AES-256-GCM).',
            'Requests are rate-limited, and passwords, cookies and tokens are removed from logs.',
            'Access is checked on every request: for example, you can only see your own addresses and orders.',
          ],
        },
        { p: 'No system is completely secure. If a breach affects your personal data, we will notify you and the authorities as the law requires.' },
      ],
    },
    {
      id: 'rights',
      title: 'Your rights',
      blocks: [
        { p: 'Under Egypt’s Personal Data Protection Law (Law No. 151 of 2020), you have the right to:' },
        {
          list: [
            'know what personal data we hold about you, and get a copy of it;',
            'have it corrected, completed or updated;',
            'have it erased;',
            'withdraw consent you gave us;',
            'limit how it is processed;',
            'object to processing, or its results, where it conflicts with your rights;',
            'be told about a breach that affects your data.',
          ],
        },
        { p: 'In DealMate you can already edit your name, phone number, language and photo in your profile, manage your saved addresses, leave a group while it is still open, and turn browser notifications on or off. There is no self-service way yet to delete your account or download your data: email us to do either.' },
        { p: 'Send requests to dealmateeg@gmail.com.' },
        { pending: 'How quickly we respond to requests.' },
        { p: 'You can also complain to Egypt’s Personal Data Protection Center.' },
      ],
    },
    {
      id: 'cookies',
      title: 'Cookies and browser storage',
      blocks: [
        { p: 'DealMate uses one cookie: the sign-in cookie, which keeps you signed in for up to 30 days. Page scripts can’t read it, and your browser sends it only to DealMate’s sign-in service.' },
        { p: 'We also save a few settings in your browser’s local storage: your language, a note that you are signed in, the store a merchant last selected, and when you dismissed the prompt to install the app.' },
        { p: 'DealMate uses no analytics, advertising or tracking tools, including the Meta Pixel. If that changes, we will update this policy first.' },
      ],
    },
    {
      id: 'children',
      title: 'Children',
      blocks: [{ p: 'DealMate does not set a minimum age for creating an account.' }],
    },
    {
      id: 'marketing',
      title: 'Marketing messages',
      blocks: [
        { p: 'DealMate doesn’t send marketing messages today. The notifications you receive are about your account, your groups and your orders.' },
        { pending: 'Whether we will send marketing messages to users or to people who send us a lead form, and how to opt out.' },
      ],
    },
    {
      id: 'changes',
      title: 'Changes to this policy',
      blocks: [
        { p: 'When we change this policy, we will publish the new version on this page and update the effective date. If a change significantly affects how we use your data, we will also tell you in DealMate before it takes effect.' },
      ],
    },
    {
      id: 'languages',
      title: 'Languages',
      blocks: [
        { p: 'This policy is available in Arabic and English.' },
        { p: 'Both versions have equal standing.' },
      ],
    },
  ],
};

export default policy;
