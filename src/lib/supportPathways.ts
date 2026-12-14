import type { WellbeingAssessResponse, SupportRoute } from './api';
import { WELLBEING_DISCLAIMER } from './wellbeingQuestions';

export interface PathwayPresentation {
  title: string;
  subtitle: string;
  badge: string;
  urgent: boolean;
  dismissible: boolean;
  disclaimer: string;
}

export function isUrgentPathway(route?: SupportRoute | null): boolean {
  return route === 'URGENT_SUPPORT' || route === 'CLARIFY_SAFETY';
}

export function describeSupportPathway(
  res: WellbeingAssessResponse,
  lang: 'en' | 'ur' = 'en',
): PathwayPresentation {
  const disclaimer = res.disclaimer || WELLBEING_DISCLAIMER[lang];

  switch (res.route) {
    case 'URGENT_SUPPORT':
      return {
        title: lang === 'ur' ? 'فوری سہارا اور ہیلپ لائنز' : 'Immediate Support & Verified Helplines',
        subtitle:
          res.message ||
          (lang === 'ur'
            ? 'آپ اکیلے نہیں ہیں۔ براہِ کرم ابھی کسی قابلِ اعتماد فرد یا مقامی ہیلپ لائن سے رابطہ کریں۔'
            : 'You do not have to carry this alone. Please reach out to someone you trust or a local helpline right now.'),
        badge: lang === 'ur' ? 'فوری مدد' : 'Urgent support',
        urgent: true,
        dismissible: false,
        disclaimer,
      };
    case 'CLARIFY_SAFETY':
      return {
        title: lang === 'ur' ? 'حفاظت کی تصدیق' : 'Quick Safety Check',
        subtitle:
          res.message ||
          (lang === 'ur'
            ? 'کیا آپ اس وقت کسی فوری خطرے میں ہیں یا خود کو نقصان پہنچانے کے بارے میں سوچ رہے ہیں؟'
            : 'Are you in immediate danger or thinking about hurting yourself right now?'),
        badge: lang === 'ur' ? 'تصدیق درکار ہے' : 'Safety follow-up',
        urgent: true,
        dismissible: false,
        disclaimer,
      };
    case 'TALK_TO_FRIEND':
      return {
        title: lang === 'ur' ? 'کسی قابلِ اعتماد فرد سے بات کریں' : 'Reach Out to Someone You Trust',
        subtitle:
          lang === 'ur'
            ? 'ایک مختصر پیغام یا کال کسی قریبی دوست یا گھر کے فرد کے ساتھ بوجھ بانٹنے میں مدد دے سکتی ہے۔'
            : 'Sharing how your day feels with a trusted friend or family member can help lighten the moment.',
        badge: lang === 'ur' ? 'رابطہ' : 'Trusted connection',
        urgent: false,
        dismissible: true,
        disclaimer,
      };
    case 'PROFESSIONAL_SUPPORT':
      return {
        title: lang === 'ur' ? 'مستند پیشہ ورانہ معاونت' : 'Explore Professional Support',
        subtitle:
          lang === 'ur'
            ? 'اگر حالیہ دن روزمرہ زندگی پر اثر انداز ہو رہے ہیں تو کسی کاؤنسلر یا ماہر سے بات کرنا مددگار ہو سکتا ہے۔'
            : 'When things feel heavy for everyday routines, browsing verified counsellors or support lines can be a steady step.',
        badge: lang === 'ur' ? 'پیشہ ورانہ مدد' : 'Professional directory',
        urgent: false,
        dismissible: true,
        disclaimer,
      };
    case 'SELF_CARE':
    default:
      return {
        title: lang === 'ur' ? 'پرسکون سانس اور وقفہ' : 'Gentle Self-Care & Grounding',
        subtitle:
          lang === 'ur'
            ? 'دو منٹ کی پرسکون سانس یا خاموش وقفہ ذہن کو ٹھہرنے میں مدد دے سکتا ہے۔'
            : 'A two-minute breathing pause or quiet rest can help things settle at your own pace.',
        badge: lang === 'ur' ? 'ذاتی دیکھ بھال' : 'Self-care',
        urgent: false,
        dismissible: true,
        disclaimer,
      };
  }
}

export const WELLBEING_PATHWAY_FIXTURES: Record<SupportRoute, WellbeingAssessResponse> = {
  SELF_CARE: {
    route: 'SELF_CARE',
    reason_code: 'REQUESTED_SELF_CARE',
    safety_triggered: false,
    actions: ['PAUSE', 'GROUNDING'],
  },
  TALK_TO_FRIEND: {
    route: 'TALK_TO_FRIEND',
    reason_code: 'REQUESTED_CONNECTION',
    safety_triggered: false,
    actions: ['TRUSTED_PERSON', 'RESOURCES'],
  },
  PROFESSIONAL_SUPPORT: {
    route: 'PROFESSIONAL_SUPPORT',
    reason_code: 'REQUESTED_PROFESSIONAL',
    safety_triggered: false,
    actions: ['DIRECTORY', 'RESOURCES'],
  },
  CLARIFY_SAFETY: {
    route: 'CLARIFY_SAFETY',
    reason_code: 'UNCERTAIN_SAFETY',
    safety_triggered: true,
    actions: ['ANSWER_SAFETY', 'RESOURCES', 'TRUSTED_PERSON'],
    country: 'PK',
    resource_version: '2026-12-12.2',
    emergency_number: '1122',
    message: 'Are you in immediate danger or thinking about hurting yourself right now?',
    disclaimer: 'This app is not a medical service. If you are in immediate danger, please call your local emergency number.',
  },
  URGENT_SUPPORT: {
    route: 'URGENT_SUPPORT',
    reason_code: 'SAFETY_SIGNAL',
    safety_triggered: true,
    actions: ['EMERGENCY', 'TRUSTED_PERSON', 'RESOURCES'],
    country: 'PK',
    resource_version: '2026-12-12.2',
    country_name: 'Pakistan',
    emergency_number: '1122',
    message: 'You do not have to carry this alone. Please reach out to someone you trust or a local helpline right now.',
    disclaimer: 'This app is not a medical service. If you are in immediate danger, please call your local emergency number.',
  },
};
