'use client';

import React from 'react';

/**
 * The quick registration form, shared by the QR check-in page ("I'm new") and
 * /register so both always ask for exactly the same details. The parent keeps the
 * values (so they survive going to "Is this you?" and back) and does the submit.
 */

export interface QuickRegisterValues {
  firstName: string;
  lastName: string;
  phone: string;
  email: string;
  gender: string;
  address: string;
  attendeeType: 'MEMBER' | 'GUEST' | 'MINISTER' | 'CHILD';
}

export const EMPTY_QUICK_REGISTER: QuickRegisterValues = {
  firstName: '', lastName: '', phone: '', email: '', gender: '', address: '', attendeeType: 'MEMBER',
};

const ATTENDEE_OPTIONS: [QuickRegisterValues['attendeeType'], string][] = [
  ['MEMBER', 'Member (Adult)'],
  ['GUEST', 'Guest'],
  ['MINISTER', 'Invited Minister'],
  ['CHILD', 'Member (Children)'],
];

const STYLES = {
  dark: {
    label: 'block text-xs text-white/50 mb-1.5 font-medium',
    optional: 'text-white/30 font-normal',
    input: 'w-full bg-gray-800 border border-gray-600 rounded-xl px-3 py-2.5 text-white text-sm focus:outline-none focus:border-yellow-400 focus:ring-2 focus:ring-yellow-400/20 transition-all placeholder-gray-500',
    choice: 'py-2.5 rounded-xl border text-sm font-semibold transition-all',
    choiceOn: 'border-yellow-400/70 bg-yellow-500/20 text-yellow-300',
    choiceOff: 'border-gray-600 bg-gray-800 text-gray-400 hover:border-gray-500 hover:text-white',
    childNotice: 'bg-blue-950/60 border border-blue-700/40 rounded-xl px-4 py-3 text-sm text-blue-300',
    errorBox: 'bg-red-950/40 border border-red-800/40 rounded-xl px-4 py-3',
    errorText: 'text-red-400 text-sm',
    submit: 'w-full py-4 rounded-2xl font-black text-base transition-all disabled:opacity-50 text-black',
    submitStyle: { background: 'linear-gradient(135deg, #f59e0b, #d97706)', boxShadow: '0 8px 24px rgba(245,158,11,0.35)' } as React.CSSProperties,
  },
  light: {
    label: 'block text-sm font-medium text-gray-700 mb-1',
    optional: 'text-gray-400 font-normal',
    input: 'w-full px-4 py-2 md:py-3 border border-gray-300 rounded-md text-gray-900 placeholder-gray-400 focus:outline-none focus:ring-2 focus:ring-red-500 focus:border-red-500',
    choice: 'py-2.5 rounded-md border text-sm font-medium transition-all',
    choiceOn: 'border-red-500 bg-red-50 text-red-700',
    choiceOff: 'border-gray-300 bg-white text-gray-600 hover:border-gray-400',
    childNotice: 'bg-blue-50 border border-blue-200 rounded-md px-4 py-3 text-sm text-blue-700',
    errorBox: 'p-4 bg-red-50 border-l-4 border-red-500 rounded',
    errorText: 'text-red-700 text-sm',
    submit: 'w-full flex justify-center py-2 md:py-3 px-4 rounded-md shadow-sm text-white bg-red-600 hover:bg-red-700 text-sm font-medium transition duration-150 disabled:opacity-70 disabled:cursor-not-allowed',
    submitStyle: undefined,
  },
};

interface Props {
  variant: 'dark' | 'light';
  values: QuickRegisterValues;
  onChange: (values: QuickRegisterValues) => void;
  onSubmit: () => void;
  loading: boolean;
  error?: string;
  submitLabel: string;
  loadingLabel: string;
}

export default function QuickRegisterForm({ variant, values, onChange, onSubmit, loading, error, submitLabel, loadingLabel }: Props) {
  const s = STYLES[variant];
  const isChild = values.attendeeType === 'CHILD';
  const set = (patch: Partial<QuickRegisterValues>) => onChange({ ...values, ...patch });
  const required = <span className="text-red-400">*</span>;

  return (
    <form onSubmit={e => { e.preventDefault(); onSubmit(); }} className="space-y-4">
      {/* Name */}
      <div className="grid grid-cols-2 gap-3">
        <div>
          <label htmlFor="qr-first" className={s.label}>First name {required}</label>
          <input id="qr-first" type="text" required autoComplete="given-name" value={values.firstName}
            onChange={e => set({ firstName: e.target.value })} className={s.input} />
        </div>
        <div>
          <label htmlFor="qr-last" className={s.label}>Last name {required}</label>
          <input id="qr-last" type="text" required autoComplete="family-name" value={values.lastName}
            onChange={e => set({ lastName: e.target.value })} className={s.input} />
        </div>
      </div>

      {/* Attendee type */}
      <div>
        <p className={s.label}>Attendee type {required}</p>
        <div className="grid grid-cols-2 gap-2">
          {ATTENDEE_OPTIONS.map(([val, label]) => (
            <button key={val} type="button" onClick={() => set({ attendeeType: val })}
              className={`${s.choice} ${values.attendeeType === val ? s.choiceOn : s.choiceOff}`}>
              {label}
            </button>
          ))}
        </div>
      </div>

      {isChild && (
        <div className={s.childNotice}>📌 Phone and email are not required for children.</div>
      )}

      {/* Phone + email (adults only) */}
      {!isChild && (
        <>
          <div>
            <label htmlFor="qr-phone" className={s.label}>Phone number {required}</label>
            <input id="qr-phone" type="tel" autoComplete="tel" value={values.phone}
              onChange={e => set({ phone: e.target.value })}
              placeholder="+234 xxx xxx xxxx" className={s.input} />
          </div>
          <div>
            <label htmlFor="qr-email" className={s.label}>Email <span className={s.optional}>(optional)</span></label>
            <input id="qr-email" type="email" autoComplete="email" value={values.email}
              onChange={e => set({ email: e.target.value })} className={s.input} />
          </div>
        </>
      )}

      {/* Gender */}
      <div>
        <p className={s.label}>Gender {required}</p>
        <div className="flex gap-3">
          {['Male', 'Female'].map(g => (
            <button key={g} type="button" onClick={() => set({ gender: g })}
              className={`flex-1 ${s.choice} ${values.gender === g ? s.choiceOn : s.choiceOff}`}>
              {g}
            </button>
          ))}
        </div>
      </div>

      {/* Address */}
      <div>
        <label htmlFor="qr-address" className={s.label}>Address <span className={s.optional}>(optional)</span></label>
        <input id="qr-address" type="text" autoComplete="street-address" value={values.address}
          onChange={e => set({ address: e.target.value })}
          placeholder="Your church or location" className={s.input} />
      </div>

      {error && (
        <div className={s.errorBox}>
          <p className={s.errorText}>{error}</p>
        </div>
      )}

      <button type="submit" disabled={loading} className={s.submit} style={s.submitStyle}>
        {loading ? loadingLabel : submitLabel}
      </button>
    </form>
  );
}
