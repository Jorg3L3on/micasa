'use client';

import { useState } from 'react';
import { useRouter, useSearchParams } from 'next/navigation';
import { signIn } from 'next-auth/react';

import { bumpDataVersion } from '@/lib/api/data-version';
import { cn } from '@/lib/utils';
import { getAppHomeHref } from '@/lib/fortnight-calendar';
import { safeCallbackPath } from '@/lib/safe-callback-url';
import { useClientMounted } from '@/hooks/use-client-mounted';
import { ErrorBanner } from '@/components/error-banner';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import {
  AUTH_INPUT_CLASS,
  AUTH_LABEL_CLASS,
  AuthFieldHint,
  AuthFormHeader,
  AuthLegalLinks,
  AuthPasswordInput,
  AuthPrimaryButton,
  AuthSwitchPrompt,
} from '@/components/auth/auth-form-kit';
import {
  messageForSignInError,
  messageForThrownSignIn,
} from '@/components/auth/login-error';

type FieldErrors = { email?: string; password?: string };

const validate = (email: string, password: string): FieldErrors => ({
  ...(/^[^\s@]+@[^\s@]+$/.test(email) ? {} : { email: 'Escribe tu correo, por ejemplo nombre@ejemplo.com' }),
  ...(password ? {} : { password: 'Escribe tu contraseña' }),
});

export function LoginForm({
  className,
  ...props
}: React.ComponentPropsWithoutRef<'div'>) {
  const router = useRouter();
  const searchParams = useSearchParams();
  const queryString = searchParams.toString();
  const callbackUrl = safeCallbackPath(searchParams.get('callbackUrl'));
  const [isLoading, setIsLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [fieldErrors, setFieldErrors] = useState<FieldErrors>({});
  /** Until the page is live, a tap would send the form the plain browser way. */
  const isLive = useClientMounted();

  const handleSubmit = async (event: React.FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    const form = event.currentTarget;
    const formData = new FormData(form);
    const email = (formData.get('email') as string).trim();
    const password = formData.get('password') as string;

    setError(null);
    const invalid = validate(email, password);
    setFieldErrors(invalid);
    if (invalid.email || invalid.password) {
      form.querySelector<HTMLInputElement>(invalid.email ? '#email' : '#password')?.focus();
      return;
    }
    setIsLoading(true);

    try {
      const result = await signIn('credentials', {
        email,
        password,
        redirect: false,
      });

      if (result?.error) {
        setError(messageForSignInError(result.error));
        setIsLoading(false);
        return;
      }

      // The button keeps loading: the next page is on its way.
      bumpDataVersion();
      if (callbackUrl) {
        window.location.assign(callbackUrl);
        return;
      }

      const homeQuery = new URLSearchParams(queryString);
      homeQuery.delete('callbackUrl');
      router.push(getAppHomeHref(homeQuery));
      router.refresh();
    } catch (e) {
      console.error(e);
      setError(messageForThrownSignIn(e));
      setIsLoading(false);
    }
  };

  return (
    <div className={cn('flex h-full flex-col', className)} {...props}>
      <AuthFormHeader eyebrow="Acceder a tu cuenta" title="Iniciar sesión" />

      <form
        method="post"
        onSubmit={handleSubmit}
        className="flex flex-col gap-[18px]"
        noValidate
      >
        <div>
          <Label htmlFor="email" className={AUTH_LABEL_CLASS}>
            Correo electrónico
          </Label>
          <Input
            id="email"
            name="email"
            type="email"
            placeholder="nombre@ejemplo.com"
            autoComplete="email"
            aria-invalid={fieldErrors.email ? true : undefined}
            aria-describedby={fieldErrors.email ? 'login-email-error' : undefined}
            className={AUTH_INPUT_CLASS}
          />
          {fieldErrors.email ? (
            <AuthFieldHint id="login-email-error" tone="error">
              {fieldErrors.email}
            </AuthFieldHint>
          ) : null}
        </div>

        <div>
          <Label htmlFor="password" className={AUTH_LABEL_CLASS}>
            Contraseña
          </Label>
          <AuthPasswordInput
            id="password"
            name="password"
            autoComplete="current-password"
            aria-invalid={fieldErrors.password ? true : undefined}
            aria-describedby={fieldErrors.password ? 'login-password-error' : undefined}
          />
          {fieldErrors.password ? (
            <AuthFieldHint id="login-password-error" tone="error">
              {fieldErrors.password}
            </AuthFieldHint>
          ) : null}
        </div>

        {error ? <ErrorBanner>{error}</ErrorBanner> : null}

        <AuthPrimaryButton type="submit" disabled={isLoading || !isLive}>
          {isLoading ? 'Iniciando sesión…' : 'Iniciar sesión'}
        </AuthPrimaryButton>
      </form>

      <AuthSwitchPrompt
        question="¿No tienes cuenta?"
        href={`/register${queryString ? `?${queryString}` : ''}`}
        linkLabel="Crear cuenta"
      />
      <AuthLegalLinks />
    </div>
  );
}
