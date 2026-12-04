import { useEffect, useState } from 'react';
import { Week } from './pages/Week';
import { People } from './pages/People';
import { Log } from './pages/Log';
import { Settings } from './pages/Settings';
import { SignInGate } from './components/SignInGate';
import { OnboardingQuiz } from './components/OnboardingQuiz';
import { ThemeToggle } from './components/ThemeToggle';
import { api } from './api';

type Tab = 'week' | 'people' | 'log' | 'settings';
const TABS: Tab[] = ['week', 'people', 'log', 'settings'];

export default function App() {
  const [tab, setTab] = useState<Tab>('week');
  const [loading, setLoading] = useState(true);
  const [configured, setConfigured] = useState(false);
  const [connected, setConnected] = useState(false);
  const [email, setEmail] = useState<string | null>(null);
  const [onboardingCompleted, setOnboardingCompleted] = useState(true);

  async function refreshGate() {
    const [calendarStatus, prefs] = await Promise.all([api.calendarStatus(), api.getPreferences()]);
    setConfigured(calendarStatus.configured);
    setConnected(calendarStatus.connected);
    setEmail(calendarStatus.email);
    setOnboardingCompleted(prefs.onboardingCompleted);
    setLoading(false);
  }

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

  return (
    <div className="min-h-screen bg-white dark:bg-gray-900 text-gray-900 dark:text-gray-100 lg:flex">
      <header className="relative border-b border-gray-200 dark:border-gray-700 p-4 text-center text-lg font-semibold lg:hidden">
        🔋 Social Battery
        <ThemeToggle className="absolute right-3 top-1/2 -translate-y-1/2" />
      </header>

      <aside className="hidden lg:flex lg:w-56 lg:flex-shrink-0 lg:flex-col lg:border-r lg:border-gray-200 dark:border-gray-700 lg:p-6">
        <div className="mb-8 flex items-center justify-between text-lg font-semibold">
          🔋 Social Battery
          <ThemeToggle />
        </div>
        <nav className="flex flex-col gap-1">
          {TABS.map((t) => (
            <button
              key={t}
              onClick={() => setTab(t)}
              className={`rounded-md px-3 py-2 text-left text-sm capitalize ${
                tab === t ? 'bg-violet-100 dark:bg-violet-900/40 font-medium text-violet-700 dark:text-violet-300' : 'text-gray-600 dark:text-gray-400 hover:bg-gray-50 dark:hover:bg-gray-700'
              }`}
            >
              {t}
            </button>
          ))}
        </nav>
        {connected && (
          <div className="mt-auto border-t border-gray-200 dark:border-gray-700 pt-3 text-xs text-gray-500 dark:text-gray-400">
            <div className="truncate">{email ?? 'Google account'}</div>
            <button onClick={signOut} className="mt-1 text-violet-600 dark:text-violet-400">
              Sign out
            </button>
          </div>
        )}
      </aside>

      <div className="flex-1 lg:overflow-y-auto">
        <main className="lg:py-8">{page}</main>
        <nav className="fixed bottom-0 left-0 right-0 flex border-t border-gray-200 dark:border-gray-700 bg-white dark:bg-gray-800 lg:hidden">
          {TABS.map((t) => (
            <button
              key={t}
              onClick={() => setTab(t)}
              className={`flex-1 py-3 text-xs capitalize ${tab === t ? 'text-violet-600 dark:text-violet-400 font-medium' : 'text-gray-500 dark:text-gray-400'}`}
            >
              {t}
            </button>
          ))}
        </nav>
        <div className="h-14 lg:hidden" />
      </div>
    </div>
  );
}
