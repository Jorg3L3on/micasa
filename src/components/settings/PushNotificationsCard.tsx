'use client';

import { useCallback, useEffect, useState } from 'react';
import { Bell, BellOff } from 'lucide-react';
import { toast } from 'sonner';
import { Button } from '@/components/ui/button';
import { GlassCard } from '@/components/glass/GlassCard';
import { StatusChip, type ChipTone } from '@/components/glass/StatusChip';
import { clientFetchFromApi, type ClientApiError } from '@/lib/api/client-fetch';
import { urlBase64ToUint8Array } from '@/lib/push/vapid-key';

type Status = 'loading' | 'unavailable' | 'unsupported' | 'denied' | 'off' | 'on';

const ENDPOINT = '/api/account/push-subscriptions';

const LABEL: Record<Status, string> = {
  loading: 'Revisando…',
  unavailable: 'No disponible',
  unsupported: 'No disponible',
  denied: 'Sin permiso',
  off: 'Desactivados',
  on: 'Activados',
};

const HINT: Record<Status, string> = {
  loading: '',
  unavailable: 'Los avisos no están disponibles por ahora.',
  unsupported:
    'Este navegador no admite avisos. En iPhone, agrega MiCasa a la pantalla de inicio y ábrela desde ahí.',
  denied:
    'Bloqueaste los avisos para MiCasa. Permítelos en los ajustes del navegador y vuelve aquí.',
  off: 'Activa los avisos para saber, la víspera, qué pagos vencen mañana.',
  on: 'Este dispositivo recibirá un aviso la víspera de cada pago pendiente.',
};

const TONE: Record<Status, ChipTone> = {
  loading: 'neutral',
  unavailable: 'neutral',
  unsupported: 'neutral',
  denied: 'pending',
  off: 'neutral',
  on: 'success',
};

export default function PushNotificationsCard({
  publicKey,
}: {
  publicKey: string | null;
}) {
  const [status, setStatus] = useState<Status>('loading');
  const [busy, setBusy] = useState(false);

  const refresh = useCallback(async () => {
    if (!publicKey) {
      setStatus('unavailable');
      return;
    }
    if (
      !('serviceWorker' in navigator) ||
      !('PushManager' in window) ||
      !('Notification' in window)
    ) {
      setStatus('unsupported');
      return;
    }
    if (Notification.permission === 'denied') {
      setStatus('denied');
      return;
    }
    try {
      const registration = await navigator.serviceWorker.getRegistration();
      const subscription =
        await registration?.pushManager.getSubscription();
      setStatus(subscription ? 'on' : 'off');
    } catch {
      setStatus('off');
    }
  }, [publicKey]);

  useEffect(() => {
    void refresh();
  }, [refresh]);

  const enable = async () => {
    if (!publicKey) return;
    setBusy(true);
    try {
      const permission = await Notification.requestPermission();
      if (permission !== 'granted') {
        setStatus(permission === 'denied' ? 'denied' : 'off');
        return;
      }
      const registration = await navigator.serviceWorker.ready;
      const subscription =
        (await registration.pushManager.getSubscription()) ??
        (await registration.pushManager.subscribe({
          userVisibleOnly: true,
          applicationServerKey: urlBase64ToUint8Array(publicKey),
        }));
      await clientFetchFromApi(ENDPOINT, {
        method: 'POST',
        body: JSON.stringify(subscription.toJSON()),
      });
      setStatus('on');
      try {
        await clientFetchFromApi(`${ENDPOINT}/test`, {
          method: 'POST',
          body: JSON.stringify({ endpoint: subscription.endpoint }),
        });
        toast.success('Avisos activados. Te mandamos uno de prueba.');
      } catch {
        toast.error('Se activaron, pero no se pudo enviar el aviso de prueba');
      }
    } catch (error) {
      toast.error(
        error instanceof Error ? error.message : 'No se pudo activar los avisos',
      );
    } finally {
      setBusy(false);
    }
  };

  const sendTest = async () => {
    setBusy(true);
    try {
      const registration = await navigator.serviceWorker.ready;
      const subscription = await registration.pushManager.getSubscription();
      if (!subscription) throw new Error('Este dispositivo no está suscrito');
      await clientFetchFromApi(`${ENDPOINT}/test`, {
        method: 'POST',
        body: JSON.stringify({ endpoint: subscription.endpoint }),
      });
      toast.success('Aviso de prueba enviado');
    } catch (error) {
      toast.error(
        error instanceof Error
          ? error.message
          : 'No se pudo enviar el aviso de prueba',
      );
    } finally {
      setBusy(false);
    }
  };

  const disable = async () => {
    setBusy(true);
    try {
      const registration = await navigator.serviceWorker.ready;
      const subscription = await registration.pushManager.getSubscription();
      if (subscription) {
        await clientFetchFromApi(ENDPOINT, {
          method: 'DELETE',
          body: JSON.stringify({ endpoint: subscription.endpoint }),
        }).catch((error: ClientApiError) => {
          // Already gone on the server: only this device is left to clean.
          if (error.status !== 404) throw error;
        });
        await subscription.unsubscribe();
      }
      setStatus('off');
      toast.success('Avisos desactivados en este dispositivo');
    } catch (error) {
      toast.error(
        error instanceof Error
          ? error.message
          : 'No se pudo desactivar los avisos',
      );
    } finally {
      setBusy(false);
    }
  };

  const Icon = status === 'on' ? Bell : BellOff;

  return (
    <GlassCard
      title="Avisos de pago"
      subtitle="Una notificación en este dispositivo la víspera de cada pago."
      icon={Icon}
      actions={
        <span data-testid="push-status">
          <StatusChip tone={TONE[status]}>{LABEL[status]}</StatusChip>
        </span>
      }
    >
      <div className="space-y-3">
        {HINT[status] ? <p className="text-sm text-muted-foreground">{HINT[status]}</p> : null}
        {status === 'off' ? (
          <Button className="h-11 w-full sm:w-auto" onClick={enable} disabled={busy}>
            {busy ? 'Activando…' : 'Activar avisos'}
          </Button>
        ) : null}
        {status === 'on' ? (
          <div className="flex flex-wrap gap-2">
            <Button variant="outline" className="h-11" onClick={sendTest} disabled={busy}>
              Enviar aviso de prueba
            </Button>
            <Button variant="ghost" className="h-11" onClick={disable} disabled={busy}>
              Desactivar
            </Button>
          </div>
        ) : null}
      </div>
    </GlassCard>
  );
}
