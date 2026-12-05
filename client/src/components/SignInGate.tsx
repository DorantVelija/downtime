import { Icon } from './Icon';

export function SignInGate() {
  return (
    <div className="flex min-h-screen flex-col items-center justify-center gap-6 p-6 text-center">
      <div className="flex h-14 w-14 items-center justify-center rounded-2xl bg-neutral-900 text-white dark:bg-white dark:text-neutral-900">
        <Icon name="bedtime" size={30} fill />
      </div>
      <div>
        <div className="text-xl font-semibold text-neutral-900 dark:text-neutral-100">Downtime</div>
        <div className="mt-1 text-sm text-neutral-500 dark:text-neutral-400">Know your energy before you make plans.</div>
      </div>
      <a
        href="/api/calendar/google/connect"
        className="flex items-center gap-2 rounded-lg border border-neutral-300 dark:border-neutral-600 bg-white dark:bg-neutral-800 px-5 py-2.5 text-sm font-medium text-neutral-700 dark:text-neutral-300 shadow-sm hover:bg-neutral-50 dark:hover:bg-neutral-700"
      >
        <svg width="18" height="18" viewBox="0 0 48 48">
          <path fill="#FFC107" d="M43.6 20.5H42V20H24v8h11.3C33.9 32.4 29.4 35 24 35c-6.6 0-12-5.4-12-12s5.4-12 12-12c3.1 0 5.9 1.1 8 3l5.7-5.7C34.5 5 29.5 3 24 3 12.4 3 3 12.4 3 24s9.4 21 21 21 21-9.4 21-21c0-1.2-.1-2.3-.4-3.5z"/>
          <path fill="#FF3D00" d="M6.3 14.7l6.6 4.8C14.5 15.1 18.9 12 24 12c3.1 0 5.9 1.1 8 3l5.7-5.7C34.5 6 29.5 4 24 4c-7.7 0-14.3 4.3-17.7 10.7z"/>
          <path fill="#4CAF50" d="M24 44c5.4 0 10.3-1.8 14.1-5l-6.5-5.5C29.5 35.1 26.9 36 24 36c-5.4 0-9.9-3.6-11.4-8.5l-6.6 5.1C9.6 39.8 16.2 44 24 44z"/>
          <path fill="#1976D2" d="M43.6 20.5H42V20H24v8h11.3c-1.1 3.1-3.4 5.6-6.3 7l6.5 5.5C38.9 38 42 32.1 42 24c0-1.2-.1-2.3-.4-3.5z"/>
        </svg>
        Sign in with Google
      </a>
      <div className="text-xs text-neutral-400 dark:text-neutral-500">
        Your data stays on this computer.
      </div>
    </div>
  );
}
