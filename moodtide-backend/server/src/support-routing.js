import { Router } from 'express';
import { z } from 'zod';
import { query } from './db.js';
import { HttpError, wrap } from './util.js';
import { getSafetyResources, isSafetyTriggered } from './safety.js';

export const safetyFields = {
  safety: z.enum(['safe','unsure','unsafe']).optional(),
  country: z.string().trim().regex(/^[a-z]{2}$|^INTL$/i).optional(),
};
export function safetyResponse({ safety, text = '', country = 'INTL' }) {
  if (safety === 'unsafe' || isSafetyTriggered({text})) return getSafetyResources(country);
  if (safety === 'unsure' || /can't go on|cannot go on|wish i could disappear|better off without me|not sure i.m safe/i.test(text)) {
    return { ...getSafetyResources(country), route:'CLARIFY_SAFETY', reason_code:'UNCERTAIN_SAFETY',
      message:'Are you in immediate danger or thinking about hurting yourself right now?',
      actions:['ANSWER_SAFETY','RESOURCES','TRUSTED_PERSON'] };
  }
  return null;
}

export async function supportConsent(userId) {
  const [row] = await query(`SELECT c.*,p.age_band FROM wellbeing_consent c
    LEFT JOIN user_profile p USING(user_id) WHERE c.user_id=@u`, {u:userId});
  if (!row) throw new HttpError(403,'Wellbeing consent required');
  return { adult: row.age_18_confirmed && row.age_band !== 'under_18',
    external: row.consent_version >= 2 && row.external_processing, music: row.use_for_calmer_music };
}

export function supportPlan(preference, consent) {
  const routes = {
    professional:['PROFESSIONAL_SUPPORT','REQUESTED_PROFESSIONAL',['DIRECTORY','RESOURCES']],
    friend:['TALK_TO_FRIEND','REQUESTED_CONNECTION',['TRUSTED_PERSON','RESOURCES']],
    self:['SELF_CARE','REQUESTED_SELF_CARE',['PAUSE','GROUNDING']],
  };
  const [route,reason_code,actions] = routes[preference];
  const offer = consent.adult && consent.music;
  return { route,reason_code,safety_triggered:false, actions:offer ? [...actions,'OFFER_MUSIC'] : actions,
    ...(offer ? {proposed_goal:'settle'} : {}) };
}

const assessment = z.object({...safetyFields, text:z.string().max(500).optional(),
  preference:z.enum(['professional','friend','self']).optional(),
  daily_life_affected:z.boolean().optional(), isolated:z.boolean().optional() }).strict();
export const assessmentRouter = Router();
assessmentRouter.post('/assess',wrap(async(req,res)=>{
  res.set('Cache-Control','no-store');
  const parsed = assessment.safeParse(req.body);
  if (!parsed.success) throw new HttpError(400,'Invalid assessment');
  const d = parsed.data;
  const urgent = safetyResponse(d);
  if (urgent) return res.json(urgent);
  const consent = await supportConsent(req.user.id);
  if (!d.safety) return res.json(safetyResponse({...d,safety:'unsure'}));
  const plan = supportPlan(d.preference ?? (d.daily_life_affected ? 'professional' : d.isolated ? 'friend' : 'self'),consent);
  if (!d.preference) plan.reason_code = d.daily_life_affected ? 'REPORTED_IMPACT' : d.isolated ? 'REPORTED_ISOLATION' : 'REPORTED_SAFE';
  res.json(plan);
}));
