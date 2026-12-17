import { Eye, EyeOff } from 'lucide-react';
import { Brand } from '../components/Brand';
import { useEffect, useState, type FormEvent, type ReactNode } from 'react';
import { Button, Input, Label } from '../components/ui';
import { ExecutiveWorkspace } from '../views/ExecutiveWorkspace';
import { apiFetch } from './api';

export function SessionGate({ children }: { children: ReactNode }) {
  const [session, setSession] = useState<'checking' | 'signed-in' | 'signed-out'>('checking');
  const [role, setRole] = useState<string>();
  const [error, setError] = useState('');
  const [invite, setInvite] = useState(() => new URLSearchParams(window.location.hash.slice(1)).get('invite'));
  const [reset, setReset] = useState(() => new URLSearchParams(window.location.hash.slice(1)).get('reset'));
  const [requestReset, setRequestReset] = useState(false);
  const [message, setMessage] = useState('');
  const [pending, setPending] = useState(false);
  const [visible, setVisible] = useState(false);

  useEffect(() => {
    const controller = new AbortController();
    if (invite || reset) {
      setSession('signed-out');
      window.history.replaceState(null, '', window.location.pathname + window.location.search);
      return;
    }
    void apiFetch<{ role: string }>('/auth/me', { signal: controller.signal }).then(
      identity => { if (!controller.signal.aborted) { setRole(identity.role); setSession('signed-in'); } },
      () => { if (!controller.signal.aborted) setSession('signed-out'); },
    );
    return () => controller.abort();
  }, [invite, reset]);

  useEffect(() => {
    if (session !== 'signed-in' || role !== 'executive') return;
    const controller = new AbortController();
    const check = () => void apiFetch('/auth/me', { signal: controller.signal }).catch(error => {
      if (!controller.signal.aborted && error instanceof Error && /^API (401|403):/.test(error.message)) {
        setSession('signed-out');
        setRole(undefined);
      }
    });
    const timer = setInterval(check, 5000);
    window.addEventListener('focus', check);
    return () => { controller.abort(); clearInterval(timer); window.removeEventListener('focus', check); };
  }, [role, session]);

  async function signIn(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const fields = new FormData(event.currentTarget);
    setError('');
    setMessage('');
    setPending(true);
    try {
      if (requestReset) {
        await apiFetch('/auth/request-password-reset', {
          method: 'POST', body: JSON.stringify({ email: fields.get('email') }),
        });
        setRequestReset(false);
        setMessage('If this address has an account, a reset link will arrive by email.');
        return;
      }
      if (reset) {
        await apiFetch('/auth/reset-password', {
          method: 'POST', body: JSON.stringify({ token: reset, newPassword: fields.get('password') }),
        });
        setReset(null);
        setMessage('Password updated. Sign in with your new password.');
        return;
      }
      if (invite) {
        const accepted = await apiFetch<{ email: string }>('/auth/accept-invitation', {
          method: 'POST',
          body: JSON.stringify({ token: invite, name: fields.get('name'), password: fields.get('password') }),
        });
        fields.set('email', accepted.email);

      }
      const identity = await apiFetch<{ role: string }>('/auth/login', {
        method: 'POST',
        body: JSON.stringify({ email: fields.get('email'), password: fields.get('password') }),
      });
      setRole(identity.role);
      setSession('signed-in');
    } catch {
      if (reset || requestReset) setError('Could not complete password reset.');
      else setError(invite ? 'Could not accept the invitation or sign in. Contact your administrator.' : 'Sign-in failed. Check your credentials or contact your administrator.');
    } finally {
      setPending(false);
    }
  }

  if (session === 'signed-in') {
    if (role === 'executive') return <ExecutiveWorkspace />;
    if (role !== 'admin' && role !== 'owner') return <p>Account unavailable. Sign in again.</p>;
    return children;
  }
  if (session === 'checking') return <p role="status" className="p-6">Checking session…</p>;

  const action = invite ? 'Accept invitation' : reset ? 'Reset password' : requestReset ? 'Send reset link' : 'Sign in';
  const heading = invite ? 'Accept workspace invitation' : reset || requestReset ? 'Reset password' : 'Sign in to your workspace';

  return (
    <main className="grid min-h-screen place-items-center bg-background p-6 text-foreground">
      <form onSubmit={signIn} className="w-full max-w-sm space-y-4 rounded-lg border bg-card p-6">
        <Brand />
        <h1 className="text-xl font-semibold">{heading}</h1>
        {invite ? (
          <div className="space-y-2">
            <Label htmlFor="name">Your name</Label>
            <Input id="name" name="name" autoComplete="name" minLength={2} required />
          </div>
        ) : reset ? null : (
          <div className="space-y-2">
            <Label htmlFor="email">Email</Label>
            <Input id="email" name="email" type="email" autoComplete="username" required />
          </div>
        )}
        {!requestReset && <div className="space-y-2">
          <Label htmlFor="password">Password</Label>
          <div className="relative">
            <Input id="password" className="pr-12" name="password" type={visible ? 'text' : 'password'} autoComplete={invite || reset ? 'new-password' : 'current-password'} minLength={invite || reset ? 14 : undefined} required />
            <button type="button" className="absolute inset-y-0 right-0 grid w-11 place-items-center rounded-md text-muted-foreground hover:text-foreground focus-visible:ring-2" aria-label={visible ? 'Hide password' : 'Show password'} aria-pressed={visible} onClick={() => setVisible(v => !v)}>
              {visible ? <EyeOff size={18}/> : <Eye size={18}/>}
            </button>
          </div>
        </div>}
        {message && <p role="status" className="text-sm">{message}</p>}
        {error && <p role="alert" className="text-sm text-destructive">{error}</p>}
        <Button className="w-full" type="submit" disabled={pending}>{pending ? 'Signing in…' : 'Sign in'}</Button>
        {!invite && !reset && (
          <Button type="button" variant="ghost" onClick={() => { setVisible(false); setRequestReset(!requestReset); setError(''); setMessage(''); }}>
            {requestReset ? 'Back to sign in' : 'Forgot password'}
          </Button>
        )}
      </form>
    </main>
  );
}
