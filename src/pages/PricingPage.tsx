import React, { useState } from 'react';
import { Check, Crown, ShieldCheck, CreditCard } from 'lucide-react';
import { useApp } from '../context/AppContext';
import { billingApi } from '../lib/api';
import { formatCardNumber, isValidLuhn, digitsOnly } from '../lib/cardUtils';
import { Badge, Button, Card, Input } from '../components/ui';
import { useI18n } from '../i18n';

/** Pricing comparison & Mock Checkout page (tasks B23 & B24). */
export const PricingPage: React.FC = () => {
  const { isAuthenticated, planInfo, refreshPlan, addToast } = useApp();
  const { t } = useI18n();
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
    val === null ? t('pricing.unlimited') : val !== undefined ? `${val} / day` : fallback;

  const handleCheckout = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);
    if (!holderName.trim()) {
      setError(t('pricing.errName'));
      return;
    }
    if (!isValidLuhn(cardNumber)) {
      setError(t('pricing.errLuhn'));
      return;
    }
    if (!/^\d{2}\/\d{2,4}$/.test(expiry.trim())) {
      setError(t('pricing.errExpiry'));
      return;
    }
    if (!/^\d{3}$/.test(digitsOnly(cvc))) {
      setError(t('pricing.errCvc'));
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
        <Badge tone="teal">{t('pricing.badge')}</Badge>
        <h1 className="text-3xl font-extrabold text-white">{t('pricing.title')}</h1>
        <p className="text-sm text-zinc-400 max-w-xl mx-auto">
          {t('pricing.subtitle')}
        </p>
      </div>

      {receipt && (
        <Card className="border-teal-500/40 bg-teal-950/30">
          <div className="flex items-start gap-3">
            <ShieldCheck className="w-6 h-6 text-teal-400 shrink-0 mt-0.5" />
            <div>
              <h2 className="text-base font-semibold text-white">{t('pricing.receiptTitle')}</h2>
              <p className="text-sm text-zinc-300 mt-1">
                {t('pricing.receiptBody', { id: receipt.invoice_id, amount: receipt.amount_mock })}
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
              <h2 className="text-xl font-bold text-white">{t('pricing.freeName')}</h2>
              {isAuthenticated && !isPremium && <Badge tone="neutral">{t('pricing.currentPlan')}</Badge>}
            </div>
            <p className="text-3xl font-extrabold text-white">
              {t('pricing.freePrice')} <span className="text-xs font-normal text-zinc-400">{t('pricing.perMonth')}</span>
            </p>
            <ul className="space-y-2.5 text-sm text-zinc-300">
              <li className="flex items-center gap-2"><Check className="w-4 h-4 text-teal-400" /> {t('pricing.skips')}: {isPremium ? '10 / day' : limitText(limits?.skips, '10 / day')}</li>
              <li className="flex items-center gap-2"><Check className="w-4 h-4 text-teal-400" /> {t('pricing.refreshes')}: {isPremium ? '5 / day' : limitText(limits?.refreshes, '5 / day')}</li>
              <li className="flex items-center gap-2"><Check className="w-4 h-4 text-teal-400" /> {t('pricing.journeys')}: {isPremium ? '2 / day' : limitText(limits?.journeys, '2 / day')}</li>
              <li className="flex items-center gap-2"><Check className="w-4 h-4 text-teal-400" /> {t('pricing.playlists')}: {isPremium ? '3 / day' : limitText(limits?.playlists, '3 / day')}</li>
            </ul>
          </div>
          <Button variant="secondary" disabled className="w-full">
            {isPremium ? t('pricing.includedPremium') : t('pricing.activeDefault')}
          </Button>
        </Card>

        <Card className="border-teal-500/50 bg-zinc-900 flex flex-col justify-between space-y-6">
          <div className="space-y-4">
            <div className="flex items-center justify-between">
              <h2 className="text-xl font-bold text-white flex items-center gap-2">
                <Crown className="w-5 h-5 text-amber-400" /> {t('pricing.premiumName')}
              </h2>
              <Badge tone="teal">{isPremium ? t('pricing.currentPlan') : t('pricing.recommended')}</Badge>
            </div>
            <p className="text-3xl font-extrabold text-white">
              {t('pricing.premiumPrice')} <span className="text-xs font-normal text-zinc-400">{t('pricing.perMonthMock')}</span>
            </p>
            <ul className="space-y-2.5 text-sm text-zinc-200">
              <li className="flex items-center gap-2"><Check className="w-4 h-4 text-teal-400" /> {t('pricing.unlimitedSkips')}</li>
              <li className="flex items-center gap-2"><Check className="w-4 h-4 text-teal-400" /> {t('pricing.unlimitedRefreshes')}</li>
              <li className="flex items-center gap-2"><Check className="w-4 h-4 text-teal-400" /> {t('pricing.unlimitedJourneys')}</li>
              <li className="flex items-center gap-2"><Check className="w-4 h-4 text-teal-400" /> {t('pricing.unlimitedPlaylists')}</li>
            </ul>
          </div>
          {isPremium ? (
            <Button variant="secondary" disabled className="w-full">{t('pricing.activePremium')}</Button>
          ) : (
            <Button
              variant="primary"
              className="w-full"
              disabled={!isAuthenticated}
              onClick={() => setShowCheckout((s) => !s)}
            >
              {isAuthenticated ? (showCheckout ? t('pricing.hideCheckout') : t('pricing.upgradeBtn')) : t('pricing.signInToUpgrade')}
            </Button>
          )}
        </Card>
      </div>

      {/* Mock Checkout Form (B24) */}
      {showCheckout && isAuthenticated && !isPremium && (
        <Card className="border-amber-500/30 space-y-4">
          <div className="flex items-center gap-2">
            <CreditCard className="w-5 h-5 text-teal-400" />
            <h2 className="text-lg font-bold text-white">{t('pricing.checkoutTitle')}</h2>
          </div>
          <p className="text-xs text-amber-300 bg-amber-500/10 border border-amber-500/30 rounded-xl p-3">
            {t('pricing.checkoutNotice')}
          </p>

          <form onSubmit={handleCheckout} className="space-y-4" autoComplete="off">
            <Input
              label={t('pricing.cardHolder')}
              value={holderName}
              onChange={(e) => setHolderName(e.target.value)}
              placeholder="Fatima Khan"
              required
            />
            <Input
              label={t('pricing.cardNumber')}
              inputMode="numeric"
              value={cardNumber}
              onChange={(e) => setCardNumber(formatCardNumber(e.target.value))}
              placeholder="4242 4242 4242 4242"
              required
            />
            <div className="grid grid-cols-2 gap-4">
              <Input
                label={t('pricing.expiry')}
                value={expiry}
                onChange={(e) => setExpiry(e.target.value)}
                placeholder="12/30"
                required
              />
              <Input
                label={t('pricing.cvc')}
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
              <Button variant="secondary" onClick={() => setShowCheckout(false)}>{t('pricing.cancelBtn')}</Button>
              <Button type="submit" disabled={submitting}>
                {submitting ? t('pricing.paying') : t('pricing.payBtn')}
              </Button>
            </div>
          </form>
        </Card>
      )}

      {/* FAQ */}
      <Card className="space-y-4">
        <h2 className="text-lg font-bold text-white">{t('pricing.faqTitle')}</h2>
        <div className="grid grid-cols-1 md:grid-cols-2 gap-4 text-sm">
          <div>
            <p className="font-semibold text-zinc-100">{t('pricing.faq1Q')}</p>
            <p className="text-zinc-400 mt-1">{t('pricing.faq1A')}</p>
          </div>
          <div>
            <p className="font-semibold text-zinc-100">{t('pricing.faq2Q')}</p>
            <p className="text-zinc-400 mt-1">{t('pricing.faq2A')}</p>
          </div>
        </div>
      </Card>
    </div>
  );
};
