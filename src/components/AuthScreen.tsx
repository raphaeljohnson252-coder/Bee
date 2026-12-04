import { useState } from 'react';
import { setPersistence, signInWithPopup } from 'firebase/auth';
import {
  ArrowRight,
  Brain,
  ExternalLink,
  Film,
  Image as ImageIcon,
  Link2,
  Mic,
  ShieldCheck,
} from 'lucide-react';
import {
  auth,
  browserPopupRedirectResolver,
  googleProvider,
  inMemoryPersistence,
} from '../firebase';
import { BabyLionAvatar } from './AchieverCompanion';

function formatAuthError(code: string, rawMessage?: string): { message: string; showNewTabHint: boolean } {
  switch (code) {
    case 'auth/popup-blocked':
      return {
        message: 'Your browser blocked the Google sign-in window. Allow pop-ups or open Achievers Ai in a full tab to sign up.',
        showNewTabHint: true,
      };
    case 'auth/unauthorized-domain':
      return {
        message: 'This preview address is not authorized for Google sign-in. Open the main app URL in a new tab to continue.',
        showNewTabHint: true,
      };
    case 'auth/web-storage-unsupported':
    case 'auth/operation-not-supported-in-this-environment':
      return {
        message: 'Your browser is restricting sign-in storage inside an embedded preview. Open Achievers Ai in a new tab to sign up.',
        showNewTabHint: true,
      };
    case 'auth/network-request-failed':
      return {
        message: 'Network error while connecting to Google sign-in. Check your connection and try again.',
        showNewTabHint: false,
      };
    case 'auth/internal-error':
      return {
        message: 'Google sign-in could not complete inside this frame. Try again or open Achievers Ai in a new tab.',
        showNewTabHint: true,
      };
    case 'auth/operation-not-allowed':
      return {
        message: 'Google sign-in is not currently enabled on this project.',
        showNewTabHint: false,
      };
    default:
      return {
        message: rawMessage
          ? `Could not complete sign-in (${code || 'error'}). Try again or open in a new tab.`
          : 'Unable to complete sign-in. Please try again.',
        showNewTabHint: true,
      };
  }
}

export function AuthScreen() {
  const [mode, setMode] = useState<'login' | 'signup'>('login');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<{ message: string; showNewTabHint: boolean } | null>(null);

  async function handleGoogleAuth() {
    if (busy) return;
    setBusy(true);
    setError(null);
    try {
      await signInWithPopup(auth, googleProvider, browserPopupRedirectResolver);
    } catch (err) {
      const code = (err as { code?: string })?.code || '';
      if (code === 'auth/popup-closed-by-user' || code === 'auth/cancelled-popup-request') {
        setError(null);
        return;
      }

      // If browser blocks third-party storage in an embedded iframe, fall back to in-memory persistence and retry once
      if (
        code === 'auth/web-storage-unsupported' ||
        code === 'auth/operation-not-supported-in-this-environment'
      ) {
        try {
          await setPersistence(auth, inMemoryPersistence);
          await signInWithPopup(auth, googleProvider, browserPopupRedirectResolver);
          return;
        } catch (retryErr) {
          const retryCode = (retryErr as { code?: string })?.code || code;
          if (
            retryCode === 'auth/popup-closed-by-user' ||
            retryCode === 'auth/cancelled-popup-request'
          ) {
            setError(null);
            return;
          }
          setError(
            formatAuthError(
              retryCode,
              retryErr instanceof Error ? retryErr.message : undefined
            )
          );
          return;
        }
      }

      setError(formatAuthError(code, err instanceof Error ? err.message : undefined));
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="min-h-screen w-full bg-white text-[#111827] grid grid-cols-1 lg:grid-cols-2">
      {/* Left Column: Clean Pure-White Sign In / Sign Up Panel */}
      <div className="flex flex-col justify-between p-6 sm:p-10 lg:p-14">
        <header className="flex items-center justify-between">
          <span className="font-[var(--font-display)] text-lg font-bold tracking-tight text-[#111827] whitespace-nowrap">
            Achievers Ai
          </span>
          <div className="flex items-center gap-1 p-1 bg-[#F3F4F6] rounded-full">
            <button
              type="button"
              onClick={() => {
                setMode('login');
                setError(null);
              }}
              className={`px-3.5 py-1.5 text-xs font-medium rounded-full transition-colors whitespace-nowrap cursor-pointer ${
                mode === 'login'
                  ? 'bg-white text-[#111827] shadow-xs'
                  : 'text-[#6B7280] hover:text-[#111827]'
              }`}
            >
              Log in
            </button>
            <button
              type="button"
              onClick={() => {
                setMode('signup');
                setError(null);
              }}
              className={`px-3.5 py-1.5 text-xs font-medium rounded-full transition-colors whitespace-nowrap cursor-pointer ${
                mode === 'signup'
                  ? 'bg-white text-[#111827] shadow-xs'
                  : 'text-[#6B7280] hover:text-[#111827]'
              }`}
            >
              Sign up
            </button>
          </div>
        </header>

        <div className="w-full max-w-sm mx-auto my-12 space-y-7">
          <div className="flex flex-col items-center text-center space-y-3">
            <div className="w-24 h-24 rounded-full overflow-hidden border border-[#EAECEF] bg-[#FFFDF7] shadow-[0_2px_12px_rgba(0,0,0,0.04)]">
              <BabyLionAvatar mood={busy ? 'thinking' : 'idle'} />
            </div>
            <div className="space-y-1.5">
              <h1
                className="font-[var(--font-display)] text-2xl sm:text-3xl font-bold tracking-tight text-[#111827]"
                style={{ textWrap: 'balance' }}
              >
                {mode === 'login' ? 'Welcome back' : 'Create your workspace'}
              </h1>
              <p className="text-sm text-[#6B7280] leading-relaxed">
                {mode === 'login'
                  ? 'Sign in to continue with Leo, your saved chat history, memory, and scheduled tasks.'
                  : 'Start with a private workspace synced to your Google account—ready in seconds.'}
              </p>
            </div>
          </div>

          <div className="space-y-3">
            <button
              type="button"
              disabled={busy}
              onClick={handleGoogleAuth}
              className="w-full flex items-center justify-center gap-3 px-5 py-3.5 rounded-full bg-[#111827] hover:bg-[#1F2937] text-white text-sm font-medium transition-colors disabled:opacity-60 cursor-pointer"
            >
              <svg className="w-4 h-4 shrink-0" viewBox="0 0 24 24" aria-hidden="true">
                <path
                  fill="#FFFFFF"
                  d="M21.35 11.1h-9.18v2.92h5.27c-.23 1.48-1.73 4.35-5.27 4.35-3.17 0-5.76-2.62-5.76-5.87s2.59-5.87 5.76-5.87c1.81 0 3.02.77 3.71 1.43l2.53-2.44C16.79 4.1 14.69 3.2 12.17 3.2 7.21 3.2 3.2 7.21 3.2 12.5s4.01 9.3 8.97 9.3c5.18 0 8.61-3.64 8.61-8.77 0-.59-.07-1.05-.15-1.48l.72-.45z"
                />
              </svg>
              <span>
                {busy
                  ? 'Connecting...'
                  : mode === 'login'
                  ? 'Continue with Google'
                  : 'Sign up with Google'}
              </span>
              {!busy && <ArrowRight className="w-4 h-4 shrink-0" />}
            </button>

            {error && (
              <div
                role="alert"
                className="px-4 py-3 rounded-xl bg-red-50 border border-red-200 text-xs text-red-700 leading-relaxed space-y-2"
              >
                <p>{error.message}</p>
                {error.showNewTabHint && (
                  <a
                    href={window.location.href}
                    target="_blank"
                    rel="noopener noreferrer"
                    className="inline-flex items-center gap-1.5 font-semibold text-red-800 hover:underline"
                  >
                    <span>Open Achievers Ai in a new tab</span>
                    <ExternalLink className="w-3.5 h-3.5" />
                  </a>
                )}
              </div>
            )}
          </div>

          <div className="pt-4 border-t border-[#F3F4F6] text-center space-y-2">
            <p className="text-xs text-[#6B7280]">
              {mode === 'login' ? "Don't have an account yet?" : 'Already have an account?'}{' '}
              <button
                type="button"
                onClick={() => {
                  setMode(mode === 'login' ? 'signup' : 'login');
                  setError(null);
                }}
                className="font-semibold text-[#111827] hover:underline cursor-pointer"
              >
                {mode === 'login' ? 'Sign up' : 'Log in'}
              </button>
            </p>
            <div className="inline-flex items-center gap-1.5 text-[11px] text-[#9CA3AF]">
              <ShieldCheck className="w-3.5 h-3.5" />
              <span>Private account sync · Vault-encrypted credentials</span>
            </div>
          </div>
        </div>

        <footer className="flex items-center justify-between text-xs text-[#9CA3AF]">
          <span>Achievers Ai</span>
          <span>Persistent personal AI workspace</span>
        </footer>
      </div>

      {/* Right Column: Calm Architectural Product Showcase */}
      <div className="hidden lg:flex flex-col justify-between bg-[#F7F7F8] border-l border-[#EFEFEF] p-14">
        <div className="text-xs font-medium text-[#6B7280]">
          Workspace overview · Powered by Gemini 4
        </div>

        <div className="max-w-lg mx-auto w-full space-y-8">
          <div className="space-y-3">
            <h2
              className="font-[var(--font-display)] text-3xl font-bold tracking-tight text-[#111827] leading-tight"
              style={{ textWrap: 'balance' }}
            >
              One calm workspace for voice, visual creation, links, and client growth.
            </h2>
            <p className="text-sm text-[#4B5563] leading-relaxed">
              Speak directly to Leo, verify any live URL, generate custom brand visuals and animated video reels, and keep every scouted client and standing rule organized in persistent memory.
            </p>
          </div>

          {/* Clean unboxed feature list separated by hairlines (Zero nested card clutter) */}
          <div className="divide-y divide-[#E5E7EB] border-y border-[#E5E7EB]">
            <div className="py-4 flex items-start gap-3.5">
              <Mic className="w-4 h-4 text-[#111827] mt-0.5 shrink-0" />
              <div>
                <div className="text-sm font-semibold text-[#111827]">
                  Voice microphone & spoken replies
                </div>
                <div className="text-xs text-[#6B7280] mt-0.5">
                  Dictate prompts hands-free and listen to Leo read back crisp answers.
                </div>
              </div>
            </div>

            <div className="py-4 flex items-start gap-3.5">
              <div className="flex items-center gap-1 mt-0.5 shrink-0 text-[#111827]">
                <ImageIcon className="w-4 h-4" />
                <Film className="w-4 h-4" />
              </div>
              <div>
                <div className="text-sm font-semibold text-[#111827]">
                  Prompt-to-image & motion video studio
                </div>
                <div className="text-xs text-[#6B7280] mt-0.5">
                  Generate downloadable high-DPI graphics and 4-scene animated `.webm` video reels inline.
                </div>
              </div>
            </div>

            <div className="py-4 flex items-start gap-3.5">
              <Link2 className="w-4 h-4 text-[#111827] mt-0.5 shrink-0" />
              <div>
                <div className="text-sm font-semibold text-[#111827]">
                  Live URL verification & client scouting
                </div>
                <div className="text-xs text-[#6B7280] mt-0.5">
                  Inspect any link properly and automatically catalog client leads into Curated Memory.
                </div>
              </div>
            </div>

            <div className="py-4 flex items-start gap-3.5">
              <Brain className="w-4 h-4 text-[#111827] mt-0.5 shrink-0" />
              <div>
                <div className="text-sm font-semibold text-[#111827]">
                  Standing rules, schedules & secure Vault
                </div>
                <div className="text-xs text-[#6B7280] mt-0.5">
                  Automate recurring tasks, track goals, and keep API credentials encrypted outside chat.
                </div>
              </div>
            </div>
          </div>
        </div>

        <div className="flex items-center gap-3">
          <div className="w-10 h-10 rounded-full overflow-hidden border border-[#E5E7EB] bg-white shrink-0">
            <BabyLionAvatar mood="creating" size="sm" />
          </div>
          <div className="text-xs text-[#4B5563]">
            <span className="font-semibold text-[#111827]">Leo</span> sits at his desk and shows live status for every task he executes.
          </div>
        </div>
      </div>
    </div>
  );
}
