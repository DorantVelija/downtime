import { useEffect, useState } from 'react';
import { Week } from './pages/Week';
import { People } from './pages/People';
import { Log } from './pages/Log';
import { Settings } from './pages/Settings';
import { SignInGate } from './components/SignInGate';
import { OnboardingQuiz } from './components/OnboardingQuiz';
import { ThemeToggle } from './components/ThemeToggle';
import { api } from './api';
import { VoiceAssistant } from './components/VoiceAssistant';
import { NotificationCenter } from './components/NotificationCenter';
import { PlanSheets } from './components/PlanSheets';
import { OPEN_RATING } from './appEvents';
import { Icon } from './components/Icon';

type Tab = 'week' | 'people' | 'log' | 'settings';
const TABS: Tab[] = ['week', 'people', 'log', 'settings'];

export default function App() {
  // A link like /#people opens that tab directly.
  const [tab, setTab] = useState<Tab>(() => {
    const h = window.location.hash.slice(1) as Tab;
    return TABS.includes(h) ? h : 'week';
  });
  const [loading, setLoading] = useState(true);
  const [configured, setConfigured] = useState(false);
  const [connected, setConnected] = useState(false);
  const [email, setEmail] = useState<string | null>(null);
  const [onboardingCompleted, setOnboardingCompleted] = useState(true);
  const [voiceConfigured, setVoiceConfigured] = useState(false);

  async function refreshGate() {
    const [calendarStatus, prefs] = await Promise.all([api.calendarStatus(), api.getPreferences()]);
    setConfigured(calendarStatus.configured);
    setConnected(calendarStatus.connected);
    setEmail(calendarStatus.email);
    setOnboardingCompleted(prefs.onboardingCompleted);
    setLoading(false);
  }

  // "Rate now" from a notification works from any tab: jump to Week, which opens the sheet.
  useEffect(() => {
    const goToWeek = () => setTab('week');
    window.addEventListener(OPEN_RATING, goToWeek);
    api
      .voiceStatus()
      .then((s) => setVoiceConfigured(s.configured))
      .catch(() => undefined);
    return () => window.removeEventListener(OPEN_RATING, goToWeek);
  }, []);

  useEffect(() => {
    refreshGate();
    if (new URLSearchParams(window.location.search).get('calendar') === 'connected') {
      window.history.replaceState({}, '', window.location.pathname);
    }
  }, []);

  async function signOut() {
    await api.disconnectCalendar();
    setConnected(false);
    setEmail(null);
  }

  if (loading) return null;

  // Google sign-in doubles as the login: if a client is configured but no account is
  // connected yet, the app is gated behind "Sign in with Google". Without credentials
  // configured at all, there's nothing to gate behind, so the app runs unauthenticated.
  if (configured && !connected) {
    return <SignInGate />;
  }

  // Right after account creation (first sign-in), a short quiz personalizes starting
  // predictions. It's never required again, and everything it sets stays editable in
  // Settings — this is only to avoid empty/default predictions on day one.
  if (!onboardingCompleted) {
    return <OnboardingQuiz onDone={() => setOnboardingCompleted(true)} />;
  }

  const page =
    tab === 'week' ? <Week /> : tab === 'people' ? <People /> : tab === 'log' ? <Log /> : <Settings />;

  const NAV: Record<Tab, { label: string; icon: string }> = {
    week: { label: 'Week', icon: 'calendar_view_week' },
    people: { label: 'People', icon: 'group' },
    log: { label: 'Log', icon: 'history' },
    settings: { label: 'Settings', icon: 'tune' },
  };

  const Logo = () => (
    <div className="flex items-center gap-2 text-[15px] font-semibold tracking-tight">
      <span className="flex h-7 w-7 items-center justify-center rounded-lg bg-neutral-900 text-white dark:bg-white dark:text-neutral-900">
        <Icon name="bedtime" size={16} fill />
      </span>
      Downtime
    </div>
  );

  return (
    <div className="min-h-screen text-neutral-900 dark:text-neutral-100 lg:flex">
      <header className="sticky top-0 z-30 flex items-center justify-between border-b border-black/5 bg-[#f7f7f5]/80 px-4 py-3 backdrop-blur dark:border-white/10 dark:bg-[#0c0c0d]/80 lg:hidden">
        <Logo />
        <ThemeToggle />
      </header>

      <aside className="hidden lg:sticky lg:top-0 lg:flex lg:h-screen lg:w-60 lg:flex-shrink-0 lg:flex-col lg:px-5 lg:py-6">
        <div className="mb-8 flex items-center justify-between px-2">
          <Logo />
          <ThemeToggle />
        </div>
        <nav className="flex flex-col gap-0.5">
          {TABS.map((t) => (
            <button
              key={t}
              onClick={() => setTab(t)}
              className={`flex items-center gap-3 rounded-xl px-3 py-2 text-left text-sm transition ${
                tab === t
                  ? 'bg-white font-medium text-neutral-900 shadow-sm ring-1 ring-black/5 dark:bg-neutral-900 dark:text-white dark:ring-white/10'
                  : 'text-neutral-500 hover:text-neutral-900 dark:text-neutral-400 dark:hover:text-white'
              }`}
            >
              <Icon name={NAV[t].icon} size={20} fill={tab === t} />
              {NAV[t].label}
            </button>
          ))}
        </nav>
        {connected && (
          <div className="mt-auto px-3 text-xs text-neutral-400">
            <div className="truncate">{email ?? 'Google account'}</div>
            <button onClick={signOut} className="mt-1 text-neutral-600 hover:underline dark:text-neutral-300">
              Sign out
            </button>
          </div>
        )}
      </aside>

      <div className="min-w-0 flex-1">
        <main className="pb-24 lg:py-6 lg:pb-10">{page}</main>
        <nav className="fixed bottom-0 left-0 right-0 z-30 flex border-t border-black/5 bg-white/90 pb-[env(safe-area-inset-bottom)] backdrop-blur dark:border-white/10 dark:bg-neutral-950/90 lg:hidden">
          {TABS.map((t) => (
            <button
              key={t}
              onClick={() => setTab(t)}
              className={`flex flex-1 flex-col items-center gap-0.5 py-2 text-[11px] ${
                tab === t ? 'font-medium text-neutral-900 dark:text-white' : 'text-neutral-400'
              }`}
            >
              <Icon name={NAV[t].icon} size={22} fill={tab === t} />
              {NAV[t].label}
            </button>
          ))}
        </nav>
      </div>

      <NotificationCenter voiceConfigured={voiceConfigured} />
      <PlanSheets />
      <VoiceAssistant />
    </div>
  );
}
