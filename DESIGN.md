# MiCasa design system

One look for the whole app: the liquid glass of **Panel financiero**. When a page and Panel disagree, the page changes.

This file is the only source of truth for how MiCasa looks. If a skill, a rule file, a comment or an old plan says something else, follow this file and correct the other one. Each rule appears once.

It describes the target. MIC-I23 (Dec 2026) is moving the last old pages and shared components to it, so code that looks different is a leftover, not a second pattern to copy.

| Reference | Route | Code |
| --- | --- | --- |
| Panel financiero | `/monthly/{year}/{month}` | `src/components/monthly/*`, `src/app/(app)/monthly/` |
| Simular compra | `/wallets/liquidity?tab=simular` | `src/components/wallets/liquidity/purchase/*` |
| Overlays | Agregar gasto | `src/components/quick-capture/QuickExpenseSheet.tsx` |
| Login and signup | `/login`, `/register` | `src/components/auth/*` |
| Landing (locked, dark only) | `/` | `src/components/landing/*` |

Do not commit third-party mockups or reference images from a chat.

**Contents:** Tokens · Surfaces · Shared blocks · Page frame · Tabs and filters · Cards, tiles and chips · Lists, tables and charts · Forms and controls · Overlays · Money, dates and status · Empty, error and loading · Motion · Page notes · Glossary · Outside the app shell · Check before a PR · README screenshots

---

## Tokens

Runtime tokens live in `src/app/globals.css`. Dark is the default theme and the primary look; light is supported, and every change must look right in **both**.

| Role | Dark value | CSS / class |
| --- | --- | --- |
| Canvas | `#060914` | `--background` |
| Surface | `#090e1d` | `--secondary` |
| Card (popovers, solid fallback) | `#0d1327` | `--card`, `--popover` |
| Muted chip | `#12183a` | `--muted`, `--accent` |
| Text | `#f7f8ff` | `--foreground` |
| Muted text | `#9ca3af` | `--muted-foreground` |
| Electric blue (primary, focus ring) | `#3a37fc` | `--primary`, `--ring`, `--chart-1` |
| Primary text on canvas | `#f7f8ff` | `--primary-text`, `text-primary-text` |
| Pink | `#ee477a` | `--chart-2` |
| Emerald | `#34d399` | `--chart-3` |
| Violet | `#911efe` | `--chart-4` |
| Hairline | `rgb(255 255 255 / 0.1)` | `--border` |
| Danger | destructive token | `--destructive` |

- **`bg-primary` is only** the primary button, a switch that is on, the active icon of the desktop rail and the count bubble on a tab. It never marks a choice between options.
- `text-primary` is a fill color and is too dark to read on navy. Links, dates and Cancelar use `text-primary-text`.
- Hex in `className` only when no token exists. The light-mode status-bar strip is `--chrome-ink`.
- **Fonts:** Geist for text and money, **Manrope** (`--font-display`) for `h1`–`h3` and the brand lockup, Geist Mono for code-like text only. Never `font-mono` on an amount.
- **Atmosphere:** `AppAtmosphere` in `(app)/layout.tsx` (blue, pink and violet blurs). Glass lets it show through.
- **Brand mark** (`MicasaMark`): a rounded roof over an "M" with a diagonal gradient `#2563EB → #8B3FD9`. Use `public/brand/mark.svg`; the plated versions are `icon-rounded.svg` and `icon-square.svg`. Never redraw it: re-export the artwork and run `npm run import:brand-assets <export-dir>`, which also refreshes favicons and PWA icons. Route progress (`NextTopLoader`) is `#3a37fc`.
- Palette swatch: [`docs/images/orion-tokens.svg`](docs/images/orion-tokens.svg).

---

## Surfaces

| Surface | Where | Radius | Recipe |
| --- | --- | --- | --- |
| **Glass card** | Every card of every logged-in page, **Configuración and its catalogs included**; goal cards; login and onboarding | `rounded-2xl` | `GlassCard` (`MONTHLY_LIQUID_PANEL_CLASS`) |
| **Inset** | Rows and tiles inside a glass card | `rounded-xl` | `GlassInset` (`PANEL_INSET_CLASS`), or a hairline with no box |
| **Card face** | Wallets and credit cards only | `rounded-face` | Solid. `WalletFlowFace`, `WalletVisualHero`, `CreditCardVisualHero`, Panel's `WalletFace` |
| **Overlay** | Dialogs, sheets, menus, selects | Owned by the shared component | See **Overlays** |

Rules:

- No glass inside glass. No `bg-card` box on glass. No second glass recipe.
- No grid, sheen or tinted wash on glass. The one exception is Panel's aura bloom (`getAuraBloomImage(AURA_TONE_HEX.*)`) on `KpiTile` and on a verdict card, in the tone of the status.
- **No colored left accents** anywhere (Jorge, 2026-11-15, Plania decision 41117366): no `border-l-[3px]`, no colored `border-l-*`, no inline `borderLeftColor`, no inset left shadow. A neutral hairline for a nested list is fine. `npm run validate:metric-strips` enforces it.
- **Goal cards are glass.** They keep their icon and the color of their progress; the card itself has no color fill.
- Wallet and card faces stay solid and are dark plastic in both themes. Do not paint a light version.
- Retired, do not use in new code: `METRIC_STRIP_CLASS`, `KPI_METRIC_CARD_SHELL_CLASS`, `.card-surface`, `ui/card` on app pages, `STATUS_BADGE_CLASS`.
- No `dark:rounded-*`, `rounded-[...]` or `shadow-[...]` in a page. `--shadow-glow` is only Panel's progress knob.

---

## Shared blocks

`src/components/glass/`. Use these before writing classes by hand. They bring both themes, 44px targets on phones, `min-w-0` and truncation.

| Block | When to use it | What it replaces |
| --- | --- | --- |
| `GlassCard` | Any card on a page, settings included. With a `title` it always renders `SectionHeader`. `flush` lets rows reach the edges | `MONTHLY_LIQUID_PANEL_CLASS` + padding + `SectionHeader` by hand, `ui/card`, `rounded-* bg-card` boxes |
| `GlassInset` | A tile or row inside a `GlassCard`; as a button or `Link` it is a 44px target with hover and focus | `PANEL_INSET_CLASS` by hand, `bg-card` or `bg-muted` boxes on glass |
| `StatusChip` | A status or a short fact next to a value or title. `neutral` for facts that are not a status | `Badge` + `STATUS_SOFT_CLASS` by hand, `STATUS_BADGE_CLASS`, bordered badges |
| `InCardTabs` | A choice inside a card | `ui/tabs`, blue `SegmentedControl`s, groups of blue chips |
| `KpiTile` | A hero figure, four at most. `inCard` when it sits inside a `GlassCard` | `AccountMetric` outside Panel, `METRIC_STRIP_CLASS`, `KPI_METRIC_CARD_SHELL_CLASS`, `LiquidityVisualMetric` |
| `WalletSelect` | Picking a wallet, anywhere | Wallet radio lists and plain wallet selects |
| `PageState` | Empty, error or not found. `inCard` inside a card, otherwise it brings its own | `EmptyState`, `AppErrorScreen`, the 404 card, a page-level `ErrorBanner` |

Import each one from its own file, for example `@/components/glass/GlassCard`.

---

## Page frame

- The **app header** owns the title, search, filters and the **one primary action**. Register them with `useRegisterToolbarActions` (`src/context/toolbar-actions-context.tsx`); rare actions go to the header overflow (`useRegisterToolbarOverflow`). No second title in the page and no sticky action bar.
- The primary action is an icon button in the glass group: `variant="ghost"`, `size="icon"`, `TOOLBAR_GLASS_GROUP_ITEM`. The verb goes in `aria-label` and the tooltip ("Agregar meta"). The map of page actions is `src/lib/ui/page-create-action.ts`; pages without their own use **Agregar gasto o ingreso**.
- Pages own **content only**. Do not wrap `(app)/layout.tsx` again (navigation, atmosphere, header, container).
- Sections are separated by **`space-y-5`**.
- Wide pages use Panel's grid: `MONTHLY_PANEL_CONTENT_GRID_CLASS` (one column, then **main 2/3 + aside 1/3 from `xl`**), `MONTHLY_PANEL_MAIN_COLUMN_CLASS` and `MONTHLY_PANEL_SIDEBAR_COLUMN_CLASS` (`src/components/monthly/MonthlyPanelLayout.tsx`). Results go in the main column, inputs in the aside, sticky from `xl` (`xl:sticky xl:top-24`). On phones the input comes first (`xl:order-*`).
- Every grid has an explicit single column below its breakpoint and its children get `min-w-0`. **Nothing scrolls sideways at 375px.**
- Content respects the safe areas on all four sides, landscape included.

### Navigation

- The rail shows from 768px wide **and** 500px tall; anything smaller gets the dock, so a phone in landscape keeps it. In classes use the `rail:` and `dock:` variants (`globals.css`), in code `useIsDockLayout()` (`src/hooks/use-dock-layout.ts`); not `md:` for this.
- **Desktop rail:** two floating glass pills: the destinations in the middle, theme and alerts at the bottom. Order: Panel financiero, Billeteras, Préstamos, Análisis, Operaciones. The active one is a solid `bg-primary` circle; names are in the tooltip and `aria-label`.
- **Phone dock**, five slots with visible labels: **Panel**, **Billeteras**, the center **+** (Agregar gasto o ingreso), **Análisis**, **Más**. The active slot is a glass pill.
- **Más** is a bottom sheet (`src/components/more-sheet.tsx`) with what is not in the dock: the context switcher, Préstamos, Operaciones, Metas, Presupuestos, Configuración, alerts and theme.
- The **context switcher** (person or house) is at the left of the header: a pill with the name on desktop, a round icon button on phones, where a page with a back button shows that instead. Its menu opens Cuenta, which on desktop is the way into Configuración.
- Card detail pages keep Billeteras active. The quincena page is for deep links only and is not in the navigation.
- The source is `src/components/nav-destinations.ts`.

### Page types

| Type | Routes | Shape |
| --- | --- | --- |
| Planner | Panel financiero, Análisis, quincena | Period control on the page, 2/3 + 1/3 grid |
| Collection | Billeteras, Metas, Préstamos, Operaciones, Presupuestos | Search and filters in the header, one create action |
| Detail | Billetera, tarjeta, meta | Solid face or glass hero, then glass cards; back in the header |
| Settings | Configuración: cuenta, conexiones, actividad, programados, categorías, usuarios | Glass cards, `flush` lists |

All four use the same surfaces and blocks.

---

## Tabs and filters

- **Tabs for the whole view** (Proyección · Deudas · Simular compra): `SegmentedControl` in a glass frame (`MONTHLY_LIQUID_PANEL_CLASS`, `p-1 sm:p-1.5`), `stretch`, `AURA_TAB_INDICATOR_CLASS`, `GLASS_TAB_ACTIVE_LABEL_CLASS`, icon + label. Labels fit at 375px; if not, phones get a short one ("Simular"). A choice that changes the whole form right below may use the same frame. Wallet and card details use this style too.
- **A choice inside a card:** `InCardTabs`.
- The chosen option is always the glass pill with the aura halo and a `text-foreground` label. **Never a blue fill.**
- **Filters:** `FilterChip` (`src/components/filter-chip.tsx`) is one on/off filter, with `aria-pressed` (or `aria-current="page"` as a link) and an optional count. On = glass pill with aura; off = faint inset.
- **On/off settings:** `Toggle` / `ToggleField` (`src/components/ui/toggle.tsx`). Checkbox only to select several.

---

## Cards, tiles and chips

- Every card starts with a header: icon pill, title, one-line subtitle, actions at the right (a chip, toggle or menu). Only `PageState`, `KpiTile`, a goal card, a tab frame and Panel's period bar have none.
- Money sizes: `KpiTile` 24px semibold (a long one shrinks to the tile's width), stat `text-lg font-bold`, row `text-sm font-semibold`.
- `KpiTile` grid: `grid grid-cols-1 gap-3 min-[360px]:grid-cols-2 sm:gap-4`. A figure that is not money goes as text ("12 de 25").
- `StatusChip`: one or two words in sentence case ("Vencido", "En rojo", "Buena idea").
- Bars: `h-2` for totals, `h-1.5` for sub-bars, filled with `getAuraBarStyle` or a status color. The track of a glowing bar is not `overflow-hidden`.
- Blooms and glows come from `src/lib/ui/aura-palette.ts`. Never by hand.

---

## Lists, tables and charts

- A list lives inside one card, with hairlines or `GlassInset` rows, not a card per row. Phones get rows, not a squeezed table.
- Fold long lists with a full-width outline "Ver N más" / "Ver menos": about 8 lines in a detail, 12 rows in a table, 4 cards in a list. What the user changed goes first, then by size.
- Selected row: soft primary tint. Row in the red: soft overdue tint.
- `DataTable` brings its own glass card and padding: do not wrap it in a `GlassCard`. Inside a card that already exists pass `embedded`, so that card owns the edge. Totals row: `border-t-2 border-border/60`, amounts in `<Money size="row">`.
- A tap must show its result where the user is looking, or scroll to it.
- **Charts** (colors, axis money and tooltip are in **Money, dates and status**): labels sit under their points and never overlap (thin them on phones). A bar or point that opens something is a real `button` with `aria-label` and an area a finger can hit. A tooltip closes on scroll. Estimates say "Estimado".
- Quincena names inside a sentence add the year when they are in a past month or more than 11 months away ("2ª de abril de 2026"). Every other date follows **Money, dates and status**.

---

## Forms and controls

- Rows of the overlay kit are used on pages too: `OVERLAY_GROUPED_CARD_CLASS` + `GroupedRow`, `AmountRow`, `DateStepper`. Hints below the card, `OverlayWarning` for warnings, `ErrorBanner` for errors.
- One primary `Button` per form (`h-11 rounded-xl`), electric blue in both themes. `outline` for a strong second action, `ghost` for the rest.
- **On phones every target is at least 44px** and every text input at least 16px.
- Icon-only buttons have an `aria-label` and usually a `Tooltip`, in Spanish.
- Results recalculate on change (about 400ms debounce) on desktop. On phones a primary button folds the form into a summary with "Editar" and takes the user to the result. An invalid field disables that button.

### Form actions (Save / Cancelar / Cerrar / X)

| Situation | Pattern |
| --- | --- |
| **Responsive form overlay** (Dialog + Sheet) | Header **Cancelar** (`ghost` + `text-primary-text`, left) replaces the top-right **X**. Centered title. No footer Cancelar. One full-width primary (`h-11 w-full rounded-xl`). At most one dismiss and one primary — no duplicate Cancelar/Guardar. |
| Page / non-overlay forms | Footer **Cancelar** (`outline`) + primary (**Guardar** / **Crear** / …); optional header **X** whose `sr-only` label is **Cerrar** |
| Read-only / done / import result | Footer **Cerrar** only (or X alone) |
| Confirm (delete, archive, "continuar de todos modos") | `ConfirmDeleteDialog` (`tone="destructive"` default, `tone="default"` for non-destructive) — header **Cancelar** + one full-width confirm, on the shared overlay |

Rules:

- Overlay chrome and body match **Agregar gasto** (`src/components/quick-capture/QuickExpenseSheet.tsx`). See **Overlays** for the full spec.
- Loading copy uses the ellipsis character: `Guardando…` / `Eliminando…` / `Creando…`.
- Destructive confirms use a destructive primary; do not invent a second Cancelar in the footer of an overlay that already has header Cancelar.

### Viewport delete

List/card delete is viewport-split (`md` = 768px):

- **`md+`:** quiet trash icon (`hidden md:inline-flex`), no swipe.
- **Below `md`:** swipe-to-delete only (`swipeEnabled={isMobile}`); hide the trash icon.

Shared row wrapper: `SwipeDeleteRow` (`src/components/ui/swipe-delete-row.tsx`) around the trailing control `SwipeDeleteAction`; tables opt in with `DataTable` `renderMobileRow`. Confirm with `ConfirmDeleteDialog`. Reference: `src/components/categories/CategoryTreeRow.tsx`. Shared swipe thresholds: `src/lib/ui/swipe-delete.ts`.

---

## Overlays (Dialog / Sheet)

**Every** multi-field create or edit uses the shared **`ResponsiveOverlay`** (`src/components/overlay/responsive-overlay.tsx`): centered dialog from 768px up, bottom sheet below. Hand-rolled `isMobile ? <Sheet> : <Dialog>` forks are folded into it; Dialog-only multi-field forms gain the mobile sheet by moving onto it. Read-only drill-ins (e.g. the liquidez account detail) follow the same breakpoint split with a single **Cerrar**.

Overlays present differently by breakpoint:

| Breakpoint | Surface |
| --- | --- |
| Desktop (`md+`, ≥ 768px) | Centered modal **`Dialog`** |
| Mobile (`< 768px`) | Bottom **sheet** |

Mobile sheets follow Apple’s [Sheets](https://developer.apple.com/design/human-interface-guidelines/sheets) model (modal sheet rising from the bottom, scrollable content, dismissible).

**Reference implementation:** **Agregar gasto** — `src/components/quick-capture/QuickExpenseSheet.tsx` (Panel financiero). `AddTransactionDialog.tsx`, `WalletForm.tsx` (Nueva meta / billetera), and `WalletTransferDialog.tsx` follow it exactly. When in doubt, open Agregar gasto and copy it.

Open these components in the running app. Do not commit overlay screenshots.

| Overlay | Component |
| --- | --- |
| Agregar gasto | `src/components/quick-capture/QuickExpenseSheet.tsx` |
| Nueva meta / billetera | `src/components/WalletForm.tsx` |
| Transferir saldo | `src/components/wallets/WalletTransferDialog.tsx` |

- The breakpoint lives **inside** `ResponsiveOverlay` (`useIsMobile()` from `src/hooks/use-mobile.ts`). Callers never branch on `isMobile` for layout or field sizes.
- Same fields, order, and actions on both breakpoints.
- Keep component filenames as `*Dialog` / `*Sheet`; the dual presentation is always on.
- Portaled Select/popover menus call `handleSelectOpenChange` (render-prop arg or `useOverlaySelectOpenChange()`), so closing a menu does not dismiss the sheet.

### Overlay chrome (Dialog and Sheet)

Same language on both surfaces:

1. **Cancelar** — `Button variant="ghost"` + `text-primary-text`, at the **left** of the header (`dismissLabel="Cerrar"` on read-only surfaces); `showCloseButton={false}` (no top-right **X**)
2. **Title** — centered when it fits (`text-base font-semibold`); **no** icon beside the title
3. **Description** — not visible; keep `DialogDescription` / `SheetDescription` as **`sr-only`** for accessibility
4. **Primary** — one full-width submit (`OVERLAY_PRIMARY_BUTTON_CLASS`); no second Cancelar or Guardar
5. **Body** — grouped bordered rows (below), single column on both breakpoints

All of this is owned by `ResponsiveOverlay`. Do not re-implement the header.

**Closing a sheet by dragging:** sheets have a handle above the header and close when dragged down from anywhere, as long as nothing under the finger can still scroll up (`src/hooks/use-sheet-drag-dismiss.ts`); a busy form does not close. Sliders are left out on their own; any other control that needs a vertical drag opts out with `data-no-sheet-drag` (as in `CategoryIconPicker`).

### Body anatomy (top to bottom)

Wrap the body in `flex flex-col gap-3` (a `<form>` when it submits). Only these blocks, in this order; skip the ones you do not need:

1. **Context line** — optional one-liner that explains where the record lands (e.g. `Va a: 2ª quincena · septiembre 2026`). `OverlayHint role="status"`.
2. **Error** — `OverlayErrorBanner`. One style; never a hand-rolled `bg-destructive/*` box.
3. **Grouped card** — `OVERLAY_GROUPED_CARD_CLASS`. Each field is a row:
   - label + control → `FormGroupedRow` (react-hook-form) or `GroupedRow` (`htmlFor` when the control has an `id`)
   - amount → `FormAmountRow` / `AmountRow` (MXN chip + big amount, sans with tabular figures; label sits **above** the amount)
   - date → `DateStepper` (required) or `OptionalDateStepper` (nullable, e.g. Fecha límite)
   - hero amount (Agregar movimiento) → `FormAmountHero`: an inset surface with foreground tokens in both themes, above the grouped card, MXN pinned left and a centered (on the panel, not beside the prefix) `text-4xl` (`md:text-5xl`) bold figure, sans with tabular figures; the 0 placeholder disappears on focus
4. **Extra sections** — `OverlaySectionLabel` + a second grouped card (e.g. "Datos de crédito", "Comisión").
5. **Hint** — `OverlayHint` **below** the card it explains. Never inside the card.
6. **Warnings** — amber notice (`InsufficientWalletExpenseNotice` style) when a value needs attention before saving.
7. **Toggle rows** — `ToggleField layout="row" className="px-3"` (optional `helper`), outside the card.
8. **Primary** — one `Button` with `OVERLAY_PRIMARY_BUTTON_CLASS`. Loading copy uses `…` (`Guardando…`).
9. **Secondary actions** — optional `Button variant="ghost"` with `OVERLAY_SECONDARY_BUTTON_CLASS`, below the primary (e.g. "Quitar plan"). Destructive ones add `text-destructive`.

### Sizes (fixed; do not override per screen)

Text inputs are at least 16px on phones, or iPhone Safari zooms the page. With the keyboard open, the header and the primary stay reachable.

| Element | Value | Source |
| --- | --- | --- |
| Surface | Near-opaque glass with Panel's rim in both themes: `rounded-2xl` on the dialog, rounded top corners on the sheet. Owned by the kit, never set by a caller | `ResponsiveOverlay` |
| Dialog | `max-w-md`, `p-5`, `gap-4` | `ResponsiveOverlay` |
| Sheet | `side="bottom"`, `max-h` = `min(92dvh, 100dvh − safe-area-top − 0.75rem)` (header stays below the notch / Dynamic Island), body `p-4` + safe-area bottom only (the sheet covers the dock, so it reserves no room for it) | `ResponsiveOverlay` |
| Header | `min-h-11` (`md:min-h-10`); Cancelar at least 44px tall on phones, `px-2 text-primary-text`; title `text-base font-semibold`, truncated before it reaches Cancelar | `ResponsiveOverlay` |
| Grouped card | One inset with a hairline between rows; `rounded-xl` | `OVERLAY_GROUPED_CARD_CLASS` |
| Row | `px-3 py-1.5`, `min-h-11`, `gap-3` | `GroupedRow` / `FormGroupedRow` |
| Row label | `w-[5rem] text-sm font-medium` | `OVERLAY_GROUPED_LABEL_CLASS` |
| Row label, wide ("1ª quincena") | `w-[6rem]`, same type | `GroupedRow` or `FormGroupedRow` with `labelWidth="wide"` / `OVERLAY_GROUPED_LABEL_WIDE_CLASS` |
| Select trigger in a row | `h-11`, borderless, transparent | `OVERLAY_ROW_TRIGGER_CLASS` |
| Text input in a row | `h-11`, borderless, transparent | `OVERLAY_ROW_INPUT_CLASS` |
| Number input in a row | same + `font-sans tabular-nums` | `OVERLAY_ROW_NUMBER_INPUT_CLASS` |
| Textarea in a row | `min-h-11`, borderless, `resize-none` | `OVERLAY_ROW_TEXTAREA_CLASS` |
| Amount | MXN chip + `text-2xl` (`md:text-4xl`) bold, sans with tabular figures | `AmountRow` / `FormAmountRow` |
| Hint / context line | `px-1 text-xs text-muted-foreground` | `OverlayHint` |
| Section label | `px-1 text-xs font-medium text-muted-foreground` | `OverlaySectionLabel` |
| Primary | `h-11 w-full rounded-xl` | `OVERLAY_PRIMARY_BUTTON_CLASS` |
| Secondary | ghost, `w-full rounded-xl`, at least 44px tall on phones | `OVERLAY_SECONDARY_BUTTON_CLASS` |

Everything above is exported from `src/components/overlay/overlay-form.tsx` (and `responsive-overlay.tsx`). If a field type is missing, **add it to the kit** — do not style it inline in the caller.

### Banned inside overlays

- Native visible `<input type="date">` → `DateStepper` / `OptionalDateStepper`
- Stacked `FormLabel` over a bordered `Input` / `SelectTrigger` → grouped row
- `CurrencyInput` with the `$` prefix for the main amount → `AmountRow` / `FormAmountRow`
- Local copies of `GroupedRow`, the MXN chip, or `w-[5rem]` label spans → import from the kit
- `isMobile ? 'h-11' : 'h-10'` or any per-breakpoint field sizing; two-column field grids
- Hand-rolled error boxes; hints inside the grouped card
- Raw `Dialog`, `Sheet`, or `AlertDialog` for a form or a confirm → `ResponsiveOverlay` / `ConfirmDeleteDialog`
- A footer Cancelar, a top-right X, an icon beside the title, or a second primary

### Confirms

Every confirm (delete, archive, "registrar sin descontar", "transferir de todos modos") uses **`ConfirmDeleteDialog`** (`src/components/ConfirmDeleteDialog.tsx`), which sits on `ResponsiveOverlay`: header Cancelar, sr-only description repeated as body copy, one full-width confirm. `tone="destructive"` (default) for delete, `tone="default"` otherwise; set `confirmLabel` / `loadingLabel`.

**Overlay vs page:** long, multi-step, or deep-linkable flows belong on a **route**, not in a sheet. This section applies only when an overlay is the right choice.

**Exceptions**

- Login and admin keep their own surfaces.
- Existing Dialog-only forms: migrate onto `ResponsiveOverlay` + the kit (one flow per change is fine)
- Do not extract a mega form wrapper that owns fields/validation; the kit stays presentational

Agent rule: `.cursor/rules/responsive-overlays.mdc`. Skill: `/responsive-overlay` (`.claude/skills/responsive-overlay/SKILL.md`).

---

## Money, dates and status

- Amounts: **`<Money>`** (`src/components/money.tsx`). Sans with `tabular-nums` — never `font-mono`. Format with `formatMoney` / `formatCurrency` (`es-MX`). Negatives use that formatter’s single hyphen (`-$12.50`); do not prefix another minus or a `+`.
- Type scale (both themes, `text-*` utilities). Do not use `text-[Npx]`.

  | Step | Utility | Size | Use |
  | --- | --- | --- | --- |
  | Display | `text-display` | 30px / 700 | Rare hero words |
  | Title | `text-title` | 18px / 600 | The page title (`PageTitle`, the only `h1`) |
  | Section | `text-section` | 14px / 600 | `SectionHeader` (`h2`, nested `h3`) |
  | Body | `text-body` | 14px / 1.5 | Reading copy |
  | Caption | `text-caption` | 11px / 1.35 | Minimum size. Labels, hints |
  | Eyebrow | `eyebrow` | 11px / 600 / uppercase | Eyebrows. One utility, not a copied class string |

- `SectionHeader` (`src/components/section-header.tsx`) is the only section heading. `GlassCard` renders it from its `title`. Page sections are `h2`; nested sections are `h3`. Do not add a second `h1`.
- Truncated names keep the full string in `title` or `aria-label`. Short labels such as **Utilización** wrap; they are not clipped.
- Weight follows size: **hero** `font-bold`, **row** `font-semibold`, **caption** `font-medium` (`MONEY_SIZE_CLASS`). Color follows `MONEY_TONE_CLASS`: neutral `text-foreground`, positive `text-status-income`, negative `text-status-expense`.
- Chart axes use `formatAxisMoney` (`$`, `k` from 1,000, `M` from 1,000,000).
- Charts (`src/components/charts/chart-theme.ts`, `chart-tooltip.tsx`): fills and strokes come from `--chart-1`…`--chart-5` and the status tokens (`--status-income`, `--status-expense`, `--status-pending`, `--status-success`, `--status-info`). Axis ticks use `CHART_AXIS_TICK` (11px, `--muted-foreground`). Grid and cursor use `--border` / a foreground mix. Every tooltip is `ChartTooltip` (popover surface, `shadow-panel`, `text-caption`). Do not hardcode hex or a second palette inside a chart component. Slice order cycles `chartSliceColor`.
- Dates go through `src/lib/calendar-dates.ts` (`America/Mexico_City`). Do not call `toLocaleDateString`, `toLocaleString` for a month name, or keep a month-name array in a screen.
  - **Titles** (`formatMonthTitle`, `formatMonthHeading`, `formatMonthYearTitle`): capitalized. `Septiembre` in the current Mexico City year; `Septiembre 2025` or `Noviembre de 2025` otherwise.
  - **Phrases** (`formatMonthPhrase`, `formatMonthInPhrase`, `formatMonthYearPhrase`): lowercase. `septiembre`, or `septiembre de 2025`.
  - **Rows** (`formatDisplayDate` / `formatRowDate`): `31 may`, or `31 may 2025` when the year is not current.
  - **Ranges** (`formatWallClockDateRange`, `formatChartMonthRange`, fortnight labels): hide the year inside the current year. Show the year on both ends when the range crosses years.
  - **Chart axes** (`formatChartAxisMonth`): `sep`, or `sep 25`.
  - **Steppers** (`formatStepperDate`) always include the year. The control is an input, so the saved day stays unambiguous.
  - Statement parsers keep a month map because they read bank files. Préstamos uses these helpers.
- Currency inputs use the same sans + `tabular-nums` face so `0.00` has no gap around the decimal.
- **No colored left accents** (Jorge, 2026-11-15, Plania decision 41117366). No `border-l-[3px]` / `border-l-*` status or brand stripe on any card, tile, strip or row, no inline `borderLeftColor`, and no inset left shadow that draws one. Status goes on the value color, a `StatusChip` or a soft row tint. A neutral hairline (`border-l border-border/60`) for a nested list is fine. Enforced by `npm run validate:metric-strips`.
- Semantic status (both themes, `globals.css`): **success** (pagado), **pending**, **overdue** (vencido), **income**, **expense**, **info**. Each token has text (`text-status-*`) and a soft fill (`bg-status-*-soft`). Use `StatusChip`, or `STATUS_TEXT_CLASS` / `STATUS_FILL_CLASS` / `STATUS_SOFT_CLASS` in `src/lib/status-tone.ts`. No bordered badges. Do not use raw Tailwind palette classes (emerald, rose, amber, violet, blue…) for these states.
- Brand badges (`WalletProviderIcon`, catalog in `src/lib/wallet-provider-icons.ts`) are a valid exception to that palette. The mark keeps the issuer hue so a billetera stays recognizable. That color is not income, expense, or paid. The short label or fallback glyph must stay at least 4.5:1 against the badge fill in both themes. Do not reuse those classes for status.
  - An expense row uses **expense** for the icon, the amount, and the type badge. A due or paid chip may use **overdue**, **pending**, or **success** — that is the time status, not a second type color.
  - Income rows use **income** the same way.
  - Overdue shares the destructive hue; it is its own token so Préstamos and the rest of the app match.
- `Button` `default` is `bg-primary` in both themes (no hex override). `destructive` stays full `--destructive` with `--destructive-foreground` in dark — do not fade it to `/60`.
- Hex in `className` only when no token exists. `#3a37fc` is `--primary`, dark `#060914` is `--background`, the light-mode status-bar strip is `--chrome-ink`, `#0d1327` is `--card` / `--popover`, `#090e1d` is `--secondary`. Marketing and login keep their own surfaces.
- Tables: footer row `border-t-2 border-border/60 bg-muted/30`, totals in `<Money size="row">`.
- Horizontal strips: `overflow-x-auto`, `shrink-0` items. Fade the ends with `overflowControls="fade"` (`SegmentedControl`) or a `mask-image`, never with a `from-background` gradient on top: the page behind is not a flat color.

---

## Empty, error and loading

- **Empty, error, not found:** `PageState`. Say what happened in our own words, never the server's message. A page that failed offers "Reintentar".
- **Inline error** in a form or an overlay: `ErrorBanner` (`OverlayErrorBanner` in the kit). It is the only one.
- **First load:** skeletons with the silhouette of the final cards, in the same glass, until the data is there. Each `loading.tsx` uses `src/components/loading/page-skeletons.tsx`. The root splash is the brand loader.
- **Recalculating:** the last result stays, dimmed, with a "Calculando…" chip. After an error it stays dimmed under the message. A result that no longer matches the form is never shown as current.
- **A button in progress** shows a word with "…" (`Guardando…`), not a spinner.
- Data the page leaves out or assumes gets a one-line notice, with one action when there is a clear one ("Completar datos").

---

## Motion

### Motion tokens

CSS variables in `globals.css` (respect `prefers-reduced-motion`):

| Token | Value | Use |
| --- | --- | --- |
| `--motion-fast` | 120ms | Press / toggle feedback |
| `--motion-base` | 200ms | Routine state / route fade |
| `--motion-panel` | 320ms | Dialog / sheet open-close |
| `--ease-out-soft` | cubic-bezier(0.22, 1, 0.36, 1) | Continuity |
| `--ease-spring` | cubic-bezier(0.16, 1, 0.3, 1) | Snappy micro feedback |

Utilities: `.motion-fade-in` (`--motion-base`) and `.motion-slide-up` (`--motion-panel`); both are disabled under reduced motion. Tailwind usage: `duration-(--motion-panel) ease-(--ease-out-soft) motion-reduce:animate-none` (as in `src/components/ui/dialog.tsx` / `sheet.tsx`). Route transitions use View Transitions + a short mobile page settle. Operate surfaces stay ≤ 320ms; no scroll-reveal theater on the planner. What may animate is fixed by the allow-list below.

### Motion allow-list

Dialog and sheet open/close use `--motion-panel` + `--ease-out-soft`. Operate motion stays ≤ 320ms. Honor `prefers-reduced-motion` everywhere.

Apply **only**:

| Motion | Where |
| --- | --- |
| Currency ticker | Hero money amounts (planner summary, liquidez hero, préstamos / metas / presupuestos totals). **Not** table cells or list rows |
| Motion tabs | In-page choice of two or three views (quincena toggle, Presupuestos vs Plantillas, budget status views) |
| Pull to refresh (mobile only) | Planner, Billeteras, Metas, Préstamos, Operaciones, Análisis, and Presupuestos. The rest of Configuración (cuenta, categorías, plantillas, usuarios, conexiones) does not pull to refresh |
| Shared-element morph | Billeteras and tarjetas only. Do not add one for metas or préstamos |
| Animated face grid | `WalletFaceArt` on Billeteras and detail faces only. Decorative motion ends: nothing loops while the page is at rest |
| Tab content reveal | `RevealGroup` / `RevealItem` in the wallet and card detail tabs: items rise 8px and fade in, stagger capped so the whole reveal stays within 320ms. Resumen charts replay when the tab opens |
| Rolling metric figures | `MetricCard` (`src/components/arc/metric-card`) in the wallet detail period totals only |
| Swipe to delete | Below `md` only, then `ConfirmDeleteDialog` (see **Viewport delete**). Billeteras, metas, préstamos, plantillas, categorías, expense rows |

Planner-only (do not copy elsewhere): the fortnight progress knob, the bouncy summary accordion, the animated summary badge, and the commitment meter (`CommitmentMeter`: segment fill reveal and the legend ↔ segment highlight).

---

## Page notes

Decisions about single pages. The rules above still apply.

### Panel financiero

- The lists (Gastos / Tarjetas / Préstamos) live in one "Gastos de la quincena" card with the tabs under the header and the sort menu in its actions. Paid expenses fold behind "Mostrar N pagados" and are dimmed. Rows are split by hairlines, with no bloom.
- Row color comes from `getDueRowTone` in `aura-palette.ts`: pagado emerald, vencido destructive, vence en 7 días o menos o falta un dato amber, más adelante blue, sin cargo or cancelado neutral.
- The aside (Billeteras, Presupuesto, Calendario) flows after the main column below `xl`; nothing is hidden.
- Balance actual and Liquidez actual are the original of `KpiTile`: emerald when healthy, destructive when negative.
- The month name in the period bar is a control, not a second title.
- The commitment meter keeps `h-3.5`; the period track `h-1.5`.

**Wallet face exception (Panel financiero):** `WalletFace` in `WalletCarouselPanel` keeps its own richer treatment: each face carries a Magic UI `AnimatedGridPattern` / `InteractiveGridPattern` with brand-tinted squares, provider tone `aura` (deep face + brand bloom), a brand-colored `ShineBorder` (`src/components/ui/shine-border.tsx`, one turn when it comes into view, then still), and a blurred brand halo from `getWalletAuraColors()`. Glass panels stay grid-free.

**Primeros pasos** is the first card on Panel financiero for new accounts (`FirstStepsCard`, rules in `src/components/monthly/first-steps.ts`, facts from `loadFirstStepsFacts`). It is the card kit: liquid glass shell, `SectionHeader` ("Tu quincena está lista, {nombre}", "Primeros pasos · N de 4", Ocultar), and four `PANEL_INSET_CLASS` rows that link to their action. Items come from data: Cuenta y quincenas creadas (always done), Marca un gasto como pagado (or Agrega tus gastos fijos when there are no fixed expenses and nothing is paid), Agrega tu tarjeta de crédito, Invita a alguien a tu casa. It shows only when onboarding is complete, the account is younger than 30 days, an item is left, and Ocultar was not pressed (`localStorage`, keyed by user id).

### Billeteras

**Billeteras and detail faces:** `WalletFlowFace` (Billeteras) and the detail heroes (`WalletVisualHero`, `CreditCardVisualHero`) share `WalletFaceArt`: a soft highlight over a 22px `AnimatedGridPattern` of white lines and a few squares that fade in once and then stay still. In the cover flow only the front face plays that entrance; the others are drawn at rest. Reduced motion keeps the lines and drops the squares. Do not hand-roll a second face background.

**Billeteras below `md`** is one cover flow of every wallet (the type shows under the name, so there is no type switcher), in the style of Arc's Cover flow (`src/lib/ui/wallet-cover-flow.ts`, `WalletCoverFlow`): the front face is flat and centered, neighbors turn toward the center and recede, the face art drifts inside its frame, and a soft shadow grounds the front card (no reflection); the selected card is remembered per session and restored when coming back from a detail. Drag or throw lands on the card the momentum reaches (a flick moves at least one card, the ends rubber-band); sideways trackpad scroll, arrow keys, Home/End and a click on a side card also move it. Cards size with `clamp(300px, 90cqw, 600px)`; side cards stay nearly opaque. Reduced motion moves between cards with a short slide and no turn or drift. Under it sit one row of three quick actions and an Últimos movimientos card (three rows with a round category-icon tile and a +/→ badge, name, category · date, signed amount; "Ver todos" at the top right of the card header; legend "Sin movimientos recientes" when empty). The list has no "x de y billeteras" footer. The quick actions are one row of three, each a short label with an icon above it: cash and debit get Movimiento (gasto or ingreso), Transferir and Ajustar saldo; credit and store cards get Compra, Pagar and Ajustar saldo. The list has no ⋯ menu: Editar lives on the wallet and card detail pages, Eliminar there and in the long-press preview. There is no dots slider and no metrics row: credit and store faces carry the same structure as the detail hero (name, `Corte x · Pago y`, Deuda total, Disponible, Límite, Utilización bar), where Disponible is the limit minus the balance minus what linked or card-paid loans still owe. Every card face and detail hero uses a 1.586:1 ratio, sized with container units. Holding the front card opens `WalletCardPreview`: the enlarged face with Abrir detalle, the same quick actions and Eliminar. There are no hover or swipe-to-delete interactions.

**Billeteras attention (below `md`):** a wallet that needs attention shows its reason as a small pill on the top edge of its face, as on web: `text-status-pending` when due soon or missing its payment day, `text-status-overdue` when negative or over limit. The flow shows one card at a time, so when a flagged wallet is not the front card, one quiet line under the flow ("1 billetera más requiere atención") jumps to the next one. There is no attention card.

**Billeteras (card gallery, `md` and up):** the web page is only a grid of wallet faces (`WalletFlowFace`, 2 columns, 3 from `lg`, 4 from `xl`, `gap-6`, cash and debit first, then cards). There are no tabs, totals, captions under the faces, movements panel, action pills or create tile: the face already shows the name, type and amount, the header create button adds a wallet, and a face is a link to the wallet or card detail page (it prefetches on hover and focus). The grid has `p-1.5` so the focus ring (`ring-2 ring-primary` with an offset) of the outer cards never clips. A wallet that needs attention shows the same pill as on phones, on the top edge of its face. Plan: `docs/plans/wallets-master-detail-web-plan.md`, revision 3. Faces stay solid; there is no summary strip or attention block on web.

### Análisis

Three tabs: **Proyección**, **Deudas**, **Simular compra**. In Simular compra the form is the aside and the results the main column; nothing is stored, and the other two tabs never show the simulation.

### Configuración

Glass cards like the rest of the app, quiet in content: no KPI tiles beyond a total, no decorative motion. Catalog lists are one `flush` `GlassCard`. Gastos programados and Ingresos programados (`ScheduledSummary`) use one card split by hairlines, with a dot before 1ª / 2ª quincena (`bg-primary` / `bg-chart-4`) and a thin 1ª-vs-2ª bar under Al mes.

### Alertas

**Alertas.** The bell sits in the desktop rail’s bottom pill. Where the dock shows it is a row in Más; opening it closes that sheet and shows a `ResponsiveOverlay` titled Alertas. From the rail it opens a menu to the right of the pill. Severity uses status tokens (`overdue`, `pending`, `info`). Empty and error use `PageState inCard`; loading uses skeletons.

### Onboarding

**Onboarding** sits outside the `(app)` layout, so it draws `AppAtmosphere` itself and uses the planner glass shell (`rounded-2xl`), the type scale, and the Panel card kit. It continues signup's five steps: "Cuenta creada" is shown as step 1 and always done, then Billeteras, Ingresos, Gastos fijos and Resumen (`OnboardingStepper` in the aside from 781px, `OnboardingProgressBar` below it). Each step has one `h1` (the question) and one description line; the header names the next step. The card is capped to the viewport and its body scrolls, so header and footer never clip. The draft is saved per user in `localStorage` (`onboarding-draft-storage.ts`) and cleared on finish. Items are single rows (`OnboardingDeletableRow`, chips from `OnboardingChip`): wallets as bank chips with provider icons, income as one amount with its monthly equivalent and chips for when and where, fixed expenses with a 1ª / 2ª / Ambas toggle. A live "te queda libre" per quincena (`onboarding-preview.ts`) sits in the aside and, on phones, in a strip above the footer. Resumen shows the next two quincenas, Editar per group and the quincena diagram. Gastos fijos is optional ("Omitir por ahora"). Create copy starts with **Agregar**. Finishing goes straight to Panel financiero, with no toast or query flag.

---

## Glossary

Use these names in the UI, in `PageTitle`, and in the browser tab. The document title (`documentTitle`) matches the header for that route.

| Concept | Say | Do not say |
| --- | --- | --- |
| The section | **Operaciones** | Transacciones (as the page name) |
| One record | **movimiento** | transacción |
| Money container | **billetera** | cartera, or “cuenta” for a wallet |
| Signed-in profile | **Cuenta** (only under Configuración) | — |
| Credit-card statement | **Estado de cuenta** | — |
| Linked wallet on a loan | **Billetera relacionada** | Cuenta relacionada |
| Create | **Agregar** | Nueva / Nuevo on create actions |
| Badges | Sentence case (`Gasto`, `Ingreso`, `Pagada`) | all-lowercase or ALL CAPS badges |
| Ellipsis | **…** | `...` |
| Analysis section | **Análisis** | Liquidez y análisis, as a nav item |

**Análisis** is the section (nav, document title, header). Its three views are the tabs **Proyección**, **Deudas**, and **Simular compra**. The tab list is named Análisis. Simular compra (MIC-I17) took the place of Plan: a purchase described as contado, meses sin intereses or con intereses, with a verdict (Buena idea / Con cuidado / Mala idea por ahora, always with its reason and "Qué pasaría, no asesoría financiera"), quincena-by-quincena bars until payoff (by month past 2 years, by year past 10) and the payment calendar. Nothing is stored; Proyección and Deudas never show the simulation.

Default expense categories for a new home come from `DEFAULT_CATEGORY_CATALOG` in Spanish (`Comida`, not `Food`). Existing rows already stored as `Food` are not migrated in code.

---

## Outside the app shell

Admin, the tasks route and OAuth consent keep their own surfaces.

### Login and signup

- **Login and signup:** both sit on `AuthStage`, which puts the form in the planner glass shell (`MONTHLY_PANEL_SHELL_CLASS`) over the auth aurora, with an optional `aside` from 781px up and a compact `mobileHeader` below it. Signup is step 1 of five (`SIGNUP_STEPS` in `auth-form-kit.tsx`: Crea tu cuenta, then the four onboarding steps), drawn by `AuthStepBar` / `AuthSignupSteps`; the same five steps continue in the onboarding stepper. Fields, password input and hint (`AuthPasswordInput`, `password-hint.ts`), the consent line, the primary and the footer links all come from `auth-form-kit.tsx`. An existing email shows the API's generic register error inline under the field, never "the account exists".

### Landing (`/`)

The landing is **dark only**. Its root carries `dark` and `mc-root`, so it shows the Orion dark tokens whatever theme the visitor uses in the app; there is no light landing and no theme toggle on it. Its rules live in `src/components/landing/landing.css` (classes prefixed `mc-`), and its example figures and copy in `src/components/landing/landing-data.ts`. `/privacy` and `/terms` keep `marketing-legal-shell` and follow the app theme.

- **Tokens:** canvas `#060914`, card `#0d1327`, text `#f7f8ff`, secondary text `#c9cee0` / `#aab1c9`, primary `#3a37fc` with the violet ring `#911efe`. Story colours: first quincena `#8f9bff`, second quincena `#e08cff`, paycheck `#34d399`, payments `#ffc45c`, storm charges `#ff8fb0`.
- **Fonts:** Manrope 800 for headlines, Geist for body, Geist Mono for eyebrows, day numbers and amounts. No landing-only typeface.
- **Header:** floating glass pill, sticky 12px from the top: mark + MiCasa, section links (hidden under 900px), Iniciar sesión (shortened to **Entrar** up to 520px), Crear cuenta. All three stay on one row down to 320px. The brand mark is `public/brand/mark.svg`, never redrawn.
- **Hero:** a WebGL particle story in six scenes (El caos, El mes, El corte, El cobro, Los pagos, MiCasa) with a 2D label canvas on top. The headline, sublines and buttons are server-rendered HTML and paint first; the engine (`hero-engine.ts`, raw WebGL 1, no library) loads in its own chunk afterwards. From `md` up with motion allowed the hero pins and the scroll drives the scenes; below `md` it autoplays on a timer with a pause button. The camera follows the pointer and particles near it push away and brighten: pointer reaction is part of this page.
- **Fallbacks:** with `prefers-reduced-motion` nothing moves by itself: the hero rests on scene 3 (El mes se parte en dos), reveals, the word band and transitions are off. Without WebGL, or after a lost context, the hero shows the still `public/landing/hero-still-{desktop,mobile}.webp`. Both keep every section usable.
- **Calls to action:** pills. The primary one uses the app's primary fill and violet ring; the second is a ghost pill. One primary per view.
- **Product:** no screenshots. The sections are small playable pieces built from the example figures (panel with two quincenas, Simular compra, Proyección, Billeteras, four tiles). There is no pricing, testimonial or statistics section — the product has no paid plans; copy may say it is free. Statement import is described as uploading the card's PDF; the landing never says it connects to a bank.
- **Motion below the hero:** sections rise in and the statement lights up with CSS scroll timelines where the browser has them; elsewhere the final state shows. Cards lift on hover.
- **Money** on the landing is whole pesos from `formatPesos` in `landing-data.ts` (peso sign, thousands separators, no cents), tabular figures. Every figure and name on the page is an invented example.
- **Accessibility:** canvases are decorative; the story is also in the page as text. Any motion that starts by itself has a pause control. Touch targets are at least 44px; focus uses the violet ring.

---

## Check before a PR

- Look at the page at **375 and 1440px**, in **dark and light**, next to Panel: header, card shells, chips, tabs, no sideways scroll, no clipped text, long names truncated with `title`, big and negative amounts.
- On an iPhone: safe areas, nothing under the dock, no zoom on focus, fields and the primary reachable with the keyboard open.
- Empty, error and loading states.
- Business dates go through `src/lib/calendar-dates.ts`, never `toISOString().split('T')[0]`.
- `npm run ci` green; screenshots in the PR for a new page.

---

## Refreshing README screenshots

Product captures for the README live in `public/landing/` (fictional house Hogar). One file per screen, viewport, and theme: `{id}-{desktop|mobile}-{dark|light}.webp`. Screens: `panel`, `billeteras`, `liquidez`, `plan`, `prestamos`, `metas`, `operaciones`, `toca-pagar`. The README links those files. Do not add a second copy under `docs/images/`, and do not commit captures that show a real name, email, wallet, issuer, or amount.

`docs/images/orion-tokens.svg` is the palette swatch drawn from the table above; update it if hex values change.
