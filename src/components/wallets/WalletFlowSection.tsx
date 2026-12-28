'use client';

import { useEffect, useState } from 'react';
import { flushSync } from 'react-dom';
import { useRouter } from 'next/navigation';
import { AlertTriangle, ChevronRight } from 'lucide-react';
import { isCreditOrStoreCardWalletType } from '@/domain/payment-method';
import {
  clampFlowIndex,
  nextAttentionWallet,
  type WalletAttentionItem,
} from '@/lib/ui/wallet-cover-flow';
import { navigateWithTransitionType } from '@/lib/ui/wallet-card-view-transition';
import {
  prepareWalletDetailOpen,
  readStoredId,
  WALLET_RETURN_KEY,
  writeStoredId,
} from '@/lib/ui/wallet-detail-open';
import { useFinanceContext } from '@/context/finance-context';
import type { WalletListItem } from '@/types/catalog';
import { WalletCoverFlow } from '@/components/wallets/WalletCoverFlow';
import {
  WalletFlowDetails,
  walletQuickActions,
  type WalletFlowActions,
} from '@/components/wallets/WalletFlowDetails';
import { WalletCardPreview } from '@/components/wallets/WalletCardPreview';
import { WalletFlowFace } from '@/components/wallets/WalletFlowFace';
import { useWalletDelete } from '@/components/wallets/use-wallet-delete';

type WalletFlowSectionProps = WalletFlowActions & {
  title: string;
  wallets: WalletListItem[];
  ownerQueryString: string;
  /** Wallets that need attention: a tag on the face, and a jump to the unseen ones. */
  attention?: WalletAttentionItem[];
  /** Wallet to bring to the front, such as the one just added. */
  focusId?: number | null;
  /** Hide the section title row (the mobile flow shows a type switcher instead). */
  hideHeader?: boolean;
  /** Reload after a delete from the long-press preview. */
  onWalletDeleted: () => void | Promise<void>;
};

export const walletDetailHref = (
  wallet: WalletListItem,
  ownerQueryString: string,
): string =>
  isCreditOrStoreCardWalletType(wallet.type)
    ? `/credit-cards/${wallet.id}${ownerQueryString}`
    : `/wallets/${wallet.id}${ownerQueryString}`;

/** Detail page with the "movimientos" tab preselected (both detail pages read `?tab=`). */
export const walletMovementsHref = (
  wallet: WalletListItem,
  ownerQueryString: string,
): string => {
  const base = walletDetailHref(wallet, ownerQueryString);
  return `${base}${base.includes('?') ? '&' : '?'}tab=movimientos`;
};

const selectionKey = (title: string) => `micasa.wallets.flow.${title}`;
export const WalletFlowSection = ({
  title,
  wallets,
  ownerQueryString,
  attention = [],
  focusId = null,
  hideHeader = false,
  onWalletDeleted,
  ...actions
}: WalletFlowSectionProps) => {
  const router = useRouter();
  const [previewWallet, setPreviewWallet] = useState<WalletListItem | null>(null);
  const [deleteWallet, setDeleteTarget] = useState<WalletListItem | null>(null);
  // Coming back from a detail page: the opened card carries the shared name
  // from its first paint so the return morph has a target.
  const [vtId, setVtId] = useState<number | null>(() => {
    const returning = readStoredId(WALLET_RETURN_KEY);
    return returning != null && wallets.some((w) => w.id === returning)
      ? returning
      : null;
  });
  useEffect(() => {
    if (readStoredId(WALLET_RETURN_KEY) == null) return;
    writeStoredId(WALLET_RETURN_KEY, null);
    const timer = window.setTimeout(() => setVtId(null), 800);
    return () => window.clearTimeout(timer);
  }, []);
  const { context } = useFinanceContext();
  const { requestDelete, dialog: deleteDialog } = useWalletDelete(
    deleteWallet,
    context,
    onWalletDeleted,
  );
  const [activeId, setActiveId] = useState<number | null>(() => {
    const stored = focusId ?? readStoredId(selectionKey(title));
    return stored != null && wallets.some((w) => w.id === stored)
      ? stored
      : (wallets[0]?.id ?? null);
  });
  const [appliedFocusId, setAppliedFocusId] = useState(focusId);
  if (focusId !== appliedFocusId) {
    setAppliedFocusId(focusId);
    if (focusId != null) setActiveId(focusId);
  }
  useEffect(() => {
    writeStoredId(selectionKey(title), activeId);
  }, [title, activeId]);

  // Keep the selection by id so filtering or reloading doesn't jump around.
  const foundIndex = wallets.findIndex((w) => w.id === activeId);
  const activeIndex = clampFlowIndex(foundIndex < 0 ? 0 : foundIndex, wallets.length);

  const active = wallets[activeIndex];
  if (!active) return null;

  const jump = nextAttentionWallet(attention, wallets, active.id);

  const openDetail = (wallet: WalletListItem) => {
    const href = walletDetailHref(wallet, ownerQueryString);
    prepareWalletDetailOpen(wallet, context);
    // Name only the opened card, and only for the hand-off: the list stays
    // mounted behind the detail page, so a lingering name would be a duplicate.
    flushSync(() => setVtId(wallet.id));
    navigateWithTransitionType(href, 'nav-forward', (to) => router.push(to));
    window.setTimeout(() => setVtId(null), 800);
  };

  return (
    <section aria-label={title} className="min-w-0">
      {hideHeader ? (
        <h2 className="sr-only">{title}</h2>
      ) : (
        <div className="mb-1 flex items-baseline justify-between gap-2 px-1">
          <h2 className="text-section text-foreground">{title}</h2>
          <span className="text-caption text-muted-foreground">
            {wallets.length}
          </span>
        </div>
      )}
      <WalletCoverFlow
        wallets={wallets}
        activeIndex={activeIndex}
        onActiveIndexChange={(index) => setActiveId(wallets[index]?.id ?? null)}
        onOpen={openDetail}
        ariaLabel={title}
        viewTransitionId={vtId}
        attention={attention}
        onLongPress={setPreviewWallet}
      />
      {/* The row keeps its height while the link is hidden, so swiping onto the
          only flagged wallet does not move the content below. */}
      {attention.length > 0 ? (
        <div className="mb-1 flex min-h-11 items-center justify-center">
          {jump.nextId != null ? (
            <button
              type="button"
              onClick={() => setActiveId(jump.nextId)}
              className="flex min-h-11 items-center gap-1.5 rounded-xl px-2 text-caption font-medium text-muted-foreground transition-colors hover:text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary/45"
            >
              <AlertTriangle className="h-3.5 w-3.5 text-status-pending" aria-hidden />
              {jump.count === 1
                ? '1 billetera más requiere atención'
                : `${jump.count} billeteras más requieren atención`}
              <ChevronRight className="h-3.5 w-3.5" aria-hidden />
            </button>
          ) : null}
        </div>
      ) : null}
      <WalletFlowDetails
        wallet={active}
        detailHref={walletMovementsHref(active, ownerQueryString)}
        {...actions}
      />
      {previewWallet ? (
        <WalletCardPreview
          open
          onOpenChange={(open) => {
            if (!open) setPreviewWallet(null);
          }}
          walletName={previewWallet.name}
          onOpenDetail={() => openDetail(previewWallet)}
          actions={walletQuickActions(previewWallet, actions)}
          onDelete={() => {
            setDeleteTarget(previewWallet);
            requestDelete();
          }}
        >
          <WalletFlowFace wallet={previewWallet} />
        </WalletCardPreview>
      ) : null}
      {deleteDialog}
    </section>
  );
};
