'use client';

import {
  createContext,
  useCallback,
  useContext,
  useMemo,
  useRef,
  useState,
  type FocusEvent,
  type ReactNode,
} from 'react';
import { Button } from '@/components/ui/button';
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogTitle,
} from '@/components/ui/dialog';
import {
  Sheet,
  SheetContent,
  SheetDescription,
  SheetTitle,
} from '@/components/ui/sheet';
import {
  scrollDialogFieldIntoView,
  useDialogVisualViewport,
  useRevealFieldAboveKeyboard,
  VIEWPORT_PADDING_PX,
} from '@/hooks/use-dialog-visual-viewport';
import { useKeepPageScroll } from '@/hooks/use-keep-page-scroll';
import { useIsMobile } from '@/hooks/use-mobile';
import { useSheetDragDismiss } from '@/hooks/use-sheet-drag-dismiss';
import { cn } from '@/lib/utils';

type OverlaySelectApi = {
  handleSelectOpenChange: (nextOpen: boolean) => void;
};

const OverlaySelectContext = createContext<OverlaySelectApi>({
  handleSelectOpenChange: () => {},
});

/** Call from overlay fields that open a portaled Select/popover. */
export const useOverlaySelectOpenChange = (): OverlaySelectApi['handleSelectOpenChange'] =>
  useContext(OverlaySelectContext).handleSelectOpenChange;

/** Re-provides an overlay's select handler to content portaled from another React tree. */
export const OverlaySelectProvider = ({
  onSelectOpenChange,
  children,
}: {
  onSelectOpenChange: OverlaySelectApi['handleSelectOpenChange'];
  children: ReactNode;
}) => {
  const value = useMemo(
    () => ({ handleSelectOpenChange: onSelectOpenChange }),
    [onSelectOpenChange],
  );
  return (
    <OverlaySelectContext.Provider value={value}>{children}</OverlaySelectContext.Provider>
  );
};

type ResponsiveOverlayProps = {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  title: string;
  description: string;
  children: ReactNode | ((api: OverlaySelectApi) => ReactNode);
  /** Blocks dismiss while a mutation is in flight. */
  busy?: boolean;
  contentClassName?: string;
  /** Header dismiss copy; read-only surfaces pass `Cerrar`. */
  dismissLabel?: string;
  /** Icon-size control at the right of the header ("…" menu). */
  headerAction?: ReactNode;
  /** Hides the header row; the title stays for screen readers. */
  hideHeader?: boolean;
};

/** How far the sheet continues under the keyboard and Safari's bars. */
const BEHIND_KEYBOARD_PX = 160;

/**
 * The PWA draws under a translucent status bar (`viewport-fit: cover`), so a
 * tall sheet must stop below the safe area or Cancelar hides under the
 * Dynamic Island / notch. The body also needs `overscroll-y-contain`: without
 * it iOS chains the scroll to the page and pans the fixed sheet upward.
 */
const SHEET_MAX_HEIGHT_CLASS =
  'max-h-[min(92dvh,calc(100dvh_-_env(safe-area-inset-top)_-_0.75rem))]';

/** Dismiss + title. The title is centred when it fits; a long one moves over and truncates. */
const OVERLAY_HEADER_CLASS =
  'grid min-h-11 grid-cols-[minmax(max-content,1fr)_minmax(0,auto)_minmax(max-content,1fr)] items-center gap-2 md:min-h-10';

/** Focus the surface, not Cancelar. A field with `autoFocus` still wins. */
const focusSurface = (event: Event) => {
  event.preventDefault();
  (event.currentTarget as HTMLElement | null)?.focus({ preventScroll: true });
};

/** Calls the render prop outside the shell, whose refs must not be read while rendering. */
const OverlayBody = ({
  api,
  children,
}: {
  api: OverlaySelectApi;
  children: ResponsiveOverlayProps['children'];
}) => <>{typeof children === 'function' ? children(api) : children}</>;

/**
 * Dialog on desktop, bottom Sheet on mobile. Header Cancelar + centered title.
 * On phones the sheet stays above the keyboard and closes by dragging it down.
 * Description is sr-only. Body is the caller’s form — no footer chrome here.
 */
export const ResponsiveOverlay = ({
  open,
  onOpenChange,
  title,
  description,
  children,
  busy = false,
  contentClassName,
  dismissLabel = 'Cancelar',
  headerAction,
  hideHeader = false,
}: ResponsiveOverlayProps) => {
  const isMobile = useIsMobile();
  const nestedSelectOpenRef = useRef(false);
  const blockDismissUntilRef = useRef(0);
  const [sheetNode, setSheetNode] = useState<HTMLElement | null>(null);
  const bodyRef = useRef<HTMLDivElement>(null);
  const keyboardLayout = useDialogVisualViewport(isMobile && open);
  useRevealFieldAboveKeyboard(bodyRef, keyboardLayout);
  useKeepPageScroll(isMobile && open);

  const handleSelectOpenChange = useCallback((nextOpen: boolean) => {
    nestedSelectOpenRef.current = nextOpen;
    if (!nextOpen) {
      // Swallow the same touch that dismissed the list (iOS ghost click).
      blockDismissUntilRef.current = Date.now() + 500;
    }
  }, []);

  const shouldBlockDismiss = () =>
    busy ||
    nestedSelectOpenRef.current ||
    Date.now() < blockDismissUntilRef.current;

  const handleRootOpenChange = (nextOpen: boolean) => {
    if (!nextOpen && shouldBlockDismiss()) return;
    onOpenChange(nextOpen);
  };

  const preventDismissWhileSelectOpen = (event: {
    preventDefault: () => void;
    detail: { originalEvent: Event };
  }) => {
    const { target } = event.detail.originalEvent;
    // "Deshacer" in a toast is outside the overlay but does not leave it.
    const onToast = target instanceof Element && target.closest('[data-sonner-toaster]');
    if (onToast || shouldBlockDismiss()) event.preventDefault();
  };

  const handleCancel = () => handleRootOpenChange(false);

  useSheetDragDismiss(sheetNode, { enabled: isMobile && !busy, onClose: handleCancel });

  const handleBodyFocus = (event: FocusEvent<HTMLDivElement>) => {
    if (bodyRef.current) scrollDialogFieldIntoView(bodyRef.current, event.target);
  };

  const selectApi = useMemo(
    () => ({ handleSelectOpenChange }),
    [handleSelectOpenChange],
  );

  const cancelButton = (
    <Button
      type="button"
      variant="ghost"
      className="-ml-2 h-11 justify-self-start px-2 text-primary-text md:h-9"
      onClick={handleCancel}
      disabled={busy}
    >
      {dismissLabel}
    </Button>
  );

  const headerEnd = headerAction ? (
    <div className="flex items-center justify-self-end">{headerAction}</div>
  ) : null;

  const dialogHeader = hideHeader ? (
    <div className="sr-only">
      <DialogTitle>{title}</DialogTitle>
      <DialogDescription>{description}</DialogDescription>
    </div>
  ) : (
    <div className={OVERLAY_HEADER_CLASS}>
      {cancelButton}
      <DialogTitle className="truncate text-base leading-normal font-semibold" title={title}>
        {title}
      </DialogTitle>
      <DialogDescription className="sr-only">{description}</DialogDescription>
      {headerEnd}
    </div>
  );

  const sheetHeader = hideHeader ? (
    <div className="sr-only">
      <SheetTitle>{title}</SheetTitle>
      <SheetDescription>{description}</SheetDescription>
    </div>
  ) : (
    <div className={OVERLAY_HEADER_CLASS}>
      {cancelButton}
      <SheetTitle className="truncate text-base font-semibold" title={title}>
        {title}
      </SheetTitle>
      <SheetDescription className="sr-only">{description}</SheetDescription>
      {headerEnd}
    </div>
  );

  const body = (
    <OverlaySelectContext.Provider value={selectApi}>
      <OverlayBody api={selectApi}>{children}</OverlayBody>
    </OverlaySelectContext.Provider>
  );

  if (isMobile) {
    return (
      <Sheet open={open} onOpenChange={handleRootOpenChange}>
        <SheetContent
          ref={setSheetNode}
          side="bottom"
          showCloseButton={false}
          className={cn(
            'flex flex-col gap-0 overflow-hidden p-0',
            SHEET_MAX_HEIGHT_CLASS,
            contentClassName,
          )}
          style={
            keyboardLayout
              ? {
                  // The visible part ends at the keyboard, and the sheet goes on below it:
                  // Safari shows whatever is there around its floating bars.
                  bottom: `calc(${keyboardLayout.bottom} - ${VIEWPORT_PADDING_PX + BEHIND_KEYBOARD_PX}px)`,
                  paddingBottom: BEHIND_KEYBOARD_PX,
                  maxHeight: `calc(${keyboardLayout.maxHeight} + ${BEHIND_KEYBOARD_PX}px)`,
                }
              : undefined
          }
          onOpenAutoFocus={focusSurface}
          onPointerDownOutside={preventDismissWhileSelectOpen}
          onFocusOutside={preventDismissWhileSelectOpen}
          onInteractOutside={preventDismissWhileSelectOpen}
        >
          {hideHeader ? (
            sheetHeader
          ) : (
            <div className="shrink-0 touch-none border-b border-border/50 px-4 pt-2 pb-2">
              <div className="mx-auto mb-1 h-1 w-9 rounded-full bg-foreground/20" aria-hidden />
              {sheetHeader}
            </div>
          )}
          <div
            ref={bodyRef}
            onFocusCapture={handleBodyFocus}
            className={cn(
              'min-h-0 min-w-0 flex-1 overflow-y-auto overscroll-y-contain p-4',
              !keyboardLayout && 'pb-[max(env(safe-area-inset-bottom),1rem)]',
            )}
          >
            {body}
          </div>
        </SheetContent>
      </Sheet>
    );
  }

  return (
    <Dialog open={open} onOpenChange={handleRootOpenChange}>
      <DialogContent
        showCloseButton={false}
        className={cn('max-w-md w-full gap-4 p-5', contentClassName)}
        onOpenAutoFocus={focusSurface}
        onPointerDownOutside={preventDismissWhileSelectOpen}
        onFocusOutside={preventDismissWhileSelectOpen}
        onInteractOutside={preventDismissWhileSelectOpen}
      >
        {dialogHeader}
        <div className="min-w-0">{body}</div>
      </DialogContent>
    </Dialog>
  );
};
