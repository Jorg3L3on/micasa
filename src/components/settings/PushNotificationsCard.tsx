'use client';

import { useCallback, useEffect, useState } from 'react';
import { Bell, BellOff } from 'lucide-react';
import { toast } from 'sonner';
import { Button } from '@/components/ui/button';
import {
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
} from '@/components/ui/card';
import { clientFetchFromApi } from '@/lib/api/client-fetch';
import { urlBase64ToUint8Array } from '@/lib/push/vapid-key';

type Status = 'loading' | 'unsupported' | 'denied' | 'off' | 'on';

const ENDPOINT = '/api/account/push-subscriptions';

const LABEL: Record<Status, string> = {
  loading: 'Revisando…',
  unsupported: 'No disponible en este dispositivo',
  denied: 'Sin permiso',
  off: 'Desactivados',
  on: 'Activados',
};

const HINT: Record<Status, string> = {
  loading: '',
  unsupported:
    'Este navegador no admite avisos. En iPhone, agrega MiCasa a la pantalla de inicio y ábrela desde ahí.',
  denied:
    'Bloqueaste los avisos para MiCasa. Permítelos en los ajustes del navegador y vuelve aquí.',
  off: 'Activa los avisos para saber, la víspera, qué pagos vencen mañana.',
  on: 'Este dispositivo recibirá un aviso la víspera de cada pago pendiente.',
};

export default function PushNotificationsCard({
  publicKey,
}: {
  publicKey: string | null;
}) {
  const [status, setStatus] = useState<Status>('loading');
  const [busy, setBusy] = useState(false);

  const refresh = useCallback(async () => {
    if (
      !publicKey ||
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
        }).catch(() => undefined);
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
  const chip =
    status === 'on'
      ? 'bg-emerald-500/10 text-emerald-400'
      : status === 'denied'
        ? 'bg-amber-500/10 text-amber-400'
        : 'bg-muted text-muted-foreground';

  return (
    <Card className="border-border/60">
      <CardHeader className="flex flex-row items-start gap-3 space-y-0">
        <Icon className="mt-0.5 h-5 w-5 text-muted-foreground" aria-hidden />
        <div className="min-w-0 flex-1 space-y-1">
          <CardTitle className="text-base">Avisos de pago</CardTitle>
          <CardDescription>
            Una notificación en este dispositivo la víspera de cada pago.
          </CardDescription>
        </div>
        <span
          className={`shrink-0 rounded-full px-2.5 py-0.5 text-xs font-medium ${chip}`}
          data-testid="push-status"
        >
          {LABEL[status]}
        </span>
      </CardHeader>
      <CardContent className="space-y-4">
        {HINT[status] ? (
          <p className="text-sm text-muted-foreground">{HINT[status]}</p>
        ) : null}
        <div className="flex flex-wrap gap-2">
          {status === 'off' ? (
            <Button onClick={enable} disabled={busy}>
              Activar avisos
            </Button>
          ) : null}
          {status === 'on' ? (
            <>
              <Button variant="outline" onClick={sendTest} disabled={busy}>
                Enviar aviso de prueba
              </Button>
              <Button variant="ghost" onClick={disable} disabled={busy}>
                Desactivar
              </Button>
            </>
          ) : null}
        </div>
      </CardContent>
    </Card>
  );
}
