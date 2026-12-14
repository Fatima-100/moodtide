import { Router } from 'express';
import { z } from 'zod';
import { query } from './db.js';
import { HttpError, wrap } from './util.js';
import { safetyFields, safetyResponse, supportConsent, supportPlan } from './support-routing.js';
import { generateSupportReply } from './ai-provider.js';

const schema = z.object({...safetyFields, message:z.string().trim().min(1).max(500),
  previous:z.array(z.string().trim().min(1).max(500)).max(3).default([]),
  preference:z.enum(['self','friend','professional']).default('self')}).strict();
const replies = {
  PAUSE:[
    'Would you like to pause for a moment and notice what you need right now?',
    'Thank you for sharing that. Taking one slow breath and giving yourself a quiet minute can help things settle.',
    'It is okay to take things one small step at a time. Would a brief breathing break or a calm mix feel helpful right now?',
  ],
  GROUNDING:[
    'If it feels comfortable, name three things you can see around you.',
    'Thank you for trying that. Now notice one physical sensation — like your feet on the floor or the warmth of a blanket — and take a slow breath.',
    'You are doing well staying present. Whenever you feel ready, you can rest here, try a short breathing break, or listen to a settling mix.',
  ],
  TRUSTED_PERSON:['Would you like to reach out to someone you trust? You can start with a short message.'],
  DIRECTORY:['Would you like to look through the support directory?'],
};
function pickFallbackReply(activity, turnIndex) {
  const list = replies[activity] || replies.PAUSE;
  return list[turnIndex % list.length];
}

export const chatRouter = Router();
chatRouter.post('/chat',wrap(async(req,res)=>{
  res.set('Cache-Control','no-store');
  const parsed = schema.safeParse(req.body);
  if (!parsed.success) throw new HttpError(400,'Invalid chat request');
  const d = parsed.data;
  const text = [...d.previous,d.message].join('\n');
  const safety = safetyResponse({...d,text});
  if (safety) return res.json(safety);
  if (process.env.SUPPORT_CHAT !== 'true') throw new HttpError(503,'Chat disabled');
  const consent = await supportConsent(req.user.id);
  if (!consent.adult) throw new HttpError(403,'Adult confirmation required');
  const plan = supportPlan(d.preference,consent);
  const external = consent.external && process.env.SUPPORT_EXTERNAL === 'true' && d.preference === 'self';
  const reserve = external ? Buffer.byteLength(text)+512 : 0;
  const [usage] = await query(`INSERT INTO support_usage AS s VALUES(@u,now(),1,current_date,@cost)
    ON CONFLICT(user_id) DO UPDATE SET minute_start=CASE WHEN s.minute_start <= now()-interval '1 minute' THEN now() ELSE s.minute_start END,
    requests=CASE WHEN s.minute_start > now()-interval '1 minute' THEN s.requests+1 ELSE 1 END,
    day_start=current_date,reserved_tokens=CASE WHEN s.day_start=current_date THEN s.reserved_tokens+@cost ELSE @cost END
    WHERE (s.minute_start <= now()-interval '1 minute' OR s.requests<6)
    AND (s.day_start<>current_date OR s.reserved_tokens+@cost<=24000)
    RETURNING requests,reserved_tokens`,{u:req.user.id,cost:reserve});
  if (!usage) throw new HttpError(429,'Chat budget reached');
  const aiResult = external ? await generateSupportReply({ message: d.message, previous: d.previous }) : null;
  const activity = aiResult?.activity ?? plan.actions[0];
  const reply = aiResult?.reply ?? pickFallbackReply(activity, d.previous.length);
  res.json({...plan,reply,activity_id:activity,ai_assisted:!!aiResult,
    prompt_version:'activity-v1',usage});
}));
