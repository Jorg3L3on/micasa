import type { Metadata } from 'next';
import { redirect } from 'next/navigation';
import { auth } from '@/lib/auth';
import AccountProfile from '@/components/AccountProfile';
import PushNotificationsCard from '@/components/settings/PushNotificationsCard';

export const metadata: Metadata = {
  title: 'Cuenta',
  description: 'Configura tu perfil y preferencias de cuenta.',
};

export default async function AccountPage() {
  const session = await auth();
  if (!session?.user) redirect('/login');

  const { name, email, image } = session.user;

  return (
    <div className="w-full max-w-2xl space-y-5">
      <AccountProfile
        initialName={name ?? ''}
        email={email ?? ''}
        image={image ?? ''}
      />
      <PushNotificationsCard publicKey={process.env.VAPID_PUBLIC_KEY ?? null} />
    </div>
  );
}
