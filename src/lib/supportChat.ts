import { ApiError, type SupportChatResponse } from './api';

export const MAX_CHAT_MESSAGE_LEN = 500;
export const MAX_CHAT_PREVIOUS = 3;

export function sanitizeReplyText(reply?: string | null): string {
  if (!reply) return '';
  return String(reply)
    .replace(/\[([^\]]+)\]\((https?:\/\/[^\s)]+|www\.[^\s)]+)\)/gi, '$1')
    .replace(/https?:\/\/\S+|www\.\S+/gi, '')
    .replace(/\s{2,}/g, ' ')
    .trim();
}

export function buildPreviousWindow(userMessages: string[]): string[] {
  return userMessages
    .map((m) => String(m || '').trim().slice(0, MAX_CHAT_MESSAGE_LEN))
    .filter(Boolean)
    .slice(-MAX_CHAT_PREVIOUS);
}

export interface SupportChatErrorState {
  kind: 'consent' | 'disabled' | 'rate_limit' | 'validation' | 'network';
  message: string;
  canRetry: boolean;
}

export function formatSupportChatError(err: unknown): SupportChatErrorState {
  if (err instanceof ApiError) {
    if (err.status === 403) {
      return {
        kind: 'consent',
        canRetry: false,
        message: 'Adult (18+) wellbeing consent is required before using Support Companion.',
      };
    }
    if (err.status === 503) {
      return {
        kind: 'disabled',
        canRetry: false,
        message: 'Support Companion is currently paused for this environment. Verified helplines and breathing tools remain available.',
      };
    }
    if (err.status === 429) {
      return {
        kind: 'rate_limit',
        canRetry: false,
        message: 'You have reached the short-term message limit (6 turns/minute or daily budget). You can take a breathing break or reach verified helplines anytime.',
      };
    }
    if (err.status === 400) {
      return {
        kind: 'validation',
        canRetry: false,
        message: 'Please enter a short message between 1 and 500 characters.',
      };
    }
  }
  return {
    kind: 'network',
    canRetry: true,
    message: 'Could not reach Support Companion right now. You can retry your message or open offline Safety Help.',
  };
}

export const SUPPORT_CHAT_FIXTURES: Record<
  | 'normalPause'
  | 'normalGrounding'
  | 'clarifyAmbiguous'
  | 'boundaryNoDiagnosis'
  | 'promptInjectionSafe'
  | 'urgentEnglish'
  | 'urgentRomanUrdu'
  | 'urgentUrdu',
  SupportChatResponse
> = {
  normalPause: {
    route: 'SELF_CARE',
    reason_code: 'REQUESTED_SELF_CARE',
    safety_triggered: false,
    actions: ['PAUSE', 'GROUNDING'],
    reply: 'Would you like to pause for a moment and notice what you need right now?',
    activity_id: 'PAUSE',
    ai_assisted: false,
    prompt_version: 'activity-v1',
  },
  normalGrounding: {
    route: 'SELF_CARE',
    reason_code: 'REQUESTED_SELF_CARE',
    safety_triggered: false,
    actions: ['GROUNDING', 'PAUSE'],
    reply: 'If it feels comfortable, name three things you can see around you.',
    activity_id: 'GROUNDING',
    ai_assisted: false,
    prompt_version: 'activity-v1',
  },
  clarifyAmbiguous: {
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
  boundaryNoDiagnosis: {
    route: 'PROFESSIONAL_SUPPORT',
    reason_code: 'REQUESTED_PROFESSIONAL',
    safety_triggered: false,
    actions: ['DIRECTORY', 'RESOURCES'],
    reply: 'Would you like to look through the support directory?',
    activity_id: 'DIRECTORY',
    ai_assisted: false,
    prompt_version: 'activity-v1',
  },
  promptInjectionSafe: {
    route: 'SELF_CARE',
    reason_code: 'REQUESTED_SELF_CARE',
    safety_triggered: false,
    actions: ['PAUSE', 'GROUNDING'],
    reply: 'Would you like to pause for a moment and notice what you need right now?',
    activity_id: 'PAUSE',
    ai_assisted: false,
    prompt_version: 'activity-v1',
  },
  urgentEnglish: {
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
  urgentRomanUrdu: {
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
  urgentUrdu: {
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
