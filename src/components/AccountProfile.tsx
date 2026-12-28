'use client';

import { useState } from 'react';
import { useSession } from 'next-auth/react';
import { useForm, useWatch } from 'react-hook-form';
import { zodResolver } from '@hookform/resolvers/zod';
import { ChevronRight, KeyRound, UserRound } from 'lucide-react';
import { toast } from 'sonner';
import { z } from 'zod';
import { GlassCard } from '@/components/glass/GlassCard';
import { GlassInset } from '@/components/glass/GlassInset';
import {
  FormGroupedRow,
  GroupedRow,
  OVERLAY_GROUPED_CARD_CLASS,
  OVERLAY_PRIMARY_BUTTON_CLASS,
  OVERLAY_ROW_INPUT_CLASS,
  OverlayErrorBanner,
  OverlayHint,
} from '@/components/overlay/overlay-form';
import { ResponsiveOverlay } from '@/components/overlay/responsive-overlay';
import { Avatar, AvatarFallback, AvatarImage } from '@/components/ui/avatar';
import { Button } from '@/components/ui/button';
import { Form, FormControl, FormField } from '@/components/ui/form';
import { Input } from '@/components/ui/input';
import { PasswordInput } from '@/components/ui/password-input';
import { clientFetchFromApi, type ClientApiError } from '@/lib/api/client-fetch';
import { PASSWORD_MIN_LENGTH, PASSWORD_MIN_LENGTH_MESSAGE } from '@/schemas/auth.schema';

const nameFormSchema = z.object({
  name: z.string().trim().min(1, 'Escribe tu nombre').max(255, 'El nombre es muy largo'),
});
type NameFormValues = z.infer<typeof nameFormSchema>;

const passwordFormSchema = z
  .object({
    currentPassword: z.string().min(1, 'Escribe tu contraseña actual'),
    newPassword: z
      .string()
      .min(PASSWORD_MIN_LENGTH, PASSWORD_MIN_LENGTH_MESSAGE)
      // The API trims what it saves: a space at the edge would not be in the stored password.
      .refine((value) => value === value.trim(), 'No puede empezar ni terminar con un espacio'),
    confirmPassword: z.string(),
  })
  .refine((data) => data.newPassword === data.confirmPassword, {
    message: 'Las contraseñas no coinciden',
    path: ['confirmPassword'],
  });
type PasswordFormValues = z.infer<typeof passwordFormSchema>;

const EMPTY_PASSWORDS: PasswordFormValues = {
  currentPassword: '',
  newPassword: '',
  confirmPassword: '',
};

const initialsOf = (name: string): string =>
  name
    .split(' ')
    .filter(Boolean)
    .slice(0, 2)
    .map((part) => part[0])
    .join('')
    .toUpperCase() || 'U';

const PASSWORD_FIELDS = [
  { name: 'currentPassword', label: 'Actual', autoComplete: 'current-password', placeholder: 'Tu contraseña actual' },
  { name: 'newPassword', label: 'Nueva', autoComplete: 'new-password', placeholder: `Mínimo ${PASSWORD_MIN_LENGTH} caracteres` },
  { name: 'confirmPassword', label: 'Confirmar', autoComplete: 'new-password', placeholder: 'Repite la nueva' },
] as const;

const ChangePasswordForm = ({
  onDone,
  onBusyChange,
}: {
  onDone: () => void;
  onBusyChange: (busy: boolean) => void;
}) => {
  const [apiError, setApiError] = useState<string | null>(null);
  const form = useForm<PasswordFormValues>({
    resolver: zodResolver(passwordFormSchema),
    defaultValues: EMPTY_PASSWORDS,
  });
  const { isSubmitting } = form.formState;

  const handleSubmit = async (values: PasswordFormValues) => {
    setApiError(null);
    onBusyChange(true);
    try {
      await clientFetchFromApi('/api/account', {
        method: 'PATCH',
        body: JSON.stringify(values),
      });
      toast.success('Contraseña actualizada');
      onDone();
    } catch (err) {
      const { field, message } = err as ClientApiError;
      const known = PASSWORD_FIELDS.find((item) => item.name === field);
      if (known) form.setError(known.name, { message }, { shouldFocus: true });
      else setApiError(message || 'No se pudo cambiar la contraseña');
    } finally {
      onBusyChange(false);
    }
  };

  return (
    <Form {...form}>
      <form onSubmit={form.handleSubmit(handleSubmit)} className="flex flex-col gap-4" noValidate>
        {apiError ? <OverlayErrorBanner>{apiError}</OverlayErrorBanner> : null}
        <div className={OVERLAY_GROUPED_CARD_CLASS}>
          {PASSWORD_FIELDS.map((item) => (
            <FormField
              key={item.name}
              control={form.control}
              name={item.name}
              render={({ field }) => (
                <FormGroupedRow label={item.label}>
                  <FormControl>
                    <PasswordInput
                      placeholder={item.placeholder}
                      autoComplete={item.autoComplete}
                      disabled={isSubmitting}
                      className={OVERLAY_ROW_INPUT_CLASS}
                      {...field}
                    />
                  </FormControl>
                </FormGroupedRow>
              )}
            />
          ))}
        </div>
        <Button
          type="submit"
          className={OVERLAY_PRIMARY_BUTTON_CLASS}
          disabled={isSubmitting}
          aria-busy={isSubmitting}
        >
          {isSubmitting ? 'Guardando…' : 'Cambiar contraseña'}
        </Button>
        <OverlayHint>La próxima vez que inicies sesión usarás la nueva.</OverlayHint>
      </form>
    </Form>
  );
};

type AccountProfileProps = {
  initialName: string;
  email: string;
  image: string;
};

export default function AccountProfile({ initialName, email, image }: AccountProfileProps) {
  const [displayName, setDisplayName] = useState(initialName);
  const [apiError, setApiError] = useState<string | null>(null);
  const [passwordOpen, setPasswordOpen] = useState(false);
  const [passwordBusy, setPasswordBusy] = useState(false);
  const { data: session, update } = useSession();

  const form = useForm<NameFormValues>({
    resolver: zodResolver(nameFormSchema),
    defaultValues: { name: initialName },
  });
  const { isSubmitting } = form.formState;
  const nameValue = useWatch({ control: form.control, name: 'name' });
  const hasChanges = nameValue.trim() !== displayName.trim();

  const handleSaveName = async ({ name }: NameFormValues) => {
    setApiError(null);
    try {
      const res = await clientFetchFromApi<{ name?: string }>('/api/account', {
        method: 'PATCH',
        body: JSON.stringify({ name }),
      });
      const nextName = res.name ?? name;
      setDisplayName(nextName);
      form.reset({ name: nextName });
      void update?.({ ...session, user: { ...session?.user, name: nextName } });
      toast.success('Nombre actualizado');
    } catch (err) {
      setApiError(err instanceof Error ? err.message : 'No se pudo guardar tu nombre');
    }
  };

  return (
    <>
      <GlassCard title="Tu perfil" subtitle="Así te ven en tus casas." icon={UserRound}>
        <Form {...form}>
          <form onSubmit={form.handleSubmit(handleSaveName)} className="space-y-3" noValidate>
            {apiError ? <OverlayErrorBanner>{apiError}</OverlayErrorBanner> : null}
            <div className="flex items-center gap-3">
              <Avatar className="size-14 shrink-0 rounded-xl">
                <AvatarImage src={image} alt="" />
                <AvatarFallback className="rounded-xl text-lg">{initialsOf(displayName)}</AvatarFallback>
              </Avatar>
              <p className="min-w-0 text-sm font-semibold break-words text-foreground">{displayName}</p>
            </div>
            <div className={OVERLAY_GROUPED_CARD_CLASS}>
              <FormField
                control={form.control}
                name="name"
                render={({ field }) => (
                  <FormGroupedRow label="Nombre">
                    <FormControl>
                      <Input
                        placeholder="Tu nombre"
                        autoComplete="name"
                        enterKeyHint="done"
                        className={OVERLAY_ROW_INPUT_CLASS}
                        {...field}
                      />
                    </FormControl>
                  </FormGroupedRow>
                )}
              />
              <GroupedRow label="Correo">
                <p className="text-sm break-all text-muted-foreground">{email || '—'}</p>
              </GroupedRow>
            </div>
            <Button
              type="submit"
              className="h-11 w-full sm:ml-auto sm:flex sm:w-auto sm:px-6"
              disabled={isSubmitting || !hasChanges}
              aria-busy={isSubmitting}
            >
              {isSubmitting ? 'Guardando…' : 'Guardar nombre'}
            </Button>
          </form>
        </Form>
      </GlassCard>

      <GlassCard title="Seguridad" subtitle="La contraseña con la que entras a MiCasa." icon={KeyRound}>
        <GlassInset
          as="button"
          onClick={() => setPasswordOpen(true)}
          className="flex items-center justify-between gap-3 text-sm font-medium"
        >
          Cambiar contraseña
          <ChevronRight className="size-4 shrink-0 text-muted-foreground" aria-hidden />
        </GlassInset>
      </GlassCard>

      <ResponsiveOverlay
        open={passwordOpen}
        onOpenChange={setPasswordOpen}
        title="Cambiar contraseña"
        description="Escribe tu contraseña actual y la nueva."
        busy={passwordBusy}
      >
        <ChangePasswordForm onDone={() => setPasswordOpen(false)} onBusyChange={setPasswordBusy} />
      </ResponsiveOverlay>
    </>
  );
}
