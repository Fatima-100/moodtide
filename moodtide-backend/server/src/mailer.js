// Swappable email sender for password resets (task A54).
// Uses Resend HTTP API when RESEND_API_KEY is configured (zero extra npm dependencies),
// or logs the reset link cleanly in local development.
import { config } from './config.js';

let testHandler = null;

/** Test hook so automated tests can intercept reset tokens without network calls. */
export function setTestMailer(fn) {
  testHandler = fn;
}

export async function sendPasswordResetEmail({ to, resetUrl, token }) {
  if (testHandler) {
    await testHandler({ to, resetUrl, token });
    return { delivered: true, provider: 'test' };
  }

  const apiKey = process.env.RESEND_API_KEY;
  const from = process.env.MAIL_FROM || 'MoodTide <onboarding@resend.dev>';

  if (apiKey) {
    const res = await fetch('https://api.resend.com/emails', {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${apiKey}`,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({
        from,
        to: [to],
        subject: 'Reset your MoodTide password',
        text: `You requested a password reset for MoodTide.\n\nOpen this link within 15 minutes:\n${resetUrl}\n\nIf you did not request this, you can safely ignore this email.`,
      }),
    });
    if (!res.ok) {
      const body = await res.text().catch(() => '');
      console.error(`[mailer] Resend failed (${res.status}): ${body.slice(0, 200)}`);
      return { delivered: false, provider: 'resend' };
    }
    return { delivered: true, provider: 'resend' };
  }

  if (!config.isProduction) {
    console.log(`[mailer:dev] Password reset link for ${to}: ${resetUrl}`);
  }
  return { delivered: true, provider: 'console' };
}
