import { Wallet } from 'lucide-react';
import { PageState } from '@/components/glass/PageState';

/** First-run state: no wallets exist yet (not the same as "filters match nothing"). */
export const WalletsFirstEmptyState = ({ onCreate }: { onCreate: () => void }) => (
  <PageState
    kind="empty"
    icon={Wallet}
    title="Agrega tu primera billetera"
    description="Empieza con el efectivo o la tarjeta que más usas para ver tu saldo y tus pagos en un solo lugar."
    action={{ label: 'Agregar billetera', onClick: onCreate }}
  />
);
