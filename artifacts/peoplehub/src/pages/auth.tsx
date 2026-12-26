import { useEffect, useMemo, useRef, useState, type FormEvent, type ReactNode } from 'react';
import { Link, useLocation, useSearch } from 'wouter';
import { useForm } from 'react-hook-form';
import { zodResolver } from '@hookform/resolvers/zod';
import { z } from 'zod';
import { useQueryClient } from '@tanstack/react-query';
import { ArrowLeft, ArrowRight, Check, KeyRound, Lock, ShieldCheck, Terminal } from 'lucide-react';
import {
  useLogin, getGetMeQueryKey,
} from '@workspace/api-client-react';
import { errMsg, errStatus, str, useSection, type AnyObj } from '@/lib/content';
import { Aurora, btnGhost, btnPrimary } from '@/components/site/primitives';
import { BrandMark } from '@/components/site/layout';
import { Field, inputCls } from '@/components/site/sections';
import { cn } from '@/lib/utils';
import {SuccessLottie} from '@/components/site/success-lottie';

const SIZE_BANDS = ['1-10', '11-50', '51-200', '201-500', '501-1000', '1000+'];

function AuthFrame({ children, aside }: { children: ReactNode; aside: ReactNode }) {
  return (
    <div className="relative min-h-[100dvh] overflow-hidden">
      <Aurora />
      <div className="relative mx-auto grid min-h-[100dvh] max-w-6xl gap-10 px-5 py-8 sm:px-8 lg:grid-cols-[0.9fr_1.2fr] lg:py-12">
        <aside className="flex flex-col">
          <Link href="/" data-testid="link-auth-home"><BrandMark /></Link>
          <div className="mt-10 lg:mt-auto lg:mb-auto">{aside}</div>
        </aside>
        <main className="flex items-start lg:items-center">{children}</main>
      </div>
    </div>
  );
}

type HrmsPlan = {
  code: string; name: string; description?: string; recommended?: boolean; trial_days?: number;
  monthly_amount_minor: number | string | null; annual_amount_minor: number | string | null;
  tax_basis_points?: number | null; currency: string; limits?: Record<string, unknown>; modules?: string[];
};
type SignupStage = 'details' | 'otp' | 'plan' | 'checkout' | 'provisioning' | 'complete' | 'failed';
type SignupData = { company_name: string; owner_name: string; email: string; phone: string; country: string; company_size: string };
type Checkout = {
  payment_id: string;
  provider_order_id: string;
  amount_minor: number;
  unit_amount_minor: number;
  employee_count: number;
  billing_period: 'monthly' | 'annual';
  tax_minor: number;
  total_minor: number;
  currency: string;
  mode: string;
  test_mode: boolean;
  label?: string;
};

declare global {
  interface Window {
    grecaptcha?: {
      ready: (callback: () => void) => void;
      render: (element: HTMLElement, options: { sitekey: string; callback: (token: string) => void; 'expired-callback': () => void }) => number;
    };
    hcaptcha?: {
      render: (element: HTMLElement, options: { sitekey: string; callback: (token: string) => void; 'expired-callback': () => void }) => string | number;
    };
  }
}

async function platformRequest<T>(path: string, body?: unknown, options: { token?: string; key?: string } = {}): Promise<T> {
  const response = await fetch(`/api/v1/platform/${path}`, {
    method: body === undefined ? 'GET' : 'POST',
    credentials: 'same-origin',
    headers: {
      ...(body === undefined ? {} : { 'Content-Type': 'application/json' }),
      ...(options.token ? { Authorization: `Bearer ${options.token}` } : {}),
      ...(options.key ? { 'Idempotency-Key': options.key } : {}),
    },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
  const result = await response.json().catch(() => ({}));
  if (!response.ok) throw new Error(typeof result.error === 'string' ? result.error : `Request failed (${response.status}). Please try again.`);
  return result as T;
}

const idempotencyKey = () => {
  if (typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function') {
    return `signup:${crypto.randomUUID()}`;
  }
  const bytes = new Uint8Array(16);
  crypto.getRandomValues(bytes);
  return `signup:${Array.from(bytes, (b) => b.toString(16).padStart(2, '0')).join('')}`;
};
const moneyMinor = (value: number, currency: string) => new Intl.NumberFormat(undefined, { style: 'currency', currency }).format(value / 100);
const isContactSalesPlan = (plan: HrmsPlan) =>
  plan.code !== 'trial' &&
  (plan.monthly_amount_minor == null || plan.annual_amount_minor == null);

export function RegisterPage() {
  const pricing = useSection('pricing');
  const search = useSearch();
  const qs = useMemo(() => new URLSearchParams(search), [search]);
  const [stage, setStage] = useState<SignupStage>('details');
  const [plans, setPlans] = useState<HrmsPlan[]>([]);
  const [plansLoading, setPlansLoading] = useState(true);
  const [signup, setSignup] = useState<SignupData>({ company_name: '', owner_name: '', email: '', phone: '', country: 'IN', company_size: '' });
  const [signupRequestId, setSignupRequestId] = useState('');
  const [signupToken, setSignupToken] = useState('');
  const [otp, setOtp] = useState('');
  const [selectedPlan, setSelectedPlan] = useState(qs.get('plan') ?? '');
  const [billingPeriod, setBillingPeriod] = useState<'monthly' | 'annual'>('monthly');
  const [billableEmployeeCount, setBillableEmployeeCount] = useState('');
  const [checkout, setCheckout] = useState<Checkout | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');
  const [signupStatus, setSignupStatus] = useState('queued');
  const [statusMessage, setStatusMessage] = useState('');
  const [workspaceUrl, setWorkspaceUrl] = useState('');
  const [setupEmailDelivery, setSetupEmailDelivery] = useState<'sent' | 'failed' | 'unknown'>('unknown');
  const [polling, setPolling] = useState(false);
  const [captchaConfig, setCaptchaConfig] = useState<{ localCaptchaDisabled: boolean; provider: 'recaptcha' | 'hcaptcha'; siteKey: string } | null>(null);
  const [captchaToken, setCaptchaToken] = useState('');
  const captchaContainer = useRef<HTMLDivElement>(null);

  useEffect(() => {
    let alive = true;
    platformRequest<{ plans: HrmsPlan[] } | HrmsPlan[]>('plans')
      .then((result) => {
        if (!alive) return;
        const list = Array.isArray(result) ? result : result.plans ?? [];
        setPlans(list);
      })
      .catch((err: unknown) => { if (alive) setError(err instanceof Error ? err.message : 'Unable to load plans.'); })
      .finally(() => { if (alive) setPlansLoading(false); });
    return () => { alive = false; };
  }, []);

  useEffect(() => {
    if (stage !== 'plan' || plansLoading || plans.length === 0) return;
    const selectable = plans.filter((plan) => plan.code === 'trial' || !isContactSalesPlan(plan));
    setSelectedPlan((current) => selectable.some((plan) => plan.code === current)
      ? current
      : selectable.find((plan) => plan.recommended)?.code ?? selectable[0]?.code ?? '');
  }, [stage, plans, plansLoading]);

  useEffect(() => {
    let alive = true;
    fetch('/api/v1/platform/captcha-config', { credentials: 'same-origin' })
      .then((response) => response.ok ? response.json() : Promise.reject(new Error('Captcha settings are unavailable.')))
      .then((config: { localCaptchaDisabled?: boolean; provider?: string; siteKey?: string }) => {
        if (!alive) return;
        setCaptchaConfig({
          localCaptchaDisabled: config.localCaptchaDisabled === true,
          provider: config.provider === 'hcaptcha' ? 'hcaptcha' : 'recaptcha',
          siteKey: typeof config.siteKey === 'string' ? config.siteKey : '',
        });
      })
      .catch((err: unknown) => { if (alive) setError(err instanceof Error ? err.message : 'Captcha settings are unavailable.'); });
    return () => { alive = false; };
  }, []);

  useEffect(() => {
    if (!captchaConfig || captchaConfig.localCaptchaDisabled || !captchaConfig.siteKey || !captchaContainer.current) return;
    let cancelled = false;
    let rendered = false;
    const renderWidget = () => {
      if (cancelled || rendered || !captchaContainer.current) return;
      const callback = (token: string) => { if (!cancelled) setCaptchaToken(token); };
      const options = { sitekey: captchaConfig.siteKey, callback, 'expired-callback': () => setCaptchaToken('') };
      if (captchaConfig.provider === 'hcaptcha' && window.hcaptcha) {
        window.hcaptcha.render(captchaContainer.current, options);
        rendered = true;
      } else if (captchaConfig.provider === 'recaptcha' && window.grecaptcha) {
        window.grecaptcha.render(captchaContainer.current, options);
        rendered = true;
      }
    };
    const scriptUrl = captchaConfig.provider === 'hcaptcha'
      ? 'https://js.hcaptcha.com/1/api.js?render=explicit'
      : 'https://www.google.com/recaptcha/api.js?render=explicit';
    const existing = document.querySelector<HTMLScriptElement>(`script[src="${scriptUrl}"]`);
    if (existing) {
      if (captchaConfig.provider === 'recaptcha' && window.grecaptcha) window.grecaptcha.ready(renderWidget);
      else renderWidget();
    } else {
      const script = document.createElement('script');
      script.src = scriptUrl;
      script.async = true;
      script.defer = true;
      script.onload = () => {
        if (captchaConfig.provider === 'recaptcha' && window.grecaptcha) window.grecaptcha.ready(renderWidget);
        else renderWidget();
      };
      script.onerror = () => { if (!cancelled) setError('Could not load the signup security check.'); };
      document.head.appendChild(script);
    }
    return () => { cancelled = true; };
  }, [captchaConfig]);

  useEffect(() => {
    if (stage !== 'provisioning' || !signupToken) return;
    let stopped = false;
    let timer: ReturnType<typeof setTimeout>;
    const poll = async () => {
      if (stopped) return;
      setPolling(true);
      try {
        const result = await platformRequest<AnyObj>('signup/status', {}, { token: signupToken });
        if (stopped) return;
        const status = str(result.provisioning_status ?? result.status ?? result.provisioning?.status, 'queued').toLowerCase();
        setSignupStatus(status);
        setStatusMessage(str(result.message ?? result.provisioning?.message));
        setWorkspaceUrl(str(result.workspace_url));
        setError('');
        if (['ready', 'completed', 'complete', 'active', 'succeeded'].includes(status)) {
          setStage('complete');
          return;
        }
        if (['failed', 'error'].includes(status)) {
          setError(str(result.error ?? result.message, 'Workspace provisioning did not complete.'));
          setStage('failed');
          return;
        }
      } catch (err) {
        if (!stopped) setError(err instanceof Error ? err.message : 'Could not check workspace status.');
      } finally {
        if (!stopped) {
          setPolling(false);
          timer = setTimeout(poll, 2500);
        }
      }
    };
    void poll();
    return () => { stopped = true; clearTimeout(timer); };
  }, [stage, signupToken]);

  const startSignup = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    setError('');
    const formData = new FormData(event.currentTarget);
    const details: SignupData = {
      company_name: String(formData.get('company_name') ?? '').trim(),
      owner_name: String(formData.get('owner_name') ?? '').trim(),
      email: String(formData.get('email') ?? '').trim(),
      phone: String(formData.get('phone') ?? '').trim(),
      country: String(formData.get('country') ?? 'IN').trim().toUpperCase(),
      company_size: String(formData.get('company_size') ?? ''),
    };
    if (details.company_name.length < 2 || details.owner_name.length < 2 || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(details.email) || details.phone.length < 8 || !details.company_size || !/^[A-Z]{2}$/.test(details.country)) {
      setError('Check each field. Company and owner names, a valid email, phone, country code, and company size are required.');
      return;
    }
    const submittedCaptcha = captchaConfig?.localCaptchaDisabled && import.meta.env.DEV
      ? 'local-signup-captcha-disabled'
      : captchaToken;
    if (!submittedCaptcha) {
      setError('Captcha verification is required. Complete the security check and try again.');
      return;
    }
    setBusy(true);
    try {
      const params = new URLSearchParams(window.location.search);
      const utm: Record<string, string> = {};
      for (const key of ['utm_source', 'utm_medium', 'utm_campaign', 'utm_term', 'utm_content']) {
        const value = params.get(key);
        if (value) utm[key] = value;
      }
      const planInterest = plans.find((plan) => plan.code === selectedPlan && !isContactSalesPlan(plan));
      const result = await platformRequest<{ accepted: boolean; signup_request_id: string; existing_account?: boolean }>(
        'signup/start',
        { ...details, ...(planInterest ? { plan_interest: planInterest.code } : {}), utm, lead_source: 'website', captcha_token: submittedCaptcha },
        { key: idempotencyKey() },
      );
      if (result.existing_account) {
        setError('An account already exists for this email. Sign in to your HRMS workspace.');
        return;
      }
      setSignup(details);
      setSignupRequestId(result.signup_request_id);
      setStage('otp');
      setNotice(`A verification code was sent to ${details.email}.`);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Could not start signup.');
    } finally {
      setBusy(false);
    }
  };

  const verifyOtp = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    setError('');
    if (!/^\d{6}$/.test(otp)) { setError('Enter the six-digit code from your email.'); return; }
    setBusy(true);
    try {
      const result = await platformRequest<{ verified: boolean; signup_token?: string; expires_in_seconds?: number; existing_account?: boolean }>(
        'signup/verify-otp', { signup_request_id: signupRequestId, code: otp },
      );
      if (result.existing_account) { setError('An account already exists for this email. Sign in to your HRMS workspace.'); return; }
      if (!result.verified || !result.signup_token) throw new Error('That code could not be verified. Check it and try again.');
      setSignupToken(result.signup_token);
      setStage('plan');
      setNotice('Email verified. Choose a plan for your workspace.');
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Could not verify the code.');
    } finally { setBusy(false); }
  };

  const resendOtp = async () => {
    setError('');
    setBusy(true);
    try {
      await platformRequest('signup/resend-otp', { signup_request_id: signupRequestId });
      setNotice(`A new verification code was sent to ${signup.email}.`);
    } catch (err) { setError(err instanceof Error ? err.message : 'Could not resend the code.'); }
    finally { setBusy(false); }
  };

  const choosePlan = async () => {
    setError('');
    const plan = plans.find((item) => item.code === selectedPlan);
    if (!plan) { setError('Choose an available plan to continue.'); return; }
    if (isContactSalesPlan(plan)) {
      setError('This plan requires a sales conversation. Use its Contact sales link.');
      return;
    }
    const employeeCount = plan.code === 'trial' ? undefined : Number(billableEmployeeCount);
    if (plan.code !== 'trial' &&
        (!Number.isInteger(employeeCount) || employeeCount! < 1 || employeeCount! > 100_000)) {
      setError('Enter a valid employee count to calculate the mock subscription amount.');
      return;
    }
    setBusy(true);
    try {
      const selection = await platformRequest<AnyObj>(
        'signup/select-plan',
        { plan_code: plan.code, billing_period: billingPeriod },
        { token: signupToken, key: idempotencyKey() },
      );
      if (selection.payment_required) {
        const created = await platformRequest<Checkout>(
          'checkout/create',
          { plan_code: plan.code, billing_period: billingPeriod, employee_count: employeeCount },
          { token: signupToken, key: idempotencyKey() },
        );
        setCheckout(created);
        setStage('checkout');
        return;
      }
      setSetupEmailDelivery(selection.email_delivery === 'sent' ? 'sent' : selection.email_delivery === 'failed' ? 'failed' : 'unknown');
      setStage('provisioning');
      setSignupStatus(str(selection.provisioning_status ?? selection.status, 'queued'));
      setNotice('Your trial workspace is being prepared.');
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Could not select this plan.');
    } finally { setBusy(false); }
  };

  const confirmCheckout = async (simulateResult: 'success' | 'failure') => {
    if (!checkout) return;
    setError('');
    setBusy(true);
    try {
      const result = await platformRequest<AnyObj>(
        'checkout/confirm',
        { payment_id: checkout.payment_id, provider_order_id: checkout.provider_order_id, simulate_result: simulateResult },
        { key: idempotencyKey() },
      );
      if (simulateResult === 'failure' || result.success === false) {
        setNotice('Simulated payment failure. No money was charged; you can retry checkout.');
        setStage('plan');
        setCheckout(null);
      } else {
        setSetupEmailDelivery(result.email_delivery === 'sent' ? 'sent' : result.email_delivery === 'failed' ? 'failed' : 'unknown');
        setNotice('Simulated payment accepted. Preparing your HRMS workspace.');
        setSignupStatus(str(result.status, 'queued'));
        setStage('provisioning');
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Could not confirm the simulated checkout.');
    } finally { setBusy(false); }
  };

  const aside = (
    <div>
        <h1 className="font-display text-4xl font-bold leading-[1.02] sm:text-5xl"><span className="text-gradient">Your HR workspace starts here</span></h1>
      <p className="mt-4 max-w-md text-muted-foreground">Create your ZefoHR workspace with a verified company email. We’ll prepare your tenant and email a secure password setup link.</p>
      <ul className="mt-8 hidden space-y-3 text-sm text-foreground/85 lg:block">
        {[`${str(pricing.trialDays, '14')}-day trial, every module in your plan`, 'Payment is never charged automatically', 'Your data stays in your organisation workspace'].map((t) => (
          <li key={t} className="flex gap-2.5"><Check className="h-4 w-4 text-[color:var(--ph-cyan)]" />{t}</li>
        ))}
      </ul>
    </div>
  );

  if (stage === 'complete') {
    return (
      <AuthFrame aside={aside}>
        <div className="glass border-gradient w-full rounded-3xl p-8 text-center sm:p-12" data-testid="status-registered" role="status">
          <SuccessMark />
          <h2 className="font-display mt-8 text-3xl font-bold">Workspace is ready</h2>
          <p className="mx-auto mt-3 max-w-md text-muted-foreground">{setupEmailDelivery === 'failed' ? <>Your HRMS workspace is ready, but we could not deliver the password setup email to <strong className="text-foreground">{signup.email}</strong>.</> : <>Your HRMS workspace is ready. A one-time password setup link was sent to <strong className="text-foreground">{signup.email}</strong>.</>} Open the secure link to create your HRMS password.</p>
          <div className="mx-auto mt-6 max-w-md rounded-2xl border border-white/10 bg-white/[0.03] p-4 text-left text-sm text-muted-foreground">{setupEmailDelivery === 'failed' ? <>Request a new setup link from the HRMS login page. </> : <>Check your inbox and spam folder. The password setup link expires in 24 hours. </>}Your signup created one HRMS account and workspace; existing website records were not changed.</div>
          {workspaceUrl ? <a href={workspaceUrl} className="mt-5 inline-flex text-sm text-[color:var(--ph-cyan)] underline underline-offset-4" data-testid="link-company-subdomain">Open your company HRMS address</a> : null}
          <div className="mt-8 flex flex-wrap justify-center gap-3"><a href="/platform/login" className={btnPrimary}>Go to HRMS login <ArrowRight className="h-4 w-4" /></a><a href="/platform/" className={btnGhost}>Open HRMS</a></div>
        </div>
      </AuthFrame>
    );
  }

  const stageNo = stage === 'details' ? 1 : stage === 'otp' ? 2 : stage === 'plan' || stage === 'checkout' ? 3 : 4;
  const stageLabels = ['Company details', 'Verify email', 'Choose plan', 'Provision workspace'];
  const selected = plans.find((plan) => plan.code === selectedPlan);
  const selectedIsContactSales = selected ? isContactSalesPlan(selected) : false;
  const retryProvisioning = async () => {
    setError('');
    setBusy(true);
    try {
      await platformRequest('provision/retry', {}, { token: signupToken, key: idempotencyKey() });
      setSignupStatus('pending');
      setStage('provisioning');
      setNotice('Provisioning retry queued. Your workspace remains inactive until setup passes.');
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Could not retry workspace setup.');
    } finally {
      setBusy(false);
    }
  };
  return (
    <AuthFrame aside={aside}>
      <section className="glass w-full rounded-3xl p-5 sm:p-8" aria-labelledby="register-heading">
        <div className="mb-6 flex items-center justify-between gap-3">
          <div><p className="font-mono text-[10px] uppercase tracking-[0.18em] text-[color:var(--ph-cyan)]">ZEFOHR HRMS / SIGNUP</p><h2 id="register-heading" className="font-display mt-2 text-2xl font-bold">{stage === 'details' ? 'Build your workspace' : stage === 'otp' ? 'Verify your email' : stage === 'plan' ? 'Choose your plan' : stage === 'checkout' ? 'Review simulated checkout' : stage === 'failed' ? 'Provisioning needs attention' : 'Preparing your workspace'}</h2></div>
          <span className="shrink-0 rounded-full border border-white/10 px-3 py-1 font-mono text-xs text-muted-foreground">{stageNo} / 4</span>
        </div>
        <div className="mb-6 grid grid-cols-4 gap-1" aria-label="Signup progress">
          {stageLabels.map((label, index) => <div key={label} className="min-w-0"><div className={cn('h-1 rounded-full', index + 1 <= stageNo ? 'bg-[color:var(--ph-cyan)]' : 'bg-white/10')} /><span className={cn('mt-2 hidden truncate font-mono text-[9px] uppercase tracking-wide sm:block', index + 1 === stageNo ? 'text-foreground' : 'text-muted-foreground')}>{label}</span></div>)}
        </div>
        {notice ? <p className="mb-4 rounded-xl border border-emerald-300/20 bg-emerald-300/[0.06] p-3 text-sm text-emerald-100" role="status">{notice}</p> : null}
        {error ? <p className="mb-4 rounded-xl border border-red-300/25 bg-red-300/[0.06] p-3 text-sm text-red-200" role="alert" data-testid="text-register-error">{error}</p> : null}

        {stage === 'details' ? <form onSubmit={startSignup} noValidate>
          <div className="grid gap-4 sm:grid-cols-2">
            <div className="sm:col-span-2"><Field label="Company name"><input required minLength={2} name="company_name" className={inputCls} autoComplete="organization" data-testid="input-organisation-name" /></Field></div>
            <Field label="Owner name"><input required minLength={2} name="owner_name" className={inputCls} autoComplete="name" data-testid="input-name" /></Field>
            <Field label="Work email"><input required type="email" name="email" className={inputCls} autoComplete="email" data-testid="input-email" /></Field>
            <Field label="Phone"><input required type="tel" name="phone" className={inputCls} placeholder="+91 98xxx xxxxx" autoComplete="tel" data-testid="input-phone" /></Field>
            <Field label="Country code"><input required name="country" className={inputCls} defaultValue="IN" maxLength={2} autoComplete="country" aria-describedby="country-help" /><span id="country-help" className="mt-1 block text-xs text-muted-foreground">Two-letter ISO code, for example IN or US.</span></Field>
            <div className="sm:col-span-2"><Field label="Company size"><select required name="company_size" className={inputCls} defaultValue="" data-testid="select-size-band"><option value="" disabled>Select employee range</option>{SIZE_BANDS.map((size) => <option key={size} value={size}>{size} employees</option>)}</select></Field></div>
            <div className="sm:col-span-2"><Field label="Plan interest (optional)"><select className={inputCls} value={selectedPlan} onChange={(event) => setSelectedPlan(event.target.value)}><option value="">I’ll choose after email verification</option>{plans.filter((plan) => !isContactSalesPlan(plan)).map((plan) => <option key={plan.code} value={plan.code}>{plan.name}</option>)}</select></Field></div>
          </div>
          <p className="mt-4 rounded-xl border border-amber-300/20 bg-amber-300/[0.06] p-3 text-xs text-amber-100" role="note">Security check required. We never create a legacy website account or ask for a password on this form.</p>
          {captchaConfig?.localCaptchaDisabled && import.meta.env.DEV
            ? <p className="mt-3 text-xs text-muted-foreground">The local development signup security check is disabled.</p>
            : captchaConfig?.siteKey
              ? <div className="mt-4" ref={captchaContainer} aria-label="Signup security verification" />
              : <p className="mt-3 text-sm text-amber-200">Signup security verification is not configured. Contact the site administrator.</p>}
          <button type="submit" disabled={busy || !captchaConfig || (!captchaConfig.localCaptchaDisabled && !captchaToken)} className={cn(btnPrimary, 'mt-5 w-full py-3.5')} data-testid="button-register">{busy ? 'Starting secure signup...' : 'Continue to email verification'} <ArrowRight className="h-4 w-4" /></button>
          <p className="mt-5 text-center text-sm text-muted-foreground">Already have an HRMS account? <a href="/platform/login" className="text-foreground underline underline-offset-2">Sign in</a></p>
        </form> : null}

        {stage === 'otp' ? <form onSubmit={verifyOtp}>
          <p className="text-sm text-muted-foreground">Enter the six-digit code sent to <strong className="text-foreground">{signup.email}</strong>.</p>
          <Field label="Email verification code"><input autoFocus required inputMode="numeric" autoComplete="one-time-code" maxLength={6} pattern="[0-9]{6}" value={otp} onChange={(event) => setOtp(event.target.value.replace(/\D/g, '').slice(0, 6))} className={cn(inputCls, 'mt-2 text-center font-mono text-2xl tracking-[0.35em]')} aria-label="Six-digit email verification code" data-testid="input-otp" /></Field>
          <button type="submit" disabled={busy} className={cn(btnPrimary, 'mt-5 w-full py-3.5')}>{busy ? 'Verifying...' : 'Verify email'} <ArrowRight className="h-4 w-4" /></button>
          <button type="button" onClick={resendOtp} disabled={busy} className="mt-4 w-full text-sm text-muted-foreground underline underline-offset-4 disabled:opacity-50">{busy ? 'Please wait...' : 'Resend verification code'}</button>
        </form> : null}

        {stage === 'plan' ? <div>
          {plansLoading ? <div role="status" aria-label="Loading plans" className="space-y-3"><div className="h-20 animate-pulse rounded-2xl bg-white/5" /><div className="h-20 animate-pulse rounded-2xl bg-white/5" /></div> : plans.length === 0 ? <p className="rounded-xl border border-amber-300/20 p-4 text-sm text-amber-100">Plans are temporarily unavailable. Refresh to try again.</p> : <>
            <fieldset>
              <legend className="mb-3 font-mono text-[11px] uppercase tracking-[0.16em] text-muted-foreground">Available HRMS plans</legend>
              <div className="space-y-2">
                {plans.map((plan) => {
                  const contactSales = isContactSalesPlan(plan);
                  const monthlyRate = plan.monthly_amount_minor == null
                    ? null
                    : moneyMinor(Number(plan.monthly_amount_minor), plan.currency);
                  const annualRate = plan.annual_amount_minor == null
                    ? null
                    : moneyMinor(Number(plan.annual_amount_minor) / 12, plan.currency);
                  const details = (
                    <span className="flex items-start justify-between gap-3">
                      <span>
                        <span className="font-semibold">{plan.name}</span>
                        {plan.recommended ? <span className="ml-2 rounded-full bg-[color:var(--ph-cyan)]/15 px-2 py-1 font-mono text-[9px] uppercase text-[color:var(--ph-cyan)]">Recommended</span> : null}
                        <span className="mt-1 block text-xs text-muted-foreground">{plan.description || `${plan.modules?.length ?? 0} included modules`}</span>
                        {plan.code === 'trial'
                          ? <span className="mt-2 block text-xs text-[color:var(--ph-cyan)]">{plan.trial_days ?? 0} trial days</span>
                          : contactSales
                            ? <span className="mt-2 block font-mono text-xs text-muted-foreground">Contact sales for pricing</span>
                            : <span className="mt-2 block font-mono text-xs text-muted-foreground">
                                {monthlyRate} / employee / month, billed monthly
                                {annualRate ? ` · ${annualRate} / employee / month, billed annually` : ''}
                              </span>}
                      </span>
                      {!contactSales ? <span className="shrink-0 text-[color:var(--ph-cyan)]">{selectedPlan === plan.code ? <Check className="h-5 w-5" /> : null}</span> : null}
                    </span>
                  );
                  return contactSales
                    ? <div key={plan.code} className="w-full rounded-2xl border border-white/10 p-4" data-testid={`card-plan-${plan.code}`}>
                        {details}
                        <a href={`/contact?plan=${encodeURIComponent(plan.code)}`} target="_blank" rel="noreferrer" className="mt-3 inline-flex text-sm text-[color:var(--ph-cyan)] underline underline-offset-4">Contact sales</a>
                      </div>
                    : <button key={plan.code} type="button" aria-pressed={selectedPlan === plan.code} onClick={() => setSelectedPlan(plan.code)} className={cn('w-full rounded-2xl border p-4 text-left transition', selectedPlan === plan.code ? 'border-[color:var(--ph-cyan)] bg-[color:var(--ph-cyan)]/[0.07]' : 'border-white/10 hover:border-white/20')} data-testid={`button-plan-${plan.code}`}>
                        {details}
                      </button>;
                })}
              </div>
            </fieldset>
            {selectedPlan === 'trial' ? <p className="mt-3 text-xs text-muted-foreground">{selected?.trial_days ?? 0} trial days, as configured for this plan.</p> : null}
            {selectedPlan !== 'trial' && selected && !selectedIsContactSales ? <>
              <div className="mt-5 flex items-center gap-3">
                <span className="text-sm text-muted-foreground">Billing</span>
                {(['monthly', 'annual'] as const).map((period) => <button key={period} type="button" aria-pressed={billingPeriod === period} onClick={() => setBillingPeriod(period)} className={cn('rounded-full border px-4 py-1.5 text-xs capitalize', billingPeriod === period ? 'border-[color:var(--ph-cyan)] text-[color:var(--ph-cyan)]' : 'border-white/10 text-muted-foreground')}>{period}</button>)}
              </div>
              <label className="mt-5 block text-sm font-medium">
                Employees for this mock subscription
                <input type="number" min="1" max="100000" step="1" required inputMode="numeric" value={billableEmployeeCount} onChange={(event) => setBillableEmployeeCount(event.target.value)} className={cn(inputCls, 'mt-2')} data-testid="input-billable-employees" />
                <span className="mt-2 block text-xs text-muted-foreground">The annual amount is charged for 12 months. This mock calculation uses the employee count you enter.</span>
              </label>
            </> : null}
            {selected && !selectedIsContactSales
              ? <button type="button" onClick={choosePlan} disabled={busy || plansLoading} className={cn(btnPrimary, 'mt-6 w-full py-3.5')}>{busy ? 'Preparing selection...' : 'Continue with this plan'} <ArrowRight className="h-4 w-4" /></button>
              : null}
          </>}
        </div> : null}

        {stage === 'checkout' && checkout ? <div>
          <div className="mb-5 rounded-xl border border-amber-300/30 bg-amber-300/[0.08] p-4 text-sm text-amber-100"><strong className="font-mono uppercase tracking-widest">Test / simulated mode</strong><p className="mt-1">No real payment method or provider charge is used. Choose an outcome below to test signup provisioning.</p></div>
          <dl className="space-y-3 rounded-2xl border border-white/10 p-4 text-sm">{[
            ['Plan', selected?.name ?? selectedPlan],
            ['Price per employee', `${moneyMinor(checkout.unit_amount_minor, checkout.currency)} per ${checkout.billing_period === 'annual' ? 'year' : 'month'}`],
            ['Employees', String(checkout.employee_count)],
            ['Billing period', checkout.billing_period],
            ['Plan amount', moneyMinor(checkout.amount_minor, checkout.currency)],
            ['Tax', moneyMinor(checkout.tax_minor, checkout.currency)],
            ['Server-calculated total', moneyMinor(checkout.total_minor, checkout.currency)],
            ['Currency', checkout.currency],
            ['Checkout reference', checkout.payment_id],
          ].map(([label, value]) => <div key={label} className="flex justify-between gap-4 border-b border-white/[0.06] pb-2 last:border-0 last:pb-0"><dt className="text-muted-foreground">{label}</dt><dd className="text-right font-mono">{value}</dd></div>)}</dl>
          {checkout.label ? <p className="mt-3 font-mono text-xs text-amber-200">{checkout.label}</p> : null}
          <div className="mt-6 grid gap-3 sm:grid-cols-2"><button type="button" onClick={() => void confirmCheckout('success')} disabled={busy} className={cn(btnPrimary, 'justify-center')}>{busy ? 'Confirming...' : 'Simulate success'}</button><button type="button" onClick={() => void confirmCheckout('failure')} disabled={busy} className={cn(btnGhost, 'justify-center')}>Simulate failure</button></div>
          <p className="mt-3 text-center text-xs text-muted-foreground">This explicit test action does not charge a card.</p>
        </div> : null}

        {stage === 'provisioning' ? <div className="rounded-2xl border border-white/10 bg-white/[0.03] p-5" role="status" aria-live="polite">
          <div className="flex items-center gap-3"><span className="h-3 w-3 animate-pulse rounded-full bg-[color:var(--ph-cyan)]" /><div><p className="font-semibold">Workspace provisioning: {signupStatus.replace(/_/g, ' ')}</p><p className="mt-1 text-sm text-muted-foreground">{polling ? 'Checking the latest setup status…' : statusMessage || 'Your tenant is being configured.'}</p></div></div>
          {error ? <p className="mt-4 text-sm text-amber-200" role="alert">{error}</p> : null}
        </div> : null}
        {stage === 'failed' ? <div className="rounded-2xl border border-red-300/20 bg-red-300/[0.05] p-5" role="alert"><p className="font-semibold">Workspace setup did not finish</p><p className="mt-2 text-sm text-muted-foreground">{error || statusMessage || 'The platform reported a provisioning failure.'}</p><button type="button" onClick={() => void retryProvisioning()} disabled={busy} className={cn(btnPrimary, 'mt-5')}>{busy ? 'Queueing retry…' : 'Retry workspace setup'} <ArrowRight className="h-4 w-4" /></button></div> : null}
        {['otp', 'plan', 'checkout'].includes(stage) ? <button type="button" onClick={() => { setError(''); if (stage === 'otp') setStage('details'); else if (stage === 'plan') setStage('otp'); else if (stage === 'checkout') setStage('plan'); }} className="mt-6 inline-flex items-center gap-2 text-sm text-muted-foreground hover:text-foreground"><ArrowLeft className="h-4 w-4" />Back</button> : null}
        {stage !== 'checkout' && stage !== 'provisioning' ? <p className="mt-5 text-center text-sm text-muted-foreground">Website account already exists? <Link href="/login" className="text-foreground underline underline-offset-2" data-testid="link-to-login">Log in</Link></p> : null}
      </section>
    </AuthFrame>
  );
}

function SuccessMark() {
  return (
    <div className="relative mx-auto grid h-24 w-24 place-items-center" aria-hidden>
      <SuccessLottie />
      <span className="pop-ring absolute inset-0 rounded-full border-2 border-[color:var(--ph-cyan)]" />
      <span className="pop-ring absolute inset-0 rounded-full border-2 border-[color:var(--ph-pink)] [animation-delay:.5s]" />
      <span className="grid h-24 w-24 place-items-center rounded-full bg-brand shadow-[0_20px_60px_-10px_var(--ph-indigo)]">
        <svg viewBox="0 0 40 40" className="h-11 w-11"><path className="draw-check" d="M10 21l7 7 14-15" fill="none" stroke="white" strokeWidth="4" strokeLinecap="round" strokeLinejoin="round" /></svg>
      </span>
    </div>
  );
}

const loginSchema = z.object({ email: z.string().trim().email('Enter a valid email'), password: z.string().min(1, 'Enter your password').max(128) });

export function LoginPage() {
  const nav = useSection('nav');
  const [, setLocation] = useLocation();
  const qc = useQueryClient();
  const login = useLogin();
  const form = useForm<z.infer<typeof loginSchema>>({ resolver: zodResolver(loginSchema), defaultValues: { email: '', password: '' } });
  const status = errStatus(login.error);
  const notConfigured = login.isError && (status === 503 || /not configured|no admin|setup/i.test(errMsg(login.error)));
  const onSubmit = form.handleSubmit((v) =>
    login.mutate({ data: v }, {
      onSuccess: (acc) => {
        qc.setQueryData(getGetMeQueryKey(), acc);
        void qc.invalidateQueries({ queryKey: getGetMeQueryKey() });
        setLocation(str((acc.user as AnyObj)?.role) === 'super_admin' ? '/admin' : '/dashboard');
      },
    }),
  );
  return (
    <AuthFrame aside={
      <div>
        <h1 className="font-display text-4xl font-bold sm:text-5xl"><span className="text-gradient">Welcome back</span></h1>
        <p className="mt-4 max-w-sm text-muted-foreground">Sign in to manage your organisation, subscription and modules.</p>
      </div>
    }>
      <div className="w-full max-w-md lg:ml-auto">
        <form onSubmit={onSubmit} noValidate className="glass rounded-3xl p-6 sm:p-8">
          <span className="grid h-12 w-12 place-items-center rounded-2xl bg-brand"><Lock className="h-5 w-5 text-on-brand" /></span>
          <h2 className="font-display mt-5 text-2xl font-bold">{str(nav.loginLabel, 'Log in')}</h2>
          <div className="mt-6 space-y-4">
            <Field label="Email" error={form.formState.errors.email?.message}><input className={inputCls} type="email" autoComplete="email" {...form.register('email')} data-testid="input-login-email" /></Field>
            <Field label="Password" error={form.formState.errors.password?.message}><input className={inputCls} type="password" autoComplete="current-password" {...form.register('password')} data-testid="input-login-password" /></Field>
          </div>
          {login.isError && !notConfigured ? <p className="mt-4 text-sm text-red-300" data-testid="text-login-error">{status === 401 ? 'Email or password is incorrect.' : errMsg(login.error)}</p> : null}
          <button type="submit" disabled={login.isPending} className={cn(btnPrimary, 'mt-6 w-full')} data-testid="button-login">{login.isPending ? 'Signing in...' : 'Sign in'}</button>
          <p className="mt-5 text-center text-sm text-muted-foreground">New here? <Link href="/register?mode=trial" className="text-foreground underline underline-offset-2" data-testid="link-to-register">Create an organisation</Link></p>
          <p className="mt-3 text-center text-sm text-muted-foreground">HRMS workspace member? <a href="/platform/login" className="text-foreground underline underline-offset-2" data-testid="link-hrms-login">Sign in to HRMS</a></p>
        </form>
        <AdminSetupNote highlight={notConfigured} />
      </div>
    </AuthFrame>
  );
}

export function AdminSetupNote({ highlight }: { highlight?: boolean }) {
  return (
    <details open={highlight} className={cn('mt-4 rounded-2xl border p-4 text-sm', highlight ? 'border-amber-300/30 bg-amber-300/[0.06]' : 'border-white/[0.07] bg-white/[0.02]')} data-testid="panel-admin-setup">
      <summary className="flex cursor-pointer items-center gap-2 font-medium text-foreground/90"><KeyRound className="h-4 w-4 text-amber-300" />Super admin not set up yet?</summary>
      <div className="mt-3 space-y-2 text-muted-foreground">
        <p>The super admin account is created from environment secrets. There are no default credentials.</p>
        <ol className="list-decimal space-y-1 pl-5">
          <li>Add secrets <code className="font-mono text-xs text-foreground">SUPER_ADMIN_EMAIL</code> and <code className="font-mono text-xs text-foreground">SUPER_ADMIN_PASSWORD</code> (and <code className="font-mono text-xs text-foreground">JWT_SECRET</code>).</li>
          <li>Run the database seed so the account is created.</li>
          <li>Sign in here with those credentials to reach <code className="font-mono text-xs text-foreground">/admin</code>.</li>
        </ol>
        <p className="flex items-center gap-2 font-mono text-xs"><Terminal className="h-3.5 w-3.5" />Organisation admins sign in with the email used at registration.</p>
        <p className="flex items-center gap-2 text-xs"><ShieldCheck className="h-3.5 w-3.5" />Sessions use a secure cookie; nothing is stored in the browser.</p>
      </div>
    </details>
  );
}
