'use client';

import { useState } from 'react';
import { useForm } from 'react-hook-form';
import { zodResolver } from '@hookform/resolvers/zod';
import { KeyRound } from 'lucide-react';
import { toast } from 'sonner';
import {
  OVERLAY_PRIMARY_BUTTON_CLASS,
  OverlayErrorBanner,
  OverlayHint,
} from '@/components/overlay/overlay-form';
import { ResponsiveOverlay } from '@/components/overlay/responsive-overlay';
import { Button } from '@/components/ui/button';
import {
  Form,
  FormControl,
  FormField,
  FormItem,
  FormLabel,
  FormMessage,
} from '@/components/ui/form';
import { PasswordInput } from '@/components/ui/password-input';
import {
  adminSetTempPasswordSchema,
  type AdminSetTempPasswordValues,
} from '@/schemas/admin.schema';

type AdminSetTempPasswordDialogProps = {
  userId: number;
  userName: string;
  userEmail: string;
};

const EMPTY_VALUES: AdminSetTempPasswordValues = {
  temporaryPassword: '',
  confirmPassword: '',
};

export const AdminSetTempPasswordDialog = ({
  userId,
  userName,
  userEmail,
}: AdminSetTempPasswordDialogProps) => {
  const [open, setOpen] = useState(false);
  const [apiError, setApiError] = useState<string | null>(null);

  const form = useForm<AdminSetTempPasswordValues>({
    resolver: zodResolver(adminSetTempPasswordSchema),
    defaultValues: EMPTY_VALUES,
  });
  const submitting = form.formState.isSubmitting;

  const handleOpenChange = (next: boolean) => {
    setOpen(next);
    if (!next) {
      setApiError(null);
      form.reset();
    }
  };

  const handleSubmit = async (values: AdminSetTempPasswordValues) => {
    setApiError(null);
    try {
      const response = await fetch(`/api/admin/users/${userId}/password`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(values),
      });
      const data = (await response.json().catch(() => ({}))) as {
        error?: string;
        message?: string;
      };
      if (!response.ok) {
        setApiError(data.error ?? 'No se pudo cambiar la contraseña.');
        return;
      }
      toast.success(
        data.message ?? 'Contraseña temporal guardada. Compártela por un canal seguro.',
      );
      handleOpenChange(false);
    } catch {
      setApiError('No pudimos conectar con el servidor. Inténtalo de nuevo.');
    }
  };

  return (
    <>
      <Button variant="outline" className="h-11 gap-2 rounded-xl" onClick={() => setOpen(true)}>
        <KeyRound className="size-4" aria-hidden />
        Contraseña temporal
      </Button>

      <ResponsiveOverlay
        open={open}
        onOpenChange={handleOpenChange}
        title="Contraseña temporal"
        description={`Para ${userName} (${userEmail}).`}
        busy={submitting}
      >
        <Form {...form}>
          <form
            onSubmit={form.handleSubmit(handleSubmit)}
            className="flex flex-col gap-4"
            noValidate
          >
            <p className="text-sm break-words text-muted-foreground">
              Reemplaza la contraseña actual de {userName} ({userEmail}). Queda registrado en
              Auditoría.
            </p>
            {(
              [
                ['temporaryPassword', 'Nueva contraseña'],
                ['confirmPassword', 'Repite la contraseña'],
              ] as const
            ).map(([name, label]) => (
              <FormField
                key={name}
                control={form.control}
                name={name}
                render={({ field }) => (
                  <FormItem>
                    <FormLabel>{label}</FormLabel>
                    <FormControl>
                      <PasswordInput
                        autoComplete="new-password"
                        className="h-11 rounded-xl"
                        {...field}
                      />
                    </FormControl>
                    <FormMessage />
                  </FormItem>
                )}
              />
            ))}
            <OverlayHint>
              No se envía por correo: compártela tú por un canal seguro.
            </OverlayHint>
            {apiError ? <OverlayErrorBanner>{apiError}</OverlayErrorBanner> : null}
            <Button
              type="submit"
              disabled={submitting}
              aria-busy={submitting}
              className={OVERLAY_PRIMARY_BUTTON_CLASS}
            >
              {submitting ? 'Guardando…' : 'Cambiar contraseña'}
            </Button>
          </form>
        </Form>
      </ResponsiveOverlay>
    </>
  );
};
