'use client';

import React, { useState } from 'react';
import Link from 'next/link';
import QuickRegisterForm, { EMPTY_QUICK_REGISTER, type QuickRegisterValues } from '@/components/registration/QuickRegisterForm';

/**
 * Registration — the same quick form attendees get after scanning the QR code
 * and choosing "I'm new", but this one only registers them. Checking in happens
 * at the venue, by scanning the QR code each day.
 */

type Screen = 'form' | 'found-contact' | 'found-child' | 'done';

export default function Register() {
  const [form, setForm] = useState<QuickRegisterValues>(EMPTY_QUICK_REGISTER);
  const [screen, setScreen] = useState<Screen>('form');
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState('');
  const [registeredName, setRegisteredName] = useState('');

  // registerAnyway: a child with this name exists and the parent said it's a different child
  async function submit(registerAnyway = false) {
    setLoading(true); setError('');
    try {
      const res = await fetch('/api/auth/register', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ ...form, registerAnyway }),
      });
      const d = await res.json();
      if (!res.ok) { setError(d.error ?? 'Registration failed'); setScreen('form'); return; }
      if (d.found) { setScreen(d.matchedOn === 'name' ? 'found-child' : 'found-contact'); return; }
      setRegisteredName(d.fullName);
      setScreen('done');
    } catch {
      setError('Could not reach the server. Please check your connection and try again.');
      setScreen('form');
    } finally {
      setLoading(false);
    }
  }

  const startOver = () => { setForm(EMPTY_QUICK_REGISTER); setError(''); setScreen('form'); };
  const childName = `${form.firstName} ${form.lastName}`.trim();

  // ── Registered ──────────────────────────────────────────────────────
  if (screen === 'done') return (
    <div className="w-full text-center">
      <div className="mx-auto mb-5 w-16 h-16 rounded-full bg-green-100 flex items-center justify-center">
        <svg className="w-8 h-8 text-green-600" fill="none" viewBox="0 0 24 24" stroke="currentColor">
          <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2.5} d="M5 13l4 4L19 7" />
        </svg>
      </div>
      <h1 className="text-2xl font-bold text-gray-900 mb-2">You&apos;re registered!</h1>
      <p className="text-gray-700 font-medium mb-4">{registeredName}</p>
      <div className="bg-gray-50 border border-gray-200 rounded-lg p-4 text-sm text-gray-600 mb-6">
        See you at EGC 2026, 11–13 December. When you arrive, <strong className="text-gray-800">scan the QR code at the entrance</strong> to check in each day.
      </div>
      <div className="flex flex-col gap-3">
        <button onClick={startOver} className="w-full py-2.5 rounded-md border border-gray-300 text-gray-700 text-sm font-medium hover:bg-gray-50">
          Register someone else
        </button>
        <Link href="/" className="w-full py-2.5 rounded-md bg-red-600 text-white text-sm font-medium hover:bg-red-700">
          Back to home
        </Link>
      </div>
    </div>
  );

  // ── Phone/email already registered ──────────────────────────────────
  if (screen === 'found-contact') return (
    <div className="w-full text-center">
      <div className="text-4xl mb-3">👋</div>
      <h1 className="text-2xl font-bold text-gray-900 mb-2">You&apos;re already registered</h1>
      <p className="text-gray-600 text-sm mb-6">
        This phone number or email is already registered for the conference, so there&apos;s no need to register again.
        When you arrive, scan the QR code at the entrance and choose <strong>&quot;I&apos;ve registered before&quot;</strong> to check in.
      </p>
      <div className="flex flex-col gap-3">
        <button onClick={() => setScreen('form')} className="w-full py-2.5 rounded-md border border-gray-300 text-gray-700 text-sm font-medium hover:bg-gray-50">
          That&apos;s not me — change my details
        </button>
        <Link href="/" className="w-full py-2.5 rounded-md bg-red-600 text-white text-sm font-medium hover:bg-red-700">
          Back to home
        </Link>
      </div>
    </div>
  );

  // ── A child with this name already exists ───────────────────────────
  if (screen === 'found-child') return (
    <div className="w-full text-center">
      <div className="text-4xl mb-3">🧒</div>
      <h1 className="text-2xl font-bold text-gray-900 mb-2">Is this your child?</h1>
      <p className="text-gray-600 text-sm mb-6">
        A child named <strong className="text-gray-800">{childName}</strong> is already registered.
        If that&apos;s your child, there&apos;s no need to register them again.
      </p>
      <div className="flex flex-col gap-3">
        <Link href="/" className="w-full py-2.5 rounded-md bg-red-600 text-white text-sm font-medium hover:bg-red-700">
          Yes, that&apos;s my child
        </Link>
        <button onClick={() => submit(true)} disabled={loading}
          className="w-full py-2.5 rounded-md border border-gray-300 text-gray-700 text-sm font-medium hover:bg-gray-50 disabled:opacity-60">
          {loading ? 'Registering…' : 'No, this is a different child — register them'}
        </button>
      </div>
    </div>
  );

  // ── Form ────────────────────────────────────────────────────────────
  return (
    <div className="w-full pb-4">
      <div className="mb-6 text-center">
        <h1 className="text-2xl md:text-3xl font-bold text-gray-900 mb-2">Register for EGC 2026</h1>
        <p className="text-gray-600">Quick registration — takes under a minute</p>
      </div>

      <QuickRegisterForm
        variant="light"
        values={form}
        onChange={setForm}
        onSubmit={() => submit()}
        loading={loading}
        error={error}
        submitLabel="Register"
        loadingLabel="Registering…"
      />

      <div className="mt-6 text-center">
        <p className="text-sm text-gray-600">
          Already have an account?{' '}
          <Link href="/login" className="font-medium text-red-600 hover:text-red-500">Sign in</Link>
        </p>
      </div>
    </div>
  );
}
