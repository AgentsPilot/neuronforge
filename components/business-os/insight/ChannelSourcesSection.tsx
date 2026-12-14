'use client';

import { useId, useMemo, useState } from 'react';
import { AlertTriangle, Mail, Link2, HelpCircle, Music2, Briefcase, Play, LayoutTemplate, Globe, UserPlus, Bot } from 'lucide-react';
import { PluginIcon } from '@/components/PluginIcon';
import { useLanguage } from '@/lib/business-os/LanguageContext';
import type { Channel } from '@/lib/business-os/channel-insights/channelFromReferrer';
import type { InboxChannelStatus } from '@/lib/business-os/leads/inboxChannel';

/**
 * Where the business's clients actually come from.
 *
 * ─────────────────────────────────────────────────────────────────────────────
 * A TREEMAP, not a bar list, for two reasons that are both about the whole.
 *
 * The question is "where do my clients come from" — a share question. A bar list
 * answers a different one: it scales each bar against the biggest channel, so it
 * says which is largest but never what fraction anything is. A treemap cell IS
 * its share of the total; there is no scale to read and no baseline to compare
 * against.
 *
 * And it has a FIXED height. The row list grew by a row per channel, so the card
 * got taller every time a channel connected — the more a business used the
 * product, the worse its dashboard fitted. A treemap redistributes into the same
 * box whether there are three channels or ten.
 *
 * What that costs: per-channel bookings and revenue no longer have a column.
 * They are in each cell's tooltip, and revenue is printed inside any cell with
 * room for it, so the channels that matter still show their money.
 *
 * Attribution needs no connected account — it comes from the referrer already
 * recorded on every lead.
 * ─────────────────────────────────────────────────────────────────────────────
 */

export interface ChannelRow {
  channel: Channel;
  leads: number;
  bookings: number;
  /** Money that actually arrived. */
  revenue: number;
  /** Money asked for, paid or not — always >= revenue. */
  billed?: number;
  leadShare: number;
  inferred: boolean;
  /** Null when the channel isn't connected — rendered as "—", never as 0. */
  reach: number | null;
  /** Connected, but the first sync hasn't produced numbers yet. */
  awaitingData?: boolean;
  /** Connected, but the platform doesn't publish reach — Meta retired it for Pages. */
  reachUnavailable?: boolean;
  /**
   * Calls and direction requests taken straight off a Google listing.
   *
   * Demand that never touched the website, so it appears in no other figure on
   * this card: not in `reach`, which is exposure, and not in `leads`, which
   * counts CRM contacts this anonymous tap never created.
   */
  offSiteActions?: number | null;
  /**
   * People who arrived through this channel, where something counted them.
   * Sent by the service all along and never declared here, so no tile could
   * show the visits beside the contacts they turned into.
   */
  visits?: number | null;
}

/** Where a visit landed. Not where it came from — that is the channel. */
export type VisitSurface = 'website' | 'landing' | 'smart_links' | 'analytics';

interface ChannelSourcesSectionProps {
  rows: ChannelRow[];
  totals: { leads: number; bookings: number; revenue: number; billed?: number };
  untracked: { leads: number; bookings: number; revenue: number; billed?: number };
  /**
   * Arrivals split by the page they landed on. A separate question from the
   * channel table above it: that says who sent them, this says where they went.
   * Absent surfaces are left out — a landing page nobody visited and no landing
   * page at all are different facts.
   */
  visits?: { total: number; bySurface: { surface: VisitSurface; visits: number }[] };
  /** Drop the card chrome when this sits inside a shared card. */
  embedded?: boolean;
  /*
   * The three below are OPTIONAL and already on the dashboard: the same values
   * `ChannelsOverviewCard` hands the connections panel. They only feed a tag's
   * status line and its one button. Omitted, a tag simply says less, so the
   * reports page and the tour scene keep working unchanged.
   */
  /** Owned surfaces, as counts. Undefined means "not told yet", never "none". */
  owned?: {
    website: number;
    landing: number;
    smartLinks: number;
    websiteDrafts: number;
    landingDrafts: number;
  };
  /** The mailbox lead channel, so the email tag can say whether it is running. */
  inboxChannel?: InboxChannelStatus | null;
  /** The dashboard's existing actions. The detail line offers at most one. */
  onAction?: (action: string) => void;
  /**
   * Which period the figures cover. Optional: the reports page and the tour
   * scene pass nothing, read 'month', and show no switch.
   */
  period?: 'month' | 'all';
  /** Given, the header shows a "This month / All" switch. */
  onPeriodChange?: (period: 'month' | 'all') => void;
}

const SURFACE_LABELS: Record<VisitSurface, Record<string, string>> = {
  website: { en: 'Website', es: 'Sitio web', he: 'אתר' },
  landing: { en: 'Landing pages', es: 'Páginas de destino', he: 'דפי נחיתה' },
  smart_links: { en: 'Smart links', es: 'Enlaces inteligentes', he: 'לינקים חכמים' },
  analytics: { en: 'Analytics', es: 'Analytics', he: 'אנליטיקס' },
};

/**
 * Real brand marks where the platform ships one (public/plugins/), so a channel
 * is recognised before its label is read. The rest fall back to a lucide glyph
 * describing the channel's nature.
 */
const CHANNEL_LOGOS: Partial<Record<Channel, string>> = {
  instagram: 'instagram',
  facebook: 'facebook',
  google: 'google-business-profile',
  whatsapp: 'whatsapp',
  linkedin: 'linkedin',
};

const CHANNEL_ICONS: Partial<Record<Channel, typeof Mail>> = {
  tiktok: Music2,
  youtube: Play,
  email: Mail,
  referral: Link2,
  inbox: Bot,
  smart_link: Link2,
  landing_page: LayoutTemplate,
  website: Globe,
  spreadsheet: Bot,
  manual: UserPlus,
  direct: HelpCircle,
  linkedin: Briefcase,
};

/**
 * Brand colour, used on the ICON ONLY — never on the bars.
 *
 * These ten used to colour the bars, and as a chart palette they fail every
 * check: TikTok is pure black (no chroma), YouTube pure red (outside the
 * lightness band), and — the one that actually hurt — Facebook #1877F2 against
 * Google #4285F4 is ΔE 4.8 for NORMAL vision, so a reader with no colour
 * deficiency at all cannot tell those two bars apart.
 *
 * Ten saturated hues cannot be made separable; that is more categories than any
 * palette supports. But the bars never needed to carry identity: every row
 * already has the channel's logo and its name. The bar's job is magnitude, which
 * is a one-hue job. So the bars are one accent, and the brand colour survives
 * where it is recognised anyway and where nothing depends on telling two of them
 * apart — behind the icon.
 *
 * TikTok and YouTube are nudged off pure black and pure red: at icon size those
 * two read as printing errors beside the others.
 */
const CHANNEL_COLORS: Record<Channel, string> = {
  instagram: '#E1306C',
  facebook: '#1877F2',
  google: '#4285F4',
  whatsapp: '#25D366',
  tiktok: '#141414',
  linkedin: '#0A66C2',
  youtube: '#E8332A',
  // Slate: a printed code has no brand of its own, and borrowing one would
  // imply a platform it did not come from.
  qr: '#64748B',
  email: '#8B5CF6',
  referral: '#64748B',
  inbox: '#4F6EF7',
  smart_link: '#0EA5E9',
  landing_page: '#8B5CF6',
  website: '#6366F1',
  spreadsheet: '#16A34A',
  manual: '#94A3B8',
  direct: '#94A3B8',
};

/**
 * Exported so the dashboard's verdict names a channel exactly as this card
 * does. A verdict saying "google" while the card beside it says "גוגל" is two
 * components disagreeing about one word.
 */
export const CHANNEL_LABELS: Record<Channel, Record<string, string>> = {
  instagram: { en: 'Instagram', es: 'Instagram', he: 'אינסטגרם' },
  facebook: { en: 'Facebook', es: 'Facebook', he: 'פייסבוק' },
  google: { en: 'Google', es: 'Google', he: 'גוגל' },
  whatsapp: { en: 'WhatsApp', es: 'WhatsApp', he: 'וואטסאפ' },
  tiktok: { en: 'TikTok', es: 'TikTok', he: 'טיקטוק' },
  linkedin: { en: 'LinkedIn', es: 'LinkedIn', he: 'לינקדאין' },
  youtube: { en: 'YouTube', es: 'YouTube', he: 'יוטיוב' },
  email: { en: 'Email', es: 'Correo', he: 'אימייל' },
  qr: { en: 'QR / print', es: 'QR / impreso', he: 'QR / דפוס' },
  inbox: { en: 'Email agent', es: 'Agente de correo', he: 'סוכן המייל' },
  smart_link: { en: 'Smart links', es: 'Enlaces inteligentes', he: 'קישורים חכמים' },
  landing_page: { en: 'Landing pages', es: 'Páginas de aterrizaje', he: 'דפי נחיתה' },
  website: { en: 'Your website', es: 'Tu sitio web', he: 'האתר שלך' },
  /* Both agents say so, with the robot: these contacts were brought in by the
     owner's agents, not by a visitor and not by hand. */
  spreadsheet: { en: 'Spreadsheet agent', es: 'Agente de hoja de cálculo', he: 'סוכן הגיליון' },
  manual: { en: 'Added by you', es: 'Añadidos por ti', he: 'נוספו על ידך' },
  referral: { en: 'Other sites', es: 'Otros sitios', he: 'אתרים אחרים' },
  direct: { en: 'Direct / unknown', es: 'Directo / desconocido', he: 'ישיר / לא ידוע' },
};

/**
 * What a TAG calls a source: what happened, in plain words.
 *
 * Separate from `CHANNEL_LABELS` on purpose. That map names a channel inside a
 * sentence (the verdict's "Most came from …", the reports table), where
 * "From email" would not read. A tag stands alone, so it can say how the
 * person came rather than which internal piece brought them: "From email",
 * not "Email agent". Anything not listed falls back to `CHANNEL_LABELS`.
 */
const TAG_LABELS: Partial<Record<Channel, Record<string, string>>> = {
  inbox: { en: 'From email', es: 'Del correo', he: 'מהמייל' },
  spreadsheet: { en: 'From your sheet', es: 'De tu hoja', he: 'מהגיליון' },
  website: { en: 'From your website', es: 'De tu sitio web', he: 'מהאתר' },
  smart_link: { en: 'From your links', es: 'De tus enlaces', he: 'מקישורים' },
  landing_page: { en: 'From landing pages', es: 'De páginas de destino', he: 'מדפי נחיתה' },
  manual: { en: 'Added by you', es: 'Añadidos por ti', he: 'הוספת בעצמך' },
  referral: { en: 'From other sites', es: 'De otros sitios', he: 'מאתרים אחרים' },
  direct: { en: 'Unknown source', es: 'Origen desconocido', he: 'מקור לא ידוע' },
};

/*
 * The chart palette that used to live here is gone with the ring.
 *
 * It existed because arcs cannot carry brand colours: three of the ten channels
 * are blue and two are grey, so Facebook against Google measured ΔE 4.8 for
 * NORMAL vision — two adjacent slices nobody could tell apart. Five validated
 * hues solved that, and forced a sixth channel to fold into a grey "Other".
 *
 * A labelled cell needs none of it. Identity rests on the name and the mark
 * beside it, so the brand colour is free to be the brand colour again, and
 * there is no five-channel ceiling to fold anything into.
 */

const COPY: Record<string, Record<string, string>> = {
  title: {
    en: 'Where your clients come from',
    es: 'De dónde vienen tus clientes',
    he: 'מאיפה מגיעים הלקוחות',
  },
  reach: { en: 'Saw you', es: 'Te vieron', he: 'נחשפו' },
  /* The taps on a listing's phone number and its directions button. "Called or
     asked the way" is accurate and too long for the tile; the phone call is the
     half that matters. */
  offSiteActions: { en: 'called you', es: 'te llamaron', he: 'התקשרו אליכם' },
  reachHelp: {
    en: 'People who saw your posts on a connected account. Not visits.',
    es: 'Personas que vieron tus publicaciones en una cuenta conectada. No son visitas.',
    he: 'אנשים שראו את הפוסטים שלך בחשבון מחובר. לא ביקורים.',
  },
  paidShort: { en: 'paid', es: 'cobrado', he: 'שולם' },
  billed: { en: 'Billed', es: 'Facturado', he: 'חויב' },
  awaitingTitle: {
    en: 'Connected. The first numbers arrive after tonight\'s sync.',
    es: 'Conectado. Los primeros números llegan tras la sincronización de esta noche.',
    he: 'מחובר. המספרים הראשונים יגיעו אחרי הסנכרון הלילה.',
  },
  unavailableTitle: {
    en: 'Facebook no longer reports how many people saw a Page, only what they did.',
    es: 'Facebook ya no informa cuántas personas vieron una página, solo lo que hicieron.',
    he: 'פייסבוק כבר לא מדווחת כמה אנשים ראו עמוד, רק מה הם עשו.',
  },
  leads: { en: 'Leads', es: 'Contactos', he: 'לידים' },
  bookings: { en: 'Bookings', es: 'Reservas', he: 'הזמנות' },
  revenue: { en: 'Revenue', es: 'Ingresos', he: 'הכנסה' },
  /* What the tiles count, said once so they are not read as visits. */
  basis: {
    en: 'Your new contacts, grouped by how each one reached you: they booked, wrote in, or one of your agents brought them in.',
    es: 'Tus contactos nuevos, agrupados según cómo llegó cada uno: reservaron, escribieron o uno de tus agentes los trajo.',
    he: 'אנשי הקשר החדשים שלך, לפי הדרך שבה כל אחד הגיע: הזמין, כתב לך, או שאחד הסוכנים שלך הביא אותו.',
  },
  /* What the visitor line counts, and why it is a different number. */
  visitsExplain: {
    en: 'Visits are people who opened your pages or links. Someone becomes a contact above only once they book or write in.',
    es: 'Las visitas son personas que abrieron tus páginas o enlaces. Solo pasan a ser contactos arriba cuando reservan o escriben.',
    he: 'ביקורים הם אנשים שפתחו את הדפים או הקישורים שלך. מישהו הופך לאיש קשר למעלה רק כשהוא מזמין או כותב לך.',
  },
  empty: {
    en: 'No leads yet in this period',
    es: 'Aún no hay contactos en este período',
    he: 'אין עדיין לידים בתקופה הזו',
  },
  emptyHint: {
    en: 'When someone reaches you, we show which channel sent them.',
    es: 'Cuando alguien te contacte, mostramos de qué canal vino.',
    he: 'כשמישהו יפנה אליך, נראה מאיזה ערוץ הוא הגיע',
  },
  untrackedNote: {
    en: "couldn't be traced to a channel. Some apps hide where a visitor came from",
    es: 'no se pudieron rastrear. Algunas apps ocultan el origen del visitante',
    he: 'לא ניתן היה לזהות מאיפה הגיעו. חלק מהאפליקציות מסתירות את המקור',
  },
  visitsTitle: {
    en: 'Where they landed',
    es: 'Dónde llegaron',
    he: 'לאן הם הגיעו',
  },
  visits: { en: 'unique visitors', es: 'visitantes únicos', he: 'מבקרים ייחודיים' },
  /* On a tile, beside its contacts: the same people before they got in touch. */
  visitsShort: { en: 'visits, no contacts yet', es: 'visitas, aún sin contactos', he: 'ביקורים, עדיין בלי אנשי קשר' },
  visitsBeside: { en: 'visits', es: 'visitas', he: 'ביקורים' },
  /* The singular, so a new account does not read "1 visits". */
  visitBeside: { en: 'visit', es: 'visita', he: 'ביקור' },
  // Someone who reads the site and later follows a booking link appears under
  // both, so the parts can add up to more than the total. Saying so is better
  // than letting the reader do the arithmetic and conclude one is wrong.
  visitsNote: {
    en: 'Counted once each. Someone who used two of these appears in both.',
    es: 'Contados una vez. Quien usó dos aparece en ambos.',
    he: 'כל אחד נספר פעם אחת. מי שהשתמש בשניים מופיע בשניהם.',
  },

  /*
   * The finding, said in words before anything is drawn.
   *
   * The card held both numbers — arrivals and leads — and never put them
   * together, so it could show 431 visitors and 1 lead without ever stating the
   * 0.23% that is the actual news. One sentence does what the ring could not.
   *
   * Three forms because Hebrew and Spanish inflect the verb: "1 הפכו" is wrong,
   * and a single template with a plural verb would be wrong on exactly the
   * account this card is most often read on — a new one, with one lead.
   */
  sayNone: {
    en: 'Of {visitors} visitors this month, nobody has got in touch yet',
    es: 'De {visitors} visitantes este mes, nadie se ha puesto en contacto aún',
    he: 'מתוך {visitors} מבקרים החודש, אף אחד עדיין לא יצר קשר',
  },
  sayOne: {
    en: 'Of {visitors} visitors this month, 1 became a lead',
    es: 'De {visitors} visitantes este mes, 1 se convirtió en contacto',
    he: 'מתוך {visitors} מבקרים החודש, אחד הפך לליד',
  },
  sayMany: {
    en: 'Of {visitors} visitors this month, {leads} became leads',
    es: 'De {visitors} visitantes este mes, {leads} se convirtieron en contactos',
    he: 'מתוך {visitors} מבקרים החודש, {leads} הפכו לידים',
  },
  /** When no visitor figure exists, the rate cannot be stated — so it is not. */
  sayLeadsOnly: {
    en: '{leads} leads in this period',
    es: '{leads} contactos en este período',
    he: '{leads} לידים בתקופה הזו',
  },
  rateTitle: {
    en: 'Visitors who became leads',
    es: 'Visitantes que se convirtieron en contactos',
    he: 'אחוז המבקרים שהפכו ללידים',
  },

  /*
   * ── THE COMPACT LAYOUT ─────────────────────────────────────────────────────
   * One header line, one row of tags, one detail line. The keys above stay:
   * `basis`, `visitsExplain` and `visitsNote` now live in tooltips, and the
   * untracked note is the "unknown source" tag's detail.
   */
  /* Beside the headline count. The figure is `totals.leads`: every new contact
     in the period, which is what the tags below add up to. */
  thisMonth: { en: 'this month', es: 'este mes', he: 'החודש' },

  /*
   * The period switch (2026-12-14). `…All` keys replace their month twin when
   * the owner picks "All": `t()` below swaps them, so no call site changes.
   */
  periodMonth: { en: 'This month', es: 'Este mes', he: 'החודש' },
  periodAll: { en: 'All', es: 'Todo', he: 'הכל' },
  periodAria: { en: 'Period', es: 'Período', he: 'תקופה' },
  thisMonthAll: { en: 'in total', es: 'en total', he: 'בסך הכל' },
  sayNoneAll: {
    en: 'Of {visitors} visitors in total, nobody has got in touch yet',
    es: 'De {visitors} visitantes en total, nadie se ha puesto en contacto aún',
    he: 'מתוך {visitors} מבקרים בסך הכל, אף אחד עדיין לא יצר קשר',
  },
  sayOneAll: {
    en: 'Of {visitors} visitors in total, 1 became a lead',
    es: 'De {visitors} visitantes en total, 1 se convirtió en contacto',
    he: 'מתוך {visitors} מבקרים בסך הכל, אחד הפך לליד',
  },
  sayManyAll: {
    en: 'Of {visitors} visitors in total, {leads} became leads',
    es: 'De {visitors} visitantes en total, {leads} se convirtieron en contactos',
    he: 'מתוך {visitors} מבקרים בסך הכל, {leads} הפכו לידים',
  },
  detailNoneAll: {
    en: 'Nobody has come this way yet.',
    es: 'Nadie ha llegado por aquí todavía.',
    he: 'אף אחד עוד לא הגיע בדרך הזו.',
  },
  detailOneAll: {
    en: '1 person has come this way so far.',
    es: '1 persona ha llegado por aquí hasta ahora.',
    he: 'אדם אחד הגיע בדרך הזו עד היום.',
  },
  detailManyAll: {
    en: '{n} people have come this way so far.',
    es: '{n} personas han llegado por aquí hasta ahora.',
    he: '{n} אנשים הגיעו בדרך הזו עד היום.',
  },
  detailManualNoneAll: {
    en: "You haven't added anyone yourself yet.",
    es: 'Todavía no has añadido a nadie tú mismo.',
    he: 'עוד לא הוספת אף אחד בעצמך.',
  },
  detailManualOneAll: {
    en: 'You have added 1 contact yourself so far.',
    es: 'Has añadido 1 contacto tú mismo hasta ahora.',
    he: 'הוספת איש קשר אחד בעצמך עד היום.',
  },
  detailManualManyAll: {
    en: 'You have added {n} contacts yourself so far.',
    es: 'Has añadido {n} contactos tú mismo hasta ahora.',
    he: 'הוספת {n} אנשי קשר בעצמך עד היום.',
  },

  /* A tag's status line. Short: it shares a small box with a name and a number. */
  statusConnected: { en: 'Connected', es: 'Conectado', he: 'מחובר' },
  statusPaused: { en: 'Paused', es: 'En pausa', he: 'מושהה' },
  statusPublished: { en: 'Published', es: 'Publicado', he: 'פורסם' },
  statusActive: { en: 'active', es: 'activos', he: 'פעילים' },
  statusAwaiting: { en: 'Waiting for data', es: 'Esperando datos', he: 'ממתין לנתונים' },
  /* The only two states loud enough to turn a tag orange. */
  warnNotPublished: { en: 'Not published', es: 'Sin publicar', he: 'לא פורסם' },
  warnDisconnected: { en: 'Disconnected', es: 'Desconectado', he: 'החיבור נותק' },

  /*
   * The detail line. Three forms where the verb inflects, for the reason the
   * `say*` keys above give: "1 הגיעו" is wrong, and a new account with one
   * contact is exactly who reads this most.
   */
  detailNone: {
    en: 'Nobody has come this way yet this month.',
    es: 'Nadie ha llegado por aquí este mes todavía.',
    he: 'אף אחד עוד לא הגיע בדרך הזו החודש.',
  },
  detailOne: {
    en: '1 new person came this way this month.',
    es: '1 persona nueva llegó por aquí este mes.',
    he: 'אדם חדש אחד הגיע בדרך הזו החודש.',
  },
  detailMany: {
    en: '{n} new people came this way this month.',
    es: '{n} personas nuevas llegaron por aquí este mes.',
    he: '{n} אנשים חדשים הגיעו בדרך הזו החודש.',
  },
  detailManualNone: {
    en: "You haven't added anyone yourself this month.",
    es: 'No has añadido a nadie tú mismo este mes.',
    he: 'לא הוספת אף אחד בעצמך החודש.',
  },
  detailManualOne: {
    en: 'You added 1 contact yourself this month.',
    es: 'Añadiste 1 contacto tú mismo este mes.',
    he: 'הוספת איש קשר אחד בעצמך החודש.',
  },
  detailManualMany: {
    en: 'You added {n} contacts yourself this month.',
    es: 'Añadiste {n} contactos tú mismo este mes.',
    he: 'הוספת {n} אנשי קשר בעצמך החודש.',
  },
  detailUntrackedOne: {
    en: "We couldn't tell where 1 person came from. Some apps hide where a visitor came from.",
    es: 'No pudimos saber de dónde vino 1 persona. Algunas apps ocultan el origen del visitante.',
    he: 'לא ניתן היה לזהות מאיפה הגיע אדם אחד. חלק מהאפליקציות מסתירות את המקור.',
  },
  detailUntrackedMany: {
    en: "We couldn't tell where {n} people came from. Some apps hide where a visitor came from.",
    es: 'No pudimos saber de dónde vinieron {n} personas. Algunas apps ocultan el origen del visitante.',
    he: 'לא ניתן היה לזהות מאיפה הגיעו {n} אנשים. חלק מהאפליקציות מסתירות את המקור.',
  },
  detailVisitsOne: {
    en: 'There was 1 visit.',
    es: 'Hubo 1 visita.',
    he: 'היה ביקור אחד.',
  },
  detailVisits: {
    en: 'There were {n} visits.',
    es: 'Hubo {n} visitas.',
    he: 'היו {n} ביקורים.',
  },
  detailCalls: {
    en: '{n} called you or asked for directions.',
    es: '{n} te llamaron o pidieron cómo llegar.',
    he: '{n} התקשרו אליכם או ביקשו הוראות הגעה.',
  },
  detailReachOne: {
    en: '1 person saw you.',
    es: '1 persona te vio.',
    he: 'אדם אחד ראה אותך.',
  },
  detailReach: {
    en: '{n} people saw you.',
    es: '{n} personas te vieron.',
    he: '{n} אנשים ראו אותך.',
  },
  /* A fact that is always true. Not "nobody can arrive through it": booking
     pages live on the same host, so a website row can carry contacts while
     the site itself is still a draft. */
  detailSiteDown: {
    en: 'Your website is written but not published yet.',
    es: 'Tu sitio web está escrito pero aún no está publicado.',
    he: 'האתר שלך כתוב אבל עוד לא פורסם.',
  },
  detailInboxDown: {
    en: 'The connection to your mailbox was lost, so new enquiries are not being filed.',
    es: 'Se perdió la conexión con tu buzón, así que las nuevas consultas no se registran.',
    he: 'החיבור לתיבת המייל נותק, אז פניות חדשות לא נקלטות.',
  },
  detailShareLinks: {
    en: 'You can share your links on WhatsApp, Instagram or in your email signature.',
    es: 'Puedes compartir tus enlaces en WhatsApp, Instagram o en la firma de tu correo.',
    he: 'אפשר לשתף את הקישורים שלך בוואטסאפ, באינסטגרם או בחתימת המייל.',
  },

  /* The detail line's one button. Each is an action the dashboard already
     handles; this card never invents a destination. */
  actPublishSite: { en: 'Publish the website', es: 'Publicar el sitio', he: 'פרסום האתר' },
  actOpenSite: { en: 'Open the website builder', es: 'Abrir el editor del sitio', he: 'לבניית האתר' },
  actFixInbox: { en: 'Fix the connection', es: 'Arreglar la conexión', he: 'תיקון החיבור' },
  actLinks: { en: 'Open your links', es: 'Abrir tus enlaces', he: 'לקישורים שלך' },
  actContacts: { en: 'Open contacts', es: 'Abrir contactos', he: 'לאנשי הקשר' },
};

/** A tag's one-line explanation and, at most, one button. */
interface TagDetail {
  text: string;
  action?: { id: string; label: string };
}

/** One source tag: a channel row, or an owned surface that cannot have one. */
interface SourceTag {
  key: string;
  channel: Channel;
  /** The channel's name as sentences use it, for the tooltip. */
  label: string;
  /** What the tag itself says: how the person came. */
  name: string;
  leads: number;
  /**
   * No number can exist for this source, so it shows "—". Only the unpublished
   * website: nobody can arrive at a page that is not live. Every tag built from
   * a service row has a real lead count and shows it, zero included.
   */
  absent: boolean;
  color: string;
  logo?: string;
  Icon?: typeof Mail;
  reach: number | null;
  offSiteActions: number | null;
  awaitingData?: boolean;
  reachUnavailable?: boolean;
  visits: number | null;
  /** A problem the data proves. Turns the tag orange. */
  warn: string | null;
  /** The small line under the name when nothing is wrong. */
  status: string;
}

export function ChannelSourcesSection({
  rows,
  totals,
  untracked,
  visits,
  embedded = false,
  owned,
  inboxChannel,
  onAction,
  period = 'month',
  onPeriodChange,
}: ChannelSourcesSectionProps) {
  const { language, isRTL } = useLanguage();
  const detailId = useId();

  /*
   * Which tag has its line open. One at a time: pressing the same tag closes
   * it, pressing another switches. Not remembered, for the reason the
   * connections toggle stopped being remembered: a line opened once weeks ago
   * must not make the dashboard taller on every load since.
   */
  const [openKey, setOpenKey] = useState<string | null>(null);

  const t = (base: string) => {
    /* "All" reads the `…All` twin of a month sentence, where one exists. */
    const key = period === 'all' && COPY[`${base}All`] ? `${base}All` : base;
    return COPY[key]?.[language] || COPY[key]?.en || key;
  };
  const channelLabel = (channel: Channel) =>
    CHANNEL_LABELS[channel]?.[language] || CHANNEL_LABELS[channel]?.en || channel;
  const tagLabel = (channel: Channel) =>
    TAG_LABELS[channel]?.[language] || TAG_LABELS[channel]?.en || channelLabel(channel);

  const locale = language === 'he' ? 'he-IL' : language === 'es' ? 'es-ES' : 'en-US';

  const formatCount = (value: number) => new Intl.NumberFormat(locale).format(value);

  /** Reach runs to five figures and has a tag's width to fit in. */
  const formatCompact = (value: number) =>
    new Intl.NumberFormat(locale, { notation: 'compact', maximumFractionDigits: 1 }).format(value);

  /*
   * Read exactly as the connections panel reads it, so the tag and the row
   * below it cannot disagree about one mailbox.
   */
  const inboxBroken = (inboxChannel?.channels ?? []).some(c =>
    c.problems.includes('mailbox_disconnected')
  );

  /*
   * A website that was written and never published.
   *
   * Only the DRAFT case is a problem. `website` here is every page on the
   * business's own host, booking pages included, so a business that chose a
   * booking link over a website has website-channel contacts and no website,
   * and that is a choice rather than a fault. A draft sitting unpublished is
   * the one case the data proves something was left undone.
   */
  const siteDraftWaiting = !!owned && owned.website === 0 && owned.websiteDrafts > 0;

  /**
   * Every channel, as one tag.
   *
   * ───────────────────────────────────────────────────────────────────────────
   * The ring is gone, and so is the split that surrounded it.
   *
   * A ring encodes share as arc, so a channel with no leads has no arc, which
   * forced the connected-but-silent channels into a strip of their own. A tag
   * has no such requirement. A channel at zero is the same kind of thing as a
   * channel at forty, it just has a different number, so both live in one row.
   *
   * The tile grid that replaced the ring is now a row of small tags, five
   * across on a desktop and two on a phone, all one height. The share and the
   * bar went with it: the number IS the answer, and a bar against the busiest
   * channel cost a line on every tile to say what the numbers already say.
   *
   * Brand colours stay on the mark only. Identity rests on the name and the
   * mark, never on the hue, so Facebook blue beside Google blue costs nothing.
   * ───────────────────────────────────────────────────────────────────────────
   */
  const tiles = useMemo<SourceTag[]>(() => {
    /*
     * The status line, from what each row already carries. Visits before reach:
     * somebody arriving says more than exposure. The off-site calls come before
     * both, at render, where they have always been read.
     */
    const statusOf = (row: ChannelRow): string => {
      if ((row.visits ?? 0) > 0) {
        return `${formatCompact(row.visits!)} ${t(row.visits === 1 ? 'visitBeside' : 'visitsBeside')}`;
      }
      if (row.reach !== null) return `${formatCompact(row.reach)} ${t('reach').toLowerCase()}`;
      if (row.awaitingData) return t('statusAwaiting');
      if (row.channel === 'website' && owned && owned.website > 0) return t('statusPublished');
      if (row.channel === 'landing_page' && owned && owned.landing > 0) {
        return `${formatCount(owned.landing)} ${t('statusActive')}`;
      }
      if (row.channel === 'smart_link' && owned && owned.smartLinks > 0) {
        return `${formatCount(owned.smartLinks)} ${t('statusActive')}`;
      }
      if (row.channel === 'inbox' && inboxChannel && inboxChannel.channels.length > 0) {
        return inboxChannel.state === 'running' ? t('statusConnected') : t('statusPaused');
      }
      return '';
    };

    const warnOf = (channel: Channel): string | null => {
      if (channel === 'website' && siteDraftWaiting) return t('warnNotPublished');
      if (channel === 'inbox' && inboxBroken) return t('warnDisconnected');
      return null;
    };

    const tags: SourceTag[] = [...rows]
      // Producing channels first and biggest first; the silent ones keep a
      // stable order behind them rather than shuffling as reach changes.
      .sort((a, b) => b.leads - a.leads)
      .map(row => ({
        key: row.channel,
        channel: row.channel,
        label: channelLabel(row.channel),
        name: tagLabel(row.channel),
        leads: row.leads,
        absent: false,
        color: CHANNEL_COLORS[row.channel],
        logo: CHANNEL_LOGOS[row.channel],
        Icon: CHANNEL_ICONS[row.channel],
        reach: row.reach,
        offSiteActions: row.offSiteActions ?? null,
        awaitingData: row.awaitingData,
        reachUnavailable: row.reachUnavailable,
        visits: row.visits ?? null,
        warn: warnOf(row.channel),
        status: statusOf(row),
      }));

    /* The written-but-unpublished site, when no row speaks for it. Without
       this the one source with something to fix is the one not on the card. */
    if (siteDraftWaiting && !rows.some(row => row.channel === 'website')) {
      tags.push({
        key: 'website',
        channel: 'website',
        label: channelLabel('website'),
        name: tagLabel('website'),
        leads: 0,
        absent: true,
        color: CHANNEL_COLORS.website,
        logo: CHANNEL_LOGOS.website,
        Icon: CHANNEL_ICONS.website,
        reach: null,
        offSiteActions: null,
        visits: null,
        warn: t('warnNotPublished'),
        status: '',
      });
    }

    return tags;
  }, [rows, language, owned, inboxChannel, siteDraftWaiting, inboxBroken]); // eslint-disable-line react-hooks/exhaustive-deps -- t, labels and formatters are derived from language

  const surfaces = visits?.bySurface ?? [];
  const surfaceLabel = (surface: VisitSurface) =>
    SURFACE_LABELS[surface]?.[language] || SURFACE_LABELS[surface]?.en || surface;

  /*
   * The visitor figure and the rate beside it.
   *
   * `visits.total` is arrivals. It no longer leads the card: it sits after the
   * headline count, with its sentence and its breakdown in the tooltip.
   */
  const visitorTotal = visits?.total ?? 0;

  /*
   * ── CONTACTS THE OWNER ADDED ARE NOT VISITORS WHO BECAME LEADS ──────────
   *
   * `totals.leads` counts every new contact, including the ones the owner
   * typed in, which never passed through a visit. Dividing that by visitors
   * read "Of 4 visitors this month, 6 became leads · 150%" on a live account:
   * four of the six had been added by hand. So the rate counts the rest, and
   * is not shown at all when it would still exceed 100%, because then the
   * visit count itself is missing arrivals and any figure would be wrong.
   */
  /*
   * Only contacts from a channel whose VISITS were counted. Dividing every
   * contact by every visit read "Of 4 visitors, 2 became leads · 50%" when the
   * 4 visits were smart-link clicks and the 2 contacts came in through the
   * website, which had no counted visits at all: two halves of the card that
   * never met. Contacts added by hand or by an agent never had a visit.
   *
   * This figure is the RATE's numerator and nothing else. It used to be the
   * headline as well ("0 leads in this period") and that is what put a 0 above
   * tags reading 1 and 1: an email lead and a spreadsheet lead have no visit.
   * The headline is `totals.leads` now, below.
   */
  const visitLeads = rows
    .filter(row => (row.visits ?? 0) > 0)
    .reduce((sum, row) => sum + row.leads, 0);
  const conversion =
    visitorTotal > 0 && visitLeads <= visitorTotal ? (visitLeads / visitorTotal) * 100 : null;

  const say = visitorTotal === 0
    ? t('sayLeadsOnly').replace('{leads}', formatCount(visitLeads))
    : (visitLeads === 0 ? t('sayNone') : visitLeads === 1 ? t('sayOne') : t('sayMany'))
        .replace('{visitors}', formatCount(visitorTotal))
        .replace('{leads}', formatCount(visitLeads));

  /** Two decimals below 1%, because 0.23% and 0.00% are not the same news. */
  const conversionText = conversion === null
    ? null
    : `${conversion >= 10 ? conversion.toFixed(0) : conversion.toFixed(conversion < 1 ? 2 : 1)}%`;

  /* Everything the visitor line used to print under the tiles, kept in its
     tooltip: the finding, where they landed, and why it is a different number. */
  const visitsTitle = [
    say,
    surfaces
      .map(({ surface, visits: count }) => `${surfaceLabel(surface)}: ${formatCount(count)}`)
      .join(' · '),
    `${t('visitsExplain')}${surfaces.length > 1 ? ` ${t('visitsNote')}` : ''}`,
  ]
    .filter(Boolean)
    .join('\n');

  /**
   * The one line under the row: what happened through this source, said as a
   * sentence, and at most one button that the dashboard already knows how to
   * handle.
   */
  const detailFor = (tag: SourceTag): TagDetail => {
    const parts: string[] = [];
    const n = tag.leads;

    if (!tag.absent) {
      if (tag.channel === 'manual') {
        parts.push(
          n === 0 ? t('detailManualNone')
            : n === 1 ? t('detailManualOne')
            : t('detailManualMany').replace('{n}', formatCount(n))
        );
      } else if (tag.channel === 'direct' && untracked.leads > 0) {
        /* The untracked note, which used to sit at the foot of the card. */
        parts.push(
          untracked.leads === 1
            ? t('detailUntrackedOne')
            : t('detailUntrackedMany').replace('{n}', formatCount(untracked.leads))
        );
      } else {
        parts.push(
          n === 0 ? t('detailNone')
            : n === 1 ? t('detailOne')
            : t('detailMany').replace('{n}', formatCount(n))
        );
      }
    }

    /* Calls are demand that never became a contact: their own sentence, never
       added to the count above. */
    if ((tag.offSiteActions ?? 0) > 0) {
      parts.push(t('detailCalls').replace('{n}', formatCount(tag.offSiteActions!)));
    }
    if ((tag.visits ?? 0) > 0) {
      parts.push(
        tag.visits === 1
          ? t('detailVisitsOne')
          : t('detailVisits').replace('{n}', formatCount(tag.visits!))
      );
    } else if (tag.reach !== null) {
      parts.push(
        tag.reach === 1
          ? t('detailReachOne')
          : t('detailReach').replace('{n}', formatCount(tag.reach))
      );
    } else if (tag.awaitingData) {
      parts.push(t('awaitingTitle'));
    } else if (tag.reachUnavailable && tag.channel === 'facebook') {
      /* Only Facebook: the sentence is about Meta retiring Page reach. The
         service marks the mailbox channel the same way for a different
         reason (an email has no reach at all), and says nothing is owed. */
      parts.push(t('unavailableTitle'));
    }

    let action: TagDetail['action'];
    if (tag.warn && tag.channel === 'website') {
      parts.push(t('detailSiteDown'));
      /* Goes to the website page, which publishes only once its owner has
         looked at it. It never publishes from here. */
      action = { id: 'publish_website', label: t('actPublishSite') };
    } else if (tag.warn && tag.channel === 'inbox') {
      parts.push(t('detailInboxDown'));
      action = { id: 'connect_inbox_channel', label: t('actFixInbox') };
    } else if (tag.channel === 'smart_link' && n === 0) {
      parts.push(t('detailShareLinks'));
      action = { id: 'create_booking_link', label: t('actLinks') };
    } else if (n > 0) {
      action = { id: 'view_funnel', label: t('actContacts') };
    }

    return { text: parts.join(' '), action: onAction ? action : undefined };
  };

  const openTile = tiles.find(tile => tile.key === openKey) ?? null;
  const detail = openTile ? detailFor(openTile) : null;
  const detailWarn = !!openTile?.warn;

  return (
    <div
      className={`flex flex-col ${embedded ? '' : 'bg-[var(--v2-surface)] border border-[var(--v2-border)] p-3.5 h-full'}`}
      style={embedded ? undefined : { borderRadius: '16px' }}
      dir={isRTL ? 'rtl' : 'ltr'}
    >
      {/* ONE header line: the question, how many came, and the visitor figure
          with its rate where one exists. What the count means, which used to
          be a paragraph under the title, is its tooltip. */}
      <div className="flex flex-wrap items-baseline gap-x-2.5 gap-y-1">
        <span
          style={{
            fontFamily: isRTL
              ? '"Heebo", system-ui, sans-serif'
              : '"Space Grotesk", system-ui, sans-serif',
            fontSize: '13.5px',
            fontWeight: 600,
            color: 'var(--v2-text-primary)',
          }}
        >
          {t('title')}
        </span>
        <span title={t('basis')} className="text-[13px] text-[var(--v2-text-secondary)]">
          <strong className="font-bold tabular-nums text-[var(--v2-text-primary)]">
            {formatCount(totals.leads)}
          </strong>{' '}
          {t('thisMonth')}
        </span>
        {visitorTotal > 0 && (
          <span title={visitsTitle} className="text-[12px] text-[var(--v2-text-muted)]">
            <span aria-hidden>· </span>
            <span className="tabular-nums">{formatCount(visitorTotal)}</span>{' '}
            {t(visitorTotal === 1 ? 'visitBeside' : 'visitsBeside')}
          </span>
        )}
        {conversionText && (
          <span
            title={t('rateTitle')}
            className="shrink-0 px-2 py-0.5 text-[11px] font-semibold tabular-nums"
            style={{
              borderRadius: '99px',
              // Amber under 2%, and this is a judgement the card is entitled
              // to make: a hundred visitors and one lead is a problem, and
              // colouring it like a success would be the card lying quietly.
              color: (conversion ?? 0) >= 2 ? '#0F8F60' : '#B45309',
              background: (conversion ?? 0) >= 2
                ? 'rgba(18, 166, 111, 0.10)'
                : 'rgba(217, 119, 6, 0.10)',
            }}
          >
            {conversionText}
          </span>
        )}
        {onPeriodChange && (
          <span
            role="group"
            aria-label={t('periodAria')}
            className="ms-auto inline-flex rounded-lg border border-[var(--v2-border)] p-0.5"
          >
            {(['month', 'all'] as const).map(p => (
              <button
                key={p}
                type="button"
                aria-pressed={period === p}
                onClick={() => {
                  setOpenKey(null);
                  onPeriodChange(p);
                }}
                className={`min-h-[32px] rounded-md px-2.5 text-[12px] font-semibold ${
                  period === p
                    ? 'bg-[var(--v2-surface-hover)] text-[var(--v2-text-primary)]'
                    : 'text-[var(--v2-text-muted)]'
                }`}
              >
                {t(p === 'month' ? 'periodMonth' : 'periodAll')}
              </button>
            ))}
          </span>
        )}
      </div>

      {tiles.length === 0 ? (
        /* Nothing to show yet. One line, not a block: an empty card should not
           be the tallest thing on the dashboard. */
        <p className="mt-2 text-[12px] leading-relaxed text-[var(--v2-text-muted)]">
          {t('emptyHint')}
        </p>
      ) : (
        <>
          {/* One row of tags: five across on a desktop, two on a phone, all
              one height. Each is a button: it opens its line below. */}
          <div className="mt-2.5 grid grid-cols-2 gap-2 md:grid-cols-5">
            {tiles.map(tile => {
              const open = openKey === tile.key;
              const warn = tile.warn !== null;

              return (
                <button
                  key={tile.key}
                  type="button"
                  onClick={() => setOpenKey(open ? null : tile.key)}
                  aria-expanded={open}
                  aria-controls={open ? detailId : undefined}
                  title={
                    tile.leads > 0
                      ? `${tile.label} · ${formatCount(tile.leads)} ${t('leads').toLowerCase()}`
                      : (tile.offSiteActions ?? 0) > 0
                        ? `${tile.label} · ${t('offSiteActions')}: ${formatCount(tile.offSiteActions!)}`
                      : tile.reach !== null
                        ? `${tile.label} · ${t('reach')}: ${formatCount(tile.reach)}`
                        : tile.awaitingData
                          ? t('awaitingTitle')
                          : tile.reachUnavailable && tile.channel === 'facebook'
                            ? t('unavailableTitle')
                            : tile.label
                  }
                  className="flex min-w-0 items-center gap-2 text-start transition-colors"
                  style={{
                    minHeight: 52,
                    padding: '6px 10px',
                    borderRadius: '10px',
                    cursor: 'pointer',
                    fontFamily: 'inherit',
                    color: 'inherit',
                    background: open
                      ? 'var(--v2-surface)'
                      : warn
                        ? 'rgba(217, 119, 6, 0.08)'
                        : 'var(--v2-bg)',
                    border: `1px solid ${
                      open ? 'var(--v2-primary)' : warn ? 'rgba(217, 119, 6, 0.55)' : 'var(--v2-border)'
                    }`,
                    // A ring rather than a thicker border, so opening a tag
                    // does not nudge its contents by a pixel.
                    boxShadow: open ? '0 0 0 1px var(--v2-primary)' : undefined,
                  }}
                >
                  <span
                    aria-hidden
                    className="grid shrink-0 place-items-center"
                    style={{ width: 26, height: 26, borderRadius: 8, background: `${tile.color}1F` }}
                  >
                    {tile.logo ? (
                      <PluginIcon pluginId={tile.logo} className="w-4 h-4" alt="" />
                    ) : tile.Icon ? (
                      <tile.Icon className="w-4 h-4" style={{ color: tile.color }} />
                    ) : (
                      <span
                        className="inline-block"
                        style={{ width: 9, height: 9, borderRadius: 3, background: tile.color }}
                      />
                    )}
                  </span>

                  <span className="flex min-w-0 flex-1 flex-col items-start gap-px">
                    <span className="max-w-full truncate text-[13px] font-semibold leading-tight text-[var(--v2-text-primary)]">
                      {tile.name}
                    </span>
                    <span
                      className="max-w-full truncate text-[11px] font-semibold leading-tight"
                      style={{ minHeight: 14, color: warn ? '#B45309' : 'var(--v2-text-muted)' }}
                    >
                      {tile.warn ? (
                        /* A lucide mark, not the ⚠ character: an emoji renders
                           in whatever the operating system likes, inside a
                           card whose marks are otherwise one family. */
                        <>
                          <AlertTriangle className="me-0.5 inline-block h-3 w-3 align-[-2px]" aria-hidden />
                          {tile.warn}
                        </>
                      ) : null}
                      {/*
                        ACTIONS BEFORE REACH, where there are any.

                        "3.4K saw you" is exposure, "38 called" is somebody
                        deciding to pick up the phone. The second is the better
                        answer to "did this channel do anything", and on a
                        listing the call often REPLACED the visit rather than
                        preceding it.
                      */}
                      {(tile.offSiteActions ?? 0) > 0 && !tile.warn
                        ? `${formatCompact(tile.offSiteActions!)} ${t('offSiteActions').toLowerCase()}`
                        : tile.warn ? null : tile.status}
                    </span>
                  </span>

                  {/* Always the lead count, never reach: one unit per tag, or
                      the tags stop being comparable. A real zero prints 0; the
                      dash is only for a source that cannot have a number. */}
                  <span
                    className="shrink-0 tabular-nums"
                    style={{
                      fontFamily: isRTL
                        ? '"Heebo", system-ui, sans-serif'
                        : '"Space Grotesk", system-ui, sans-serif',
                      fontSize: '20px',
                      fontWeight: 700,
                      lineHeight: 1.1,
                      color: tile.leads > 0 ? 'var(--v2-text-primary)' : 'var(--v2-text-muted)',
                    }}
                  >
                    {tile.absent ? '—' : formatCount(tile.leads)}
                  </span>
                </button>
              );
            })}
          </div>

          {/* The open tag's line: one sentence and at most one button. */}
          {openTile && detail && (
            <div
              id={detailId}
              aria-live="polite"
              className="mt-2 flex flex-wrap items-center gap-2.5"
              style={{
                padding: '10px 12px',
                borderRadius: '10px',
                background: detailWarn ? 'rgba(217, 119, 6, 0.08)' : 'var(--v2-bg)',
                border: `1px solid ${detailWarn ? 'rgba(217, 119, 6, 0.35)' : 'var(--v2-border)'}`,
              }}
            >
              <p className="m-0 min-w-0 flex-[1_1_240px] text-[13px] leading-normal text-[var(--v2-text-secondary)]">
                {detail.text}
              </p>
              {detail.action && (
                <button
                  type="button"
                  onClick={() => onAction?.(detail.action!.id)}
                  className="inline-flex w-full items-center justify-center whitespace-nowrap px-3.5 text-[13px] font-semibold sm:w-auto"
                  style={{
                    minHeight: 36,
                    borderRadius: '8px',
                    border: detailWarn ? 'none' : '1px solid var(--v2-border)',
                    background: detailWarn ? '#B45309' : 'var(--v2-surface)',
                    color: detailWarn ? '#FFFFFF' : 'var(--v2-text-primary)',
                    cursor: 'pointer',
                  }}
                >
                  {detail.action.label}
                </button>
              )}
            </div>
          )}
        </>
      )}
    </div>
  );
}
