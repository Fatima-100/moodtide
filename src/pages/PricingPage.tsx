import React, { useState } from 'react';
import { Check, Crown, ShieldCheck, CreditCard } from 'lucide-react';
import { useApp } from '../context/AppContext';
import { billingApi } from '../lib/api';
import { formatCardNumber, isValidLuhn, digitsOnly } from '../lib/cardUtils';
import { Badge, Button, Card, Input } from '../components/ui';

/** Pricing comparison & Mock Checkout page (tasks B23 & B24). */
export const PricingPage: React.FC = () => {
  const { isAuthenticated, planInfo, refreshPlan, addToast } = useApp();
  const [showCheckout, setShowCheckout] = useState(false);
  const [holderName, setHolderName] = useState('');
  const [cardNumber, setCardNumber] = useState('');
  const [expiry, setExpiry] = useState('');
  const [cvc, setCvc] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [submitting, setSubmitting] = useState(false);
  const [receipt, setReceipt] = useState<{ invoice_id: string; amount_mock: number } | null>(null);

  const isPremium = planInfo?.plan?.plan_id === 'plan_premium';
  const limits = planInfo?.limits;

  const limitText = (val: number | null | undefined, fallback: string) =>
    val === null ? 'Unlimited' : val !== undefined ? `${val} / day` : fallback;

  const handleCheckout = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);
    if (!holderName.trim()) {
      setError('Please enter the name on the card.');
      return;
    }
    if (!isValidLuhn(cardNumber)) {
      setError('Card number failed Luhn check. Use test card 4242 4242 4242 4242.');
      return;
    }
    if (!/^\d{2}\/\d{2,4}$/.test(expiry.trim())) {
      setError('Expiry must be MM/YY (for example 12/30).');
      return;
    }
    if (!/^\d{3}$/.test(digitsOnly(cvc))) {
      setError('CVC must be 3 digits.');
      return;
    }

    setSubmitting(true);
    try {
      const res = await billingApi.checkout({
        plan_id: 'plan_premium',
        card_number: cardNumber,
        expiry: expiry.trim(),
        cvc: digitsOnly(cvc),
      });
      // Clear sensitive fields immediately; never store or log card data
      setHolderName('');
      setCardNumber('');
      setExpiry('');
      setCvc('');
      setShowCheckout(false);
      setReceipt({ invoice_id: res.invoice.invoice_id, amount_mock: res.invoice.amount_mock });
      await refreshPlan();
      addToast({ type: 'success', title: 'Upgraded to Premium', message: 'Your account now has unlimited access.' });
    } catch (err: any) {
      setCardNumber('');
      setCvc('');
      setError(err.message || 'Checkout failed.');
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <div className="max-w-5xl mx-auto px-6 py-8 space-y-8 pb-28">
      <div className="text-center space-y-2">
        <Badge tone="teal">Academic Prototype — Mock Billing</Badge>
        <h1 className="text-3xl font-extrabold text-white">Simple plans for every listener</h1>
        <p className="text-sm text-zinc-400 max-w-xl mx-auto">
          No real money is charged. Limits are loaded directly from your server plan configuration.
        </p>
      </div>

      {receipt && (
        <Card className="border-teal-500/40 bg-teal-950/30">
          <div className="flex items-start gap-3">
            <ShieldCheck className="w-6 h-6 text-teal-400 shrink-0 mt-0.5" />
            <div>
              <h2 className="text-base font-semibold text-white">Upgrade complete!</h2>
              <p className="text-sm text-zinc-300 mt-1">
                Invoice <span className="font-mono text-teal-300">{receipt.invoice_id}</span> paid ({receipt.amount_mock} mock PKR).
                Your Premium plan is now active.
              </p>
            </div>
          </div>
        </Card>
      )}

      {/* Comparison cards */}
      <div className="grid grid-cols-1 md:grid-cols-2 gap-6">
        <Card className="flex flex-col justify-between space-y-6">
          <div className="space-y-4">
            <div className="flex items-center justify-between">
              <h2 className="text-xl font-bold text-white">Free</h2>
              {isAuthenticated && !isPremium && <Badge tone="neutral">Current Plan</Badge>}
            </div>
            <p className="text-3xl font-extrabold text-white">
              PKR 0 <span className="text-xs font-normal text-zinc-400">/ month</span>
            </p>
            <ul className="space-y-2.5 text-sm text-zinc-300">
              <li className="flex items-center gap-2"><Check className="w-4 h-4 text-teal-400" /> Skips: {isPremium ? '10 / day (Free tier)' : limitText(limits?.skips, '10 / day')}</li>
              <li className="flex items-center gap-2"><Check className="w-4 h-4 text-teal-400" /> Suggestion refreshes: {isPremium ? '5 / day (Free tier)' : limitText(limits?.refreshes, '5 / day')}</li>
              <li className="flex items-center gap-2"><Check className="w-4 h-4 text-teal-400" /> Mood journeys: {isPremium ? '2 / day (Free tier)' : limitText(limits?.journeys, '2 / day')}</li>
              <li className="flex items-center gap-2"><Check className="w-4 h-4 text-teal-400" /> Playlists: {isPremium ? '3 / day (Free tier)' : limitText(limits?.playlists, '3 / day')}</li>
            </ul>
          </div>
          <Button variant="secondary" disabled className="w-full">
            {isPremium ? 'Included in Premium' : 'Active by default'}
          </Button>
        </Card>

        <Card className="border-teal-500/50 bg-zinc-900 flex flex-col justify-between space-y-6">
          <div className="space-y-4">
            <div className="flex items-center justify-between">
              <h2 className="text-xl font-bold text-white flex items-center gap-2">
                <Crown className="w-5 h-5 text-amber-400" /> Premium
              </h2>
              <Badge tone="teal">{isPremium ? 'Current Plan' : 'Recommended'}</Badge>
            </div>
            <p className="text-3xl font-extrabold text-white">
              PKR 499 <span className="text-xs font-normal text-zinc-400">/ month (mock)</span>
            </p>
            <ul className="space-y-2.5 text-sm text-zinc-200">
              <li className="flex items-center gap-2"><Check className="w-4 h-4 text-teal-400" /> Unlimited skips</li>
              <li className="flex items-center gap-2"><Check className="w-4 h-4 text-teal-400" /> Unlimited suggestion refreshes</li>
              <li className="flex items-center gap-2"><Check className="w-4 h-4 text-teal-400" /> Unlimited mood journeys</li>
              <li className="flex items-center gap-2"><Check className="w-4 h-4 text-teal-400" /> Unlimited playlists</li>
            </ul>
          </div>
          {isPremium ? (
            <Button variant="secondary" disabled className="w-full">Premium Active</Button>
          ) : (
            <Button
              variant="primary"
              className="w-full"
              disabled={!isAuthenticated}
              onClick={() => setShowCheckout((s) => !s)}
            >
              {isAuthenticated ? (showCheckout ? 'Hide Checkout' : 'Upgrade to Premium') : 'Sign in to Upgrade'}
            </Button>
          )}
        </Card>
      </div>

      {/* Mock Checkout Form (B24) */}
      {showCheckout && isAuthenticated && !isPremium && (
        <Card className="border-amber-500/30 space-y-4">
          <div className="flex items-center gap-2">
            <CreditCard className="w-5 h-5 text-teal-400" />
            <h2 className="text-lg font-bold text-white">Test Checkout (No Real Charge)</h2>
          </div>
          <p className="text-xs text-amber-300 bg-amber-500/10 border border-amber-500/30 rounded-xl p-3">
            Academic prototype notice: only documented test cards work. Use <span className="font-mono font-semibold">4242 4242 4242 4242</span> (succeeds) or <span className="font-mono">4000 0000 0000 0002</span> (declined). Card details are never stored or logged.
          </p>

          <form onSubmit={handleCheckout} className="space-y-4" autoComplete="off">
            <Input
              label="Name on card"
              value={holderName}
              onChange={(e) => setHolderName(e.target.value)}
              placeholder="Fatima Khan"
              required
            />
            <Input
              label="Test card number"
              inputMode="numeric"
              value={cardNumber}
              onChange={(e) => setCardNumber(formatCardNumber(e.target.value))}
              placeholder="4242 4242 4242 4242"
              required
            />
            <div className="grid grid-cols-2 gap-4">
              <Input
                label="Expiry (MM/YY)"
                value={expiry}
                onChange={(e) => setExpiry(e.target.value)}
                placeholder="12/30"
                required
              />
              <Input
                label="CVC"
                inputMode="numeric"
                maxLength={3}
                value={cvc}
                onChange={(e) => setCvc(digitsOnly(e.target.value).slice(0, 3))}
                placeholder="123"
                required
              />
            </div>

            {error && <p className="text-xs text-rose-400">{error}</p>}

            <div className="flex justify-end gap-2">
              <Button variant="secondary" onClick={() => setShowCheckout(false)}>Cancel</Button>
              <Button type="submit" disabled={submitting}>
                {submitting ? 'Processing...' : 'Confirm Mock Upgrade (PKR 499)'}
              </Button>
            </div>
          </form>
        </Card>
      )}

      {/* FAQ */}
      <Card className="space-y-4">
        <h2 className="text-lg font-bold text-white">Frequently Asked Questions</h2>
        <div className="grid grid-cols-1 md:grid-cols-2 gap-4 text-sm">
          <div>
            <p className="font-semibold text-zinc-100">Is this real money?</p>
            <p className="text-zinc-400 mt-1">
              No. MoodTide is an academic prototype using mock billing. Only documented test card numbers are accepted and no card data is ever saved.
            </p>
          </div>
          <div>
            <p className="font-semibold text-zinc-100">Can I cancel anytime?</p>
            <p className="text-zinc-400 mt-1">
              Yes. Open your Account page and click Cancel Premium. You keep Premium until the end of the 30-day period, then return to Free automatically.
            </p>
          </div>
        </div>
      </Card>
    </div>
  );
};
