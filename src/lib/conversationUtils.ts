export const PROMPT_EXAMPLES = [
  'Rainy evening in Lahore',
  'Deep focus coding at 2 AM',
  'Uplifting Friday morning',
  'Calm acoustic ghazals for chai',
] as const;

export function pickQuestionText(
  q: { text_en: string; text_ur?: string | null },
  language: 'en' | 'ur'
): string {
  if (language === 'ur' && q.text_ur?.trim()) {
    return q.text_ur;
  }
  return q.text_en;
}

export function buildMoodProposalLine(mood: string, language: 'en' | 'ur'): string {
  if (language === 'ur') {
    const map: Record<string, string> = {
      happy: 'آپ کا موڈ خوشگوار اور روشن محسوس ہو رہا ہے۔ کیا یہ درست ہے؟',
      calm: 'آپ پرسکون اور ہلکے پھلکے موڈ میں لگ رہے ہیں۔ کیا یہ درست ہے؟',
      sad: 'آپ کچھ اداس یا سنجیدہ محسوس کر رہے ہیں۔ کیا یہ درست ہے؟',
      energetic: 'آپ توانائی اور جوش سے بھرپور لگ رہے ہیں۔ کیا یہ درست ہے؟',
      stressed: 'آپ تھوڑے تناؤ میں لگ رہے ہیں اور سکون چاہتے ہیں۔ کیا یہ درست ہے؟',
    };
    return map[mood] || map.calm;
  }
  const map: Record<string, string> = {
    happy: 'You seem upbeat and bright right now. Does that sound right?',
    calm: 'You seem calm and unhurried right now. Does that sound right?',
    sad: 'You seem reflective and carrying a little weight. Does that sound right?',
    energetic: 'You seem energized and ready to move. Does that sound right?',
    stressed: 'You seem tense and could use some breathing room. Does that sound right?',
  };
  return map[mood] || map.calm;
}

export function isLowConfidenceBannerNeeded(
  homeData: { current_mood?: { should_talk_it_through?: boolean; confidence?: number } } | null | undefined
): boolean {
  const cm = homeData?.current_mood;
  if (!cm) return false;
  if (cm.should_talk_it_through === true) return true;
  if (typeof cm.confidence === 'number' && cm.confidence < 0.55) return true;
  return false;
}
