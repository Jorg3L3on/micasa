---
name: dashboard-ui
description: Canonical layout, components, spacing and color conventions for MiCasa app pages (Next.js 16 App Router + Tailwind v4 + Radix/shadcn). Use when creating or redesigning any page under `src/app/(app)/**`.
when_to_use:
  - Creating a new app page under `src/app/(app)/`
  - Redesigning or polishing an existing app page
  - Adding KPI tiles
  - Choosing between a card list and DataTable for a list view
  - Picking surfaces, spacing or status colors
---

# MiCasa App UI

How to build a page that looks like **Panel financiero** (`src/app/(app)/monthly/[year]/[month]/page.tsx`), the reference for every page. When a page and Panel disagree, the page changes.

**Visual language and rules:** [`DESIGN.md`](../../../DESIGN.md) is the source of truth; if this skill disagrees with it, follow `DESIGN.md`. Do not commit third-party mockups. Tokens live in `src/app/globals.css`. Dark is the default theme; every page must also look right in light.

The app frame (rail and dock, sticky header, `AppAtmosphere`, container) is owned by `src/app/(app)/layout.tsx`. **Pages render only their content** — do not re-wrap in another container or set their own background.

---

## Page anatomy

The layout already provides the padding, the safe areas, the room for the dock and the container.

So a page's top-level wrapper is just spacing:

```tsx
<div className="space-y-5">
  {/* KpiTile grid (optional) */}
  {/* Primary GlassCard / DataTable */}
  {/* Secondary content (charts, side panels) */}
</div>
```

Page rhythm is always `space-y-5`.

### Archetypes

Pick one before building (`DESIGN.md` → **Page types**):

| Archetype | Routes | Notes |
|---|---|---|
| **Planner** | Panel financiero, Análisis, quincena (deep links only) | Period control in-page; 2/3 + 1/3 grid from `xl` |
| **Collection** | Billeteras, Metas, Préstamos, Operaciones, Presupuestos | One create action in the header; search/filters in the header |
| **Detail** | Billetera, tarjeta, meta | Back to its collection; wallet and card faces stay solid, the rest is glass |
| **Settings** | Configuración | Glass cards like every other page, `flush` for lists. `SettingsShell` owns the section nav (side list from `lg`; on phones each section is a page of the `/settings` list) |

### Toolbar-first chrome

The app header owns the **route title, search, filters, and the one primary action**. Pages register them — they do not render their own title or sticky action bar:

```tsx
import { useRegisterToolbarActions } from '@/context/toolbar-actions-context';

useRegisterToolbarActions({
  primaryAction: { label: 'Agregar billetera o tarjeta', onClick: handleOpenCreate, icon: <Plus className="h-4 w-4" /> },
  search: { value: query, onChange: setQuery, placeholder: 'Buscar billetera' },
  filters: { open: filtersOpen, onOpenChange: setFiltersOpen, activeCount },
  overflow: { items: [{ key: 'archive', label: 'Archivar', onClick: handleArchive }] },
});
```

Render filter fields with `<ToolbarFiltersPortal>`. Rare actions go in `overflow` (or `useRegisterToolbarOverflow` for nested pages).

**Do not:**

- Repeat the header title with an in-page `h1`/`h2` heading or subtitle.
- Add an in-page `sticky top-16` action bar.
- Add an in-page page header. The app header owns the title.
- Draw the create action as a text button: it is an icon in the header, and `label` is its `aria-label` and tooltip (`src/lib/ui/page-create-action.ts`).

The planner's month name inside its glass band is the period control, not a second title — keep it.

---

## Shared blocks

`src/components/glass/`, one file each. Use them before writing classes by hand:

| Block | Use |
|---|---|
| `GlassCard` | Any card. `title`, `subtitle`, `icon`, `actions` render `SectionHeader`; `flush` lets rows reach the edges |
| `GlassInset` | Tile or row inside a `GlassCard`; as a button or `Link` it is a 44px target |
| `KpiTile` | A hero figure, four at most. A number is money; a string is shown as written. `inCard` inside a `GlassCard` |
| `StatusChip` | A status or short fact, with its word |
| `InCardTabs` | A choice inside a card |
| `WalletSelect` | Picking a wallet |
| `PageState` | Empty, error or not found |

Never a `GlassCard` inside another, and no `bg-card` box on glass.

```tsx
import { KpiTile } from '@/components/glass/KpiTile';

<div className="grid grid-cols-1 gap-3 min-[360px]:grid-cols-2 sm:gap-4">
  <KpiTile label="Balance" amount={balance} tone={balance < 0 ? 'overdue' : 'success'} />
  <KpiTile label="Pagos" amount="12 de 25" />
</div>
```

**Icons** in a card header go in the glass pill that `SectionHeader` draws, in the foreground color. Cards do not have an accent color of their own. Color means status (`STATUS_*_CLASS`) or a brand (`WalletProviderIcon`).

**Retired, do not use in new code:** `METRIC_STRIP_CLASS`, `KPI_METRIC_CARD_SHELL_CLASS`, `STATUS_BADGE_CLASS`, `.card-surface` and `ui/card`. A few old components still import them.

---

## Panel financiero card kit

Every card uses one anatomy. Rules: `DESIGN.md` → **Cards, tiles and chips** and **Panel financiero**.

```tsx
import { GlassCard } from '@/components/glass/GlassCard';
import { GlassInset } from '@/components/glass/GlassInset';

<GlassCard icon={Receipt} title="Gastos de la quincena" subtitle="4 pendientes" actions={sortMenu}>
  <GlassInset>…</GlassInset>
</GlassCard>
```

- **Shell:** `GlassCard`: `MONTHLY_LIQUID_PANEL_CLASS` at `p-3 sm:p-4` with a `SectionHeader` (glass icon pill, title, caption subtitle, actions slot).
- **Inside a card:** `GlassInset` (`PANEL_INSET_CLASS`) for tiles and grouped rows, or hairlines for lists. Never a `bg-card` box or a glass card per row.
- **Lists:** one card holds the tabs and the list (`ExpenseTable variant="list" foldPaid`, `FortnightCardPaymentsPanel` / `FortnightLoanPaymentsPanel variant="list"`).
- **Money:** hero `text-2xl font-semibold`, stat `text-lg font-bold`, row `text-sm font-semibold`. **Bars:** `h-2` totals, `h-1.5` sub-bars.
- **States:** `PageState inCard` for empty and error (`onRetry` adds "Reintentar"); `PanelCardSkeleton` (`src/components/loading/page-skeletons.tsx`) while loading.
- **Aside:** Billeteras → Presupuesto → Calendario flow after the main column below `xl`. Render each card once, in the same order at every width.
- **Unchanged by the kit:** the period bar, the header toolbar, the mobile dock, the tab pill, the row check button, the wallet · date line with its "en Nd" badge, and the wallet faces.

---

## Card vs table

| Choose | When |
|---|---|
| **`DataTable`** (Operaciones) | Tabular data, sortable columns, ≥ 4 attributes per row. It brings its own glass card; pass `embedded` only inside a card that already exists. `renderMobileRow` gives phones rows instead of a squeezed table |
| **One `GlassCard` with rows** (Categorías, Gastos programados) | A list: hairlines or `GlassInset` rows, `flush` when rows reach the edges |
| **A card per item** (Metas) | Few items, each with its own progress, status and actions |

Don't switch a domain from one to the other without a reason.

---

## Empty state

Use `PageState` (`src/components/glass/PageState.tsx`), `inCard` when it sits inside a card:

```tsx
<PageState
  kind="empty"
  title="No tienes préstamos activos"
  description="Registra un préstamo para seguir el calendario de pagos."
  action={{ label: 'Agregar préstamo', onClick: () => setCreateOpen(true) }}
/>
```

`EmptyState` (`src/components/EmptyState.tsx`) is the older block for a list; do not add new uses.

For a table that's loaded but filtered to zero, use the table's built-in `emptyMessage` prop instead.

---

## Forms and dialogs

| Pattern | Use |
|---|---|
| `<ResponsiveOverlay>` (`src/components/overlay/responsive-overlay.tsx`) | **Every** multi-field create/edit: centered Dialog `md+`, bottom Sheet below. Header Cancelar left, centered title, `sr-only` description, one full-width primary (`h-11 w-full rounded-xl`), no footer Cancelar. Phone sheets have a handle and close by dragging down; a control with its own vertical drag needs `data-no-sheet-drag`. Never hand-roll `isMobile ? <Sheet> : <Dialog>` |
| `<ConfirmDeleteDialog>` | Always for delete confirmations — same on both breakpoints, never a custom dialog |
| `<Collapsible>` | Optional/advanced fields inside a form |

Portaled selects inside an overlay call `useOverlaySelectOpenChange()` so closing the list does not dismiss the sheet.

### Delete

Viewport rule: below `md` swipe-to-delete only (hide the trash); `md+` quiet trash icon, no swipe. Both confirm with `ConfirmDeleteDialog`. Reference: `src/components/categories/CategoryTreeRow.tsx` + `SwipeDeleteAction`.

### Motion

Only the allow-list in `DESIGN.md` (currency ticker on hero totals, motion tabs for 2–3 in-page views, mobile pull to refresh on planner + collections, morph on billeteras/tarjetas, swipe delete below `md`). Use tokens: `duration-(--motion-panel) ease-(--ease-out-soft)`, `.motion-fade-in`, `.motion-slide-up`. Always honor reduced motion.

Form values: validate with Zod schemas from `src/schemas/`, drive with `react-hook-form`. Show the error inside the same overlay with `OverlayErrorBanner`, not on the page behind it.

---

## Tailwind tokens cheat sheet

These classes recur across canonical pages. Prefer them over inventing new ones.

### Cards & containers

`GlassCard` and `GlassInset`. Their classes are `MONTHLY_LIQUID_PANEL_CLASS` and `PANEL_INSET_CLASS` (`src/components/monthly/monthly-panel-shell.ts`); do not write a second glass recipe.

### Borders / dividers

- `border-b border-border/60` — card section divider
- `border-border/40` — subtle inline divider

### Text

- `text-foreground` — primary
- `text-muted-foreground` — secondary
- Section title: `SectionHeader` (`text-section`); subtitle `text-caption text-muted-foreground`
- Micro-label: `eyebrow text-muted-foreground`

### Money

Always `<Money>` (`src/components/money.tsx`): sans + `tabular-nums`, never `font-mono`. Format via `formatMoney` / `formatCurrency`.

`size`: `hero`, `row` or `caption`. `tone`: `auto` follows the sign; pass `neutral` for a balance.

### Status colors

Use `StatusChip`, or `STATUS_TEXT_CLASS`, `STATUS_FILL_CLASS` and `STATUS_SOFT_CLASS` from `src/lib/status-tone.ts` (`success`, `pending`, `overdue`, `income`, `expense`, `info`). Do not use raw palette classes (emerald, amber, rose, violet) for these states.

### Buttons

- Primary: default `<Button>` — electric blue in both themes (`bg-primary`). That fill is only for the primary action, a switch that is on, the active icon of the rail and the count bubble on a tab; a chosen option is a glass pill, never blue. Brand copy on navy (dates, links, Cancelar): `text-primary-text`.
- Tall primary on a form: add `h-11`
- Icon-only: `<Button variant="ghost" size="icon">` with `aria-label`
- Page primary action: register it in the app header (`primaryAction`), not as an in-page button or FAB
- The landing has its own pill buttons (`.mc-cta` in `src/components/landing/landing.css`); do not use them in the app

### Layouts

- KPI tiles: `grid grid-cols-1 gap-3 min-[360px]:grid-cols-2 sm:gap-4`
- Main + aside: `MONTHLY_PANEL_CONTENT_GRID_CLASS` with `MONTHLY_PANEL_MAIN_COLUMN_CLASS` and `MONTHLY_PANEL_SIDEBAR_COLUMN_CLASS` (`src/components/monthly/MonthlyPanelLayout.tsx`)
- Filter chips row: `FilterChip` in `flex gap-2 overflow-x-auto`; fade the ends with a mask, never with a `from-background` gradient
- Rail or dock: the `rail:` and `dock:` variants, or `useIsDockLayout()`; the dock also shows on a phone in landscape

---

## Component vocabulary (`src/components/ui/`)

| Component | Use |
|---|---|
| `Button` | Variants: `default`, `outline`, `ghost`, `destructive`. Sizes: `sm`, `default`, `lg`, `icon` |
| `Input` / `Label` / `Form` | Forms — pair with `react-hook-form` |
| `Select` | Dropdown filters. Add `aria-label` on `SelectTrigger` |
| `Badge` | Count bubble on a tab. A status is a `StatusChip` |
| `Toggle` / `ToggleField` | On/off settings |
| `Dialog` / `Sheet` | Only through `ResponsiveOverlay` and `ConfirmDeleteDialog` |
| `Collapsible` | Optional fields inside forms |
| `DataTable` | Sortable/filterable tables; brings its own glass card (see **Card vs table**) |
| `Skeleton` | Loading states inside cards |
| `Tooltip` | Auxiliary hints on icon-only buttons |
| `CurrencyInput` | All money inputs — never raw `<Input type="number">` for money |

Tabs for a whole view use `SegmentedControl` (`src/components/segmented-control.tsx`); inside a card, `InCardTabs`.

---

## Loading and error states

- **Loading (whole page)**: the archetype skeleton in `src/components/loading/page-skeletons.tsx` (`PlannerPageSkeleton`, `CollectionCardsSkeleton`, `CollectionTableSkeleton`, `SettingsPageSkeleton`, `FormPageSkeleton`); wallet and card details have their own beside the page components. Do not center a `Loader2`.
- **Loading (in-card)**: `<Skeleton/>` rows matching the eventual content. For a whole card use `PanelCardSkeleton` (the card silhouette).
- **Error**: `PageState kind="error"` with `onRetry` for a page or card; `ErrorBanner` (`src/components/error-banner.tsx`) inline in a form. Our own words, never the server's message.
- **Toasts** (`sonner`): for transient success/failure of mutations. Don't use toasts to communicate persistent state.

---

## Accessibility checklist (for any new page)

- Every icon-only button has `aria-label`.
- Filters use `FilterChip` (it sets `aria-pressed` or `aria-current`); tabs use `SegmentedControl` or `InCardTabs`, which bring the tab roles.
- Every target is at least 44px on phones, and text inputs are at least 16px.
- Status badges include the status word as text, not just color.
- Page section regions have `aria-label` if they're not framed by a heading.

---

## When in doubt

Read these files:

- Visual contract: `DESIGN.md`
- Tokens: `src/app/globals.css` (`:root`, `.dark`)
- Layout shell: `src/app/(app)/layout.tsx`
- Shared blocks: `src/components/glass/`
- Hero money: `src/components/money.tsx`
- Toolbar registration: `src/context/toolbar-actions-context.tsx` (reference page: `src/app/(app)/loans/page.tsx`)
- Responsive overlay: `src/components/overlay/responsive-overlay.tsx`
- Planner card kit reference: `src/components/FortnightColumn.tsx` (Gastos de la quincena) and `src/components/monthly/MonthlyBudgetSidebar.tsx`
- `flush` list reference: `src/components/scheduled/ScheduledList.tsx`
- Money format: `formatMoney` in `src/lib/money.ts`
