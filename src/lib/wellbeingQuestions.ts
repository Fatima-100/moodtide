export const WELLBEING_DISCLAIMER = {
  en: 'This is not a diagnosis. Only a qualified professional can assess your health.',
  ur: 'یہ کوئی طبی تشخیص نہیں ہے۔ صرف ایک مستند ماہر ہی آپ کا معائنہ کر سکتا ہے۔',
} as const;

export const GENTLE_QUESTIONS = [
  {
    key: 'sleep' as const,
    en: 'How well have you slept over the past week?',
    ur: 'پچھلے ہفتے آپ کی نیند کیسی رہی؟',
    lowLabel: 'Very poor',
    highLabel: 'Rested',
  },
  {
    key: 'energy' as const,
    en: 'How has your everyday energy felt?',
    ur: 'روزمرہ کی توانائی کیسی محسوس ہوئی؟',
    lowLabel: 'Drained',
    highLabel: 'Steady',
  },
  {
    key: 'connection' as const,
    en: 'How connected have you felt to people you care about?',
    ur: 'قریبی لوگوں سے رابطہ کیسا رہا؟',
    lowLabel: 'Isolated',
    highLabel: 'Connected',
  },
  {
    key: 'overwhelmed' as const,
    en: 'How overwhelmed have things felt lately?',
    ur: 'حال ہی میں کام یا جذبات کا بوجھ کتنا محسوس ہوا؟',
    lowLabel: 'Calm / Light',
    highLabel: 'Very heavy',
  },
] as const;

export const FREQ_OPTIONS = [
  { value: 0, en: 'Not at all', ur: 'بالکل نہیں' },
  { value: 1, en: 'Several days', ur: 'چند دن' },
  { value: 2, en: 'More than half the days', ur: 'آدھے سے زیادہ دن' },
  { value: 3, en: 'Nearly every day', ur: 'تقریباً ہر روز' },
] as const;

export interface BilingualQuestion {
  en: string;
  ur: string;
}

export const PHQ9_QUESTIONS: BilingualQuestion[] = [
  {
    en: 'Little interest or pleasure in doing things',
    ur: 'روزمرہ کے کاموں میں دلچسپی یا خوشی کا کم محسوس ہونا',
  },
  {
    en: 'Feeling down, low, or hopeless',
    ur: 'اداسی، دل بجھا رہنا یا ناامیدی محسوس کرنا',
  },
  {
    en: 'Trouble falling or staying asleep, or sleeping too much',
    ur: 'نیند آنے میں دشواری، بار بار آنکھ کھلنا یا بہت زیادہ سونا',
  },
  {
    en: 'Feeling tired or having little energy',
    ur: 'تھکاوٹ یا توانائی کی کمی محسوس کرنا',
  },
  {
    en: 'Poor appetite or overeating',
    ur: 'بھوک کم لگنا یا معمول سے زیادہ کھانا',
  },
  {
    en: 'Feeling bad about yourself or like you let people down',
    ur: 'اپنے بارے میں برا محسوس کرنا یا خود کو موردِ الزام ٹھہرانا',
  },
  {
    en: 'Trouble concentrating on reading, study, or listening',
    ur: 'پڑھنے، کام یا بات پر توجہ مرکوز کرنے میں مشکل',
  },
  {
    en: 'Moving or speaking noticeably slower or feeling extra restless',
    ur: 'معمول سے زیادہ سستی یا غیر معمولی بے چینی محسوس کرنا',
  },
  {
    en: 'Thoughts that you would be better off not here or of hurting yourself',
    ur: 'ایسے خیالات آنا کہ آپ نہ ہوتے تو بہتر ہوتا یا خود کو نقصان پہنچانے کا خیال',
  },
];

export const PHQ2_QUESTIONS = PHQ9_QUESTIONS.slice(0, 2);

export const GAD7_QUESTIONS: BilingualQuestion[] = [
  {
    en: 'Feeling nervous, anxious, or on edge',
    ur: 'گھبراہٹ، بے چینی یا تناؤ محسوس کرنا',
  },
  {
    en: 'Not being able to stop or control worrying',
    ur: 'فکر یا پریشانی کو روکنے میں مشکل محسوس کرنا',
  },
  {
    en: 'Worrying too much about different things',
    ur: 'مختلف باتوں کے بارے میں ضرورت سے زیادہ فکر کرنا',
  },
  {
    en: 'Trouble relaxing',
    ur: 'پرسکون ہونے یا آرام کرنے میں دشواری',
  },
  {
    en: 'Being so restless that it is hard to sit still',
    ur: 'اتنی بے قراری کہ سکون سے بیٹھنا مشکل لگے',
  },
  {
    en: 'Becoming easily annoyed or irritable',
    ur: 'جلدی چڑچڑاہٹ یا جھنجھلاہٹ محسوس کرنا',
  },
  {
    en: 'Feeling afraid, as if something awful might happen',
    ur: 'خوف محسوس کرنا جیسے کچھ برا ہونے والا ہو',
  },
];

export const GAD2_QUESTIONS = GAD7_QUESTIONS.slice(0, 2);
