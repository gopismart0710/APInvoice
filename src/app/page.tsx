'use client';

import { useState, useEffect } from 'react';
import { useRouter } from 'next/navigation';
import { useApp } from '@/context/AppContext';
import { User } from '@/lib/types';

const GST_PLANS = [
  {
    id: 'basic',
    label: 'Basic',
    target: 'Micro & Individuals consultants',
    price: '₹999',
    period: '/month',
    featured: false,
    features: ['Up to 20 B2B invoices / Month', 'AI invoice extraction', 'GSTR-1 & GSTR-3B filing', 'On call Support'],
  },
  {
    id: 'professional',
    label: 'Professional',
    target: 'For growing businesses with higher volume',
    price: '₹1,999',
    period: '/month',
    featured: true,
    badge: 'Most Popular',
    features: ['Up to 100 B2B invoices / Month', 'AI extraction + GSTR-2B reconciliation', 'Dedicated Expert Support', 'WhatsApp alerts', 'Deadline reminders'],
  },
  {
    id: 'qrmp',
    label: 'QRMP (Quarterly Return Monthly Payment)',
    target: 'Unlimited volume, dedicated accountant',
    price: '₹2,499',
    period: '/Quarter',
    featured: false,
    features: ['250 invoices', 'GSTR-1 & GSTR-3B', 'ITC Reconciliation'],
  },
];

const ACCOUNTANT_PLANS = [
  {
    id: 'starter',
    label: 'Starter',
    target: 'Full bookkeeping for small businesses',
    price: '₹3,999',
    period: '/month',
    featured: false,
    features: ['Up to 40 Lacs revenue', 'P&L and Balance Sheet', 'GST compliance included', 'Monthly MIS report'],
  },
  {
    id: 'growth',
    label: 'Growth',
    target: 'Advanced accounting + tax planning',
    price: '₹5,999',
    period: '/month',
    featured: true,
    features: ['Unlimited transactions Upto 2cr revenue', 'Dedicated Account manager', 'Tax planning advisory', 'Priority support'],
  },
];

export default function PlansPage() {
  const { setUser } = useApp();
  const router = useRouter();

  const [selected, setSelected]   = useState<string | null>(null);
  const [loading, setLoading]     = useState(false);
  const [pendingUser, setPending] = useState<(User & { id: string }) | null>(null);

  useEffect(() => {
    const raw = sessionStorage.getItem('pending_user');
    if (!raw) { router.replace('/register'); return; }
    setPending(JSON.parse(raw));
  }, [router]);

  const handleSelect = async (planId: string) => {
    if (!pendingUser) return;
    setSelected(planId);
    setLoading(true);

    try {
      const res = await fetch('/api/auth/subscribe', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ userId: pendingUser.id, planType: planId }),
      });
      const data = await res.json();
      if (!res.ok) { setLoading(false); return; }

      const p = pendingUser as unknown as Record<string, string>;
      const fullUser: User = {
        id:               pendingUser.id,
        name:             data.name,
        designation:      '',
        businessName:     data.business_name ?? '',
        gstin:            p.gstin ?? '',
        phone:            data.phone,
        address:          { street: '', city: '', district: '', state: '', pincode: '' },
        businessType:     'proprietorship',
        subscriptionType: data.subscription_type,
        isFirstTime:      true,
        accountType:      (p.account_type as 'individual' | 'business') ?? (p.gstin ? 'business' : 'individual'),
      };

      sessionStorage.removeItem('pending_user');
      setUser(fullUser);
      router.push('/dashboard');
    } catch {
      setLoading(false);
    }
  };

  const handleSkip = () => {
    if (!pendingUser) return;
    const p2 = pendingUser as unknown as Record<string, string>;
    const fullUser: User = {
      id:               pendingUser.id,
      name:             p2.name ?? '',
      designation:      '',
      businessName:     p2.business_name ?? '',
      gstin:            p2.gstin ?? '',
      phone:            p2.phone ?? '',
      address:          { street: '', city: '', district: '', state: '', pincode: '' },
      businessType:     'proprietorship',
      subscriptionType: 'basic',
      isFirstTime:      true,
      accountType:      (p2.account_type as 'individual' | 'business') ?? (p2.gstin ? 'business' : 'individual'),
    };
    sessionStorage.removeItem('pending_user');
    setUser(fullUser);
    router.push('/dashboard');
  };

  type AnyPlan = { id: string; label: string; target: string; price: string; period: string; featured: boolean; badge?: string; features: string[] };

  const PlanCard = ({ plan }: { plan: AnyPlan }) => {
    const isSelected = selected === plan.id;
    const disabled = loading && !isSelected;

    return (
      <div
        onClick={() => !loading && handleSelect(plan.id)}
        className={`relative rounded-3xl p-8 flex flex-col cursor-pointer transition-all ${
          plan.featured
            ? 'bg-[#00204d] text-white shadow-xl'
            : 'bg-white text-slate-900 border border-slate-200 shadow-sm hover:shadow-md'
        } ${isSelected ? 'ring-2 ring-[#00307e] ring-offset-2' : ''} ${disabled ? 'opacity-40 pointer-events-none' : ''}`}
      >
        {plan.badge && (
          <span className="inline-block mb-4 self-start px-3 py-1 rounded-full text-xs font-semibold bg-white/15 text-white">
            {plan.badge}
          </span>
        )}

        <h3 className={`text-2xl font-extrabold ${plan.featured ? 'text-white' : 'text-[#00307e]'}`}>{plan.label}</h3>

        <div className="flex items-end gap-1 mt-3">
          <span className="text-4xl font-extrabold">{plan.price}</span>
          <span className={`text-sm mb-1 ${plan.featured ? 'text-blue-200' : 'text-slate-400'}`}>{plan.period}</span>
        </div>

        <p className={`text-sm mt-2 ${plan.featured ? 'text-blue-200' : 'text-slate-500'}`}>{plan.target}</p>

        <div className="space-y-3 mt-6 mb-8 flex-1">
          {plan.features.map(f => (
            <div key={f} className="flex items-start gap-2">
              <span className="text-green-400 text-sm mt-0.5 shrink-0">✓</span>
              <span className={`text-sm ${plan.featured ? 'text-blue-50' : 'text-slate-600'}`}>{f}</span>
            </div>
          ))}
        </div>

        <button
          className={`w-full py-3.5 rounded-xl font-bold text-sm transition-all flex items-center justify-center gap-2 ${
            plan.featured ? 'bg-white text-[#00204d]' : 'bg-[#00204d] text-white'
          }`}
          disabled={loading}
        >
          {loading && isSelected ? (
            <><div className="w-4 h-4 border-2 border-current border-t-transparent rounded-full animate-spin" /> Processing...</>
          ) : (
            'Get Started'
          )}
        </button>
      </div>
    );
  };

  return (
    <div className="min-h-screen bg-slate-50 flex flex-col">

      {/* Header */}
      <div className="bg-[#00307e] py-8 px-6 text-center">
        <div className="flex items-center justify-center gap-3 mb-3">
          <img src="/kanaku.jpeg" alt="Kanuku" className="h-8 w-auto object-contain" />
        </div>
        <h1 className="text-2xl font-extrabold text-white">Choose Your Plan</h1>
        <p className="text-blue-200 text-sm mt-1">Start with a plan that fits your business · No credit card required</p>
      </div>

      <div className="flex-1 px-4 py-14 max-w-5xl mx-auto w-full space-y-20">

        {/* GST Management Suite */}
        <div>
          <p className="text-center text-xs font-bold uppercase tracking-widest text-slate-400 mb-2">GST Management Suite</p>
          <h2 className="text-center text-3xl font-extrabold text-[#00204d]">Simple, transparent pricing</h2>
          <p className="text-center text-slate-500 mt-2 mb-10">Choose a plan that fits your business. No hidden charges.</p>
          <div className="grid grid-cols-1 sm:grid-cols-3 gap-6 items-start">
            {GST_PLANS.map(plan => <PlanCard key={plan.id} plan={plan} />)}
          </div>
        </div>

        {/* Smart Accountant Plans */}
        <div>
          <h2 className="text-center text-3xl font-extrabold text-[#00204d] mb-10">Smart Accountant Plans</h2>
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-6 max-w-3xl mx-auto items-start">
            {ACCOUNTANT_PLANS.map(plan => <PlanCard key={plan.id} plan={plan} />)}
          </div>
        </div>

        {/* Skip */}
        <div className="text-center">
          <p className="text-slate-400 text-sm mb-3">Can&apos;t decide right now?</p>
          <button
            onClick={handleSkip}
            disabled={loading}
            className="text-[#00307e] text-sm font-bold hover:underline disabled:opacity-50"
          >
            Skip for now · Choose plan later
          </button>
        </div>

        <div className="text-center pb-4">
          <p className="text-slate-300 text-xs">You can upgrade, downgrade or cancel your plan at any time</p>
        </div>
      </div>
    </div>
  );
}
