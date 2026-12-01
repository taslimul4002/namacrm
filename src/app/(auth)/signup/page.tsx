'use client';

import { Suspense, useEffect, useState } from 'react';
import Link from 'next/link';
import { useSearchParams } from 'next/navigation';
import { useTranslations } from 'next-intl';
import { CheckCircle, Mail, MessageSquare, UsersRound } from 'lucide-react';

import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import {
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
} from '@/components/ui/card';
import { toPeekResult, type PeekOk } from '@/lib/auth/peek-result';

type PageState = 'loading' | 'ready' | 'invalid' | 'needs-invite' | 'done';

export default function SignupPage() {
  return (
    <Suspense fallback={null}>
      <SignupPageInner />
    </Suspense>
  );
}

function SignupPageInner() {
  const searchParams = useSearchParams();
  const token = searchParams.get('invite');
  const t = useTranslations('SignupPage');
  const [invitation, setInvitation] = useState<PeekOk | null>(null);
  const [state, setState] = useState<PageState>(
    token ? 'loading' : 'needs-invite'
  );
  const [fullName, setFullName] = useState('');
  const [password, setPassword] = useState('');
  const [confirmPassword, setConfirmPassword] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [loading, setLoading] = useState(false);

  useEffect(() => {
    if (!token) {
      setState('needs-invite');
      return;
    }

    let cancelled = false;
    fetch(`/api/invitations/${encodeURIComponent(token)}/peek`, {
      cache: 'no-store',
    })
      .then(async (response) =>
        toPeekResult(response.status, await response.json().catch(() => null))
      )
      .then((result) => {
        if (cancelled) return;
        if (!result.ok) {
          setState('invalid');
          return;
        }
        setInvitation(result);
        setState('ready');
      })
      .catch((cause: unknown) => {
        console.error('[SignupPage] invitation lookup failed', {
          name: cause instanceof Error ? cause.name : 'UnknownError',
        });
        if (!cancelled) setState('invalid');
      });

    return () => {
      cancelled = true;
    };
  }, [token]);

  const handleSignup = async (event: React.FormEvent) => {
    event.preventDefault();
    setError(null);
    if (!token || !invitation) return;
    if (password !== confirmPassword) {
      setError(t('passwordsMismatch'));
      return;
    }
    if (password.length < 8 || password.length > 128) {
      setError(t('passwordTooShort'));
      return;
    }

    setLoading(true);
    try {
      const response = await fetch(
        `/api/invitations/${encodeURIComponent(token)}/accept`,
        {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ name: fullName, password }),
        }
      );
      if (!response.ok) {
        const payload = (await response.json().catch(() => null)) as {
          error?: string;
        } | null;
        setError(payload?.error || t('signupFailed'));
        return;
      }
      setState('done');
    } catch (cause) {
      console.error('[SignupPage] invitation acceptance failed', {
        name: cause instanceof Error ? cause.name : 'UnknownError',
      });
      setError(t('signupFailed'));
    } finally {
      setLoading(false);
    }
  };

  const linkToLogin = (
    <Link href="/login">
      <Button
        variant="outline"
        className="border-border text-muted-foreground hover:bg-muted hover:text-foreground w-full"
      >
        {t('backToSignIn')}
      </Button>
    </Link>
  );

  if (state === 'loading') {
    return (
      <div className="bg-background flex min-h-screen items-center justify-center px-4">
        <p className="text-muted-foreground text-sm">
          {t('checkingInvitation')}
        </p>
      </div>
    );
  }

  if (state === 'done') {
    return (
      <div className="bg-background flex min-h-screen items-center justify-center px-4">
        <Card className="border-border bg-card w-full max-w-md">
          <CardHeader className="items-center text-center">
            <div className="bg-primary/10 mb-2 flex h-12 w-12 items-center justify-center rounded-xl">
              <CheckCircle className="text-primary h-6 w-6" />
            </div>
            <CardTitle className="text-foreground text-xl">
              {t('accountCreatedTitle')}
            </CardTitle>
            <CardDescription className="text-muted-foreground">
              {t('accountCreatedDesc')}
            </CardDescription>
          </CardHeader>
          <CardContent>{linkToLogin}</CardContent>
        </Card>
      </div>
    );
  }

  if (state === 'needs-invite' || state === 'invalid') {
    return (
      <div className="bg-background flex min-h-screen items-center justify-center px-4">
        <Card className="border-border bg-card w-full max-w-md">
          <CardHeader className="items-center text-center">
            <div className="bg-primary/10 mb-2 flex h-12 w-12 items-center justify-center rounded-xl">
              <Mail className="text-primary h-6 w-6" />
            </div>
            <CardTitle className="text-foreground text-xl">
              {state === 'needs-invite'
                ? t('inviteRequiredTitle')
                : t('invalidInvitationTitle')}
            </CardTitle>
            <CardDescription className="text-muted-foreground">
              {state === 'needs-invite'
                ? t('inviteRequiredDesc')
                : t('invalidInvitationDesc')}
            </CardDescription>
          </CardHeader>
          <CardContent>{linkToLogin}</CardContent>
        </Card>
      </div>
    );
  }

  return (
    <div className="bg-background flex min-h-screen items-center justify-center px-4">
      <Card className="border-border bg-card w-full max-w-md">
        <CardHeader className="items-center text-center">
          <div className="bg-primary/10 mb-2 flex h-12 w-12 items-center justify-center rounded-xl">
            {invitation ? (
              <UsersRound className="text-primary h-6 w-6" />
            ) : (
              <MessageSquare className="text-primary h-6 w-6" />
            )}
          </div>
          <CardTitle className="text-foreground text-xl">
            {t('titleJoin')}
          </CardTitle>
          <CardDescription className="text-muted-foreground">
            {t('descJoin')}
          </CardDescription>
        </CardHeader>
        <CardContent>
          <form onSubmit={handleSignup} className="flex flex-col gap-4">
            {error && (
              <div className="rounded-lg border border-red-500/20 bg-red-500/10 px-4 py-3 text-sm text-red-400">
                {error}
              </div>
            )}

            <div className="flex flex-col gap-2">
              <Label htmlFor="fullName" className="text-muted-foreground">
                {t('fullNameLabel')}
              </Label>
              <Input
                id="fullName"
                type="text"
                value={fullName}
                onChange={(event) => setFullName(event.target.value)}
                maxLength={120}
                required
              />
            </div>

            <div className="flex flex-col gap-2">
              <Label htmlFor="email" className="text-muted-foreground">
                {t('emailLabel')}
              </Label>
              <Input
                id="email"
                type="email"
                value={invitation?.email ?? ''}
                readOnly
                required
              />
            </div>

            <div className="flex flex-col gap-2">
              <Label htmlFor="password" className="text-muted-foreground">
                {t('passwordLabel')}
              </Label>
              <Input
                id="password"
                type="password"
                autoComplete="new-password"
                value={password}
                onChange={(event) => setPassword(event.target.value)}
                minLength={8}
                maxLength={128}
                required
              />
            </div>

            <div className="flex flex-col gap-2">
              <Label
                htmlFor="confirmPassword"
                className="text-muted-foreground"
              >
                {t('confirmPasswordLabel')}
              </Label>
              <Input
                id="confirmPassword"
                type="password"
                autoComplete="new-password"
                value={confirmPassword}
                onChange={(event) => setConfirmPassword(event.target.value)}
                minLength={8}
                maxLength={128}
                required
              />
            </div>

            <Button
              type="submit"
              disabled={loading || state !== 'ready'}
              className="bg-primary text-primary-foreground hover:bg-primary/90 mt-2 h-10 w-full disabled:opacity-50"
            >
              {loading ? t('creating') : t('submit')}
            </Button>
          </form>

          <p className="text-muted-foreground mt-6 text-center text-sm">
            {t('haveAccount')}{' '}
            <Link
              href={`/login?invite=${encodeURIComponent(token ?? '')}`}
              className="text-primary hover:text-primary/80"
            >
              {t('signIn')}
            </Link>
          </p>
        </CardContent>
      </Card>
    </div>
  );
}
