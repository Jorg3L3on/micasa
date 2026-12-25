# MiCasa design system

Encode the UI in **tokens, recipes, and live screenshots of this codebase**. Do **not** commit third-party mockups or chat-attached reference images. Humans and agents should apply this file (plus the CSS tokens) when building or restyling screens.

**Canonical live surfaces** (match these, then roll the same language to other pages):

| Surface | Route | Code |
| --- | --- | --- |
| Marketing landing | `/` | `src/components/landing/*`. Same Geist + Manrope as the app; dark only. |
| Login and signup | `/login`, `/register` | `src/components/auth/*` (`AuthStage`, `auth-form-kit`) |
| Panel financiero | `/monthly/{year}/{month}` | `src/components/monthly/*`, `src/app/(app)/monthly/` |

Runtime tokens live in `src/app/globals.css` (`.dark` for the app; the landing's own rules are in `src/components/landing/landing.css`). Default theme is **dark** (`ThemeProvider` `defaultTheme="dark"`). **Light mode is a supported secondary theme** (toggle / `d` hotkey); new work must look correct in **both**, with dark still the primary product look.

Agent entry points:

- This file (`DESIGN.md`) — visual contract
- `.cursor/rules/fintech-ui-design-system.mdc` — cards, metrics, money type
- `.cursor/rules/ui-consistency.mdc` — chrome, CTAs, hierarchy (always on)
- `.cursor/rules/responsive-overlays.mdc` — Dialog/Sheet overlays (always on); points to **Overlays** below
- `.claude/skills/dashboard-ui/SKILL.md` (same copy in `.agents/skills/dashboard-ui/`) — page anatomy
- Overlay builds and migrations: `.claude/skills/responsive-overlay/SKILL.md` (`/responsive-overlay`)

---

## Visual contract

Navy canvas, glass cards, **electric-blue primaries**, **blue → magenta** accents. Primary actions use the shared `Button`. Atmosphere is soft blurred orbs, not busy illustration.

| Role | Hex | CSS / class |
| --- | --- | --- |
| Canvas | `#060914` | `--background` (dark) |
| Surface / sidebar | `#090e1d` | `--secondary`, `--sidebar` |
| Card | `#0d1327` | `--card` |
| Muted chip | `#12183a` | `--muted`, `--accent` |
| Text | `#f7f8ff` | `--foreground` |
| Muted text | `#9ca3af` | `--muted-foreground` |
| Electric blue (primary, brand) | `#3a37fc` | `--primary`, `--chart-1` |
| Primary text (on canvas) | `#f7f8ff` (dark, same as text) | `--primary-text`, `text-primary-text` |
| Violet glow / ring | `#911efe` | `--ring`, `--chart-4` (dark) |
| Pink | `#ee477a` | `--chart-2` (dark) |
| In-app and landing primary button | `#3a37fc` + violet ring | `Button` `variant="default"` |
| Hairline | `rgb(255 255 255 / 0.08–0.1)` | `--border`, `dark:border-white/[0.08]` |
| Success / paid | emerald (`#34d399`, `emerald-400`) | `--chart-3` |
| Danger | destructive token | `--destructive` |

Brand mark (`MicasaMark`): a rounded roof over an "M", filled with a diagonal gradient `#2563EB → #8B3FD9`. Display the exported `public/brand/mark.svg` (gradient on transparent). The plated versions are `public/brand/icon-rounded.svg` and `icon-square.svg` (white mark on the gradient). Do not redraw them: to change the artwork, re-export it and run `npm run import:brand-assets <export-dir>`, which also refreshes the favicons and PWA icons. `BrandLoader`'s comet trail follows the mark gradient. Route progress (`NextTopLoader`): `#3a37fc`.

Palette swatch (SVG, not a screenshot): [`docs/images/orion-tokens.svg`](docs/images/orion-tokens.svg).

---

## Two surfaces

### Marketing landing (`/`)

The landing is **dark only**. Its root carries `dark` and `mc-root`, so it shows the Orion dark tokens whatever theme the visitor uses in the app; there is no light landing and no theme toggle on it. Its rules live in `src/components/landing/landing.css` (classes prefixed `mc-`), and its example figures and copy in `src/components/landing/landing-data.ts`. `/privacy` and `/terms` keep `marketing-legal-shell` and follow the app theme.

- **Tokens:** canvas `#060914`, card `#0d1327`, text `#f7f8ff`, secondary text `#c9cee0` / `#aab1c9`, primary `#3a37fc` with the violet ring `#911efe`. Story colours: first quincena `#8f9bff`, second quincena `#e08cff`, paycheck `#34d399`, payments `#ffc45c`, storm charges `#ff8fb0`.
- **Fonts:** Manrope 800 for headlines, Geist for body, Geist Mono for eyebrows, day numbers and amounts. No landing-only typeface.
- **Header:** floating glass pill, sticky 12px from the top: mark + MiCasa, section links (hidden under 900px), Iniciar sesión (hidden under 520px), Crear cuenta. The brand mark is `public/brand/mark.svg`, never redrawn.
- **Hero:** a WebGL particle story in six scenes (El caos, El mes, El corte, El cobro, Los pagos, MiCasa) with a 2D label canvas on top. The headline, sublines and buttons are server-rendered HTML and paint first; the engine (`hero-engine.ts`, raw WebGL 1, no library) loads in its own chunk afterwards. From `md` up with motion allowed the hero pins and the scroll drives the scenes; below `md` it autoplays on a timer with a pause button. The camera follows the pointer and particles near it push away and brighten: pointer reaction is part of this page.
- **Fallbacks:** with `prefers-reduced-motion` nothing moves by itself: the hero rests on scene 3 (El mes se parte en dos), reveals, the word band and transitions are off. Without WebGL, or after a lost context, the hero shows the still `public/landing/hero-still-{desktop,mobile}.webp`. Both keep every section usable.
- **Calls to action:** pills. The primary one uses the app's primary fill and violet ring; the second is a ghost pill. One primary per view.
- **Product:** no screenshots. The sections are small playable pieces built from the example figures (panel with two quincenas, Simular compra, Proyección, Billeteras, four tiles). There is no pricing, testimonial or statistics section — the product has no paid plans; copy may say it is free. Statement import is described as uploading the card's PDF; the landing never says it connects to a bank.
- **Motion below the hero:** sections rise in and the statement lights up with CSS scroll timelines where the browser has them; elsewhere the final state shows. Cards lift on hover.
- **Money** on the landing is whole pesos from `formatPesos` in `landing-data.ts` (peso sign, thousands separators, no cents), tabular figures. Every figure and name on the page is an invented example.
- **Accessibility:** canvases are decorative; the story is also in the page as text. Any motion that starts by itself has a pause control. Touch targets are at least 44px; focus uses the violet ring.

### Logged-in app (and login)

- **Fonts:** Geist + Geist Mono for body/UI; **Manrope** (`--font-display`) for `h1`–`h3` and brand lockup. Money uses `<Money>` (sans, tabular).
- **Same navy tokens** as landing (`.dark` in `globals.css`).
- **`--primary` is electric blue** — icon pills, focus rings, toggle ON, active nav, semantic “selected”.
- **`--primary-text` (`text-primary-text`)** — dates, links, Cancelar, and money accents on the canvas. In dark this matches `--foreground` (`#f7f8ff`). Do not use `text-primary` for small copy on navy; `#3a37fc` is a fill color and is too dark to read.
- **Primary labeled buttons** use **electric blue** (`#3a37fc` in dark) with a violet ring (`Button` `variant="default"`), including the landing. Do not invent a second primary fill.
- **Atmosphere:** `AppAtmosphere` in `(app)/layout.tsx` (blue / pink / violet blurs). Login and signup share their own aurora (`AuthStage` in `src/components/auth/auth-stage.tsx`); both forms use `auth-form-kit.tsx` for fields, hints, the primary, and footer links.
- **Login and signup:** both sit on `AuthStage`, which puts the form in the planner glass shell (`MONTHLY_PANEL_SHELL_CLASS`) over the auth aurora, with an optional `aside` from 781px up and a compact `mobileHeader` below it. Signup is step 1 of five (`SIGNUP_STEPS` in `auth-form-kit.tsx`: Crea tu cuenta, then the four onboarding steps), drawn by `AuthStepBar` / `AuthSignupSteps`; the same five steps continue in the onboarding stepper. Fields, password input and hint (`AuthPasswordInput`, `password-hint.ts`), the consent line, the primary and the footer links all come from `auth-form-kit.tsx`. An existing email shows the API's generic register error inline under the field, never "the account exists".
- **Glass shells:** `MONTHLY_PANEL_SHELL_CLASS` in `src/components/monthly/monthly-panel-shell.ts` (adds `.orion-panel-glass`). Reuse it for planner chrome, summaries, and similar panels — do not invent a new glass recipe per page. Do **not** put a grid overlay on these cards.

```
orion-panel-glass relative rounded-2xl border border-border/60
dark:border-white/[0.12] dark:backdrop-blur-2xl dark:backdrop-saturate-120
```

Dark glass is even translucent navy (`#090e1d` at ~52%) with a luminous hairline and a floating blue-black shadow so atmosphere shows through. Do **not** put a grid overlay or corner sheen on these cards. Summary metrics sit on the panel without nested cards.

**Panel financiero card kit:** every card on the planner is the same `MONTHLY_LIQUID_PANEL_CLASS` glass shell at `p-3 sm:p-4` with a `SectionHeader` (glass icon pill, `text-section` title, `text-caption` subtitle, actions slot). Rows and tiles inside a card use `PANEL_INSET_CLASS` (faint glass inset, `rounded-xl`) or a `border-t` hairline — never `METRIC_STRIP_CLASS`, `bg-card/40` or a glass card per row. Lists (Gastos / Tarjetas / Préstamos) live in one "Gastos de la quincena" card with the tabs under the header and the sort menu in the header actions; paid expenses fold behind "Mostrar N pagados". Empty and error states use `EmptyState` inside the card; loading uses `PanelCardSkeleton` (the card silhouette). Money sizes: hero `text-2xl font-semibold`, stat `text-lg font-bold`, row `text-sm font-semibold`. Bars: `h-2` totals, `h-1.5` sub-bars (the commitment meter keeps `h-3.5`, the chrome track `h-1.5`). The aside (Billeteras, Presupuesto, Calendario) is not hidden below `xl`: it flows after the main column, so each card renders once in the same order on every width. The period chrome bar, the header toolbar, the mobile dock, the tab pill, the row check button, the wallet · date line and the due badge are unchanged by the kit.

**Billeteras and detail faces:** `WalletFlowFace` (Billeteras) and the detail heroes (`WalletVisualHero`, `CreditCardVisualHero`) share `WalletFaceArt`: a soft highlight over a 22px `AnimatedGridPattern` of white lines and a few squares that fade in once and then stay still. In the cover flow only the front face plays that entrance; the others are drawn at rest. Reduced motion keeps the lines and drops the squares. Do not hand-roll a second face background.

**Wallet face exception (Panel financiero):** `WalletFace` in `WalletCarouselPanel` keeps its own richer treatment: each face carries a Magic UI `AnimatedGridPattern` / `InteractiveGridPattern` with brand-tinted squares, provider tone `aura` (deep face + brand bloom), a brand-colored `ShineBorder` (`src/components/ui/shine-border.tsx`, one turn when it comes into view, then still), and a blurred brand halo from `getWalletAuraColors()`. Glass panels stay grid-free.

**Billeteras (cover flow, below `md`):** below `md` the list page is two sections (Efectivo y débito, Tarjetas de crédito), each a cover flow in the style of Arc's Cover flow (`src/lib/ui/wallet-cover-flow.ts`, `WalletCoverFlow`): the front face is flat and centered, neighbors turn toward the center and recede, the face art drifts inside its frame, and a soft shadow grounds the front card (no reflection); the selected card is remembered per session and restored when coming back from a detail. Drag or throw lands on the card the momentum reaches (a flick moves at least one card, the ends rubber-band); sideways trackpad scroll, arrow keys, Home/End and a click on a side card also move it. Cards size with `clamp(300px, 90cqw, 600px)`; side cards stay nearly opaque. Below `md` the two sections merge into one flow of every wallet (the type shows under the name, so there is no type switcher). Reduced motion jumps between cards with short fades and no turn or drift; the caption rises in from the direction of travel, and the metrics under the flow roll like Arc's metric card (`RollingNumber` digits turn to the new value, `RollingText` copy slides in from the travel side; reduced motion jumps the digits and fades the copy). Under it sit one row of three quick actions and an Últimos movimientos card (three rows with a round category-icon tile and a +/→ badge, name, category · date, signed amount; "Ver todos" at the top right of the card header; legend "Sin movimientos recientes" when empty). The list has no "x de y billeteras" footer. The quick actions are one row of three, each a short label with an icon above it: cash and debit get Movimiento (gasto or ingreso), Transferir and Ajustar saldo; credit and store cards get Compra, Pagar and Ajustar saldo. The list has no ⋯ menu: Editar and Eliminar live on the wallet and card detail pages. There is no dots slider and no metrics row: credit and store faces carry the same structure as the detail hero (name, `Corte x · Pago y`, Deuda total, Disponible, Límite, Utilización bar), where Disponible is the limit minus the balance minus what linked or card-paid loans still owe. Every card face and detail hero uses a 1.586:1 ratio, sized with container units. There are no hover, long-press or swipe-to-delete interactions. From `md` up a glass summary strip (Liquidez total, Deuda en tarjetas, Crédito disponible) tops the page. Faces stay solid; the summary and attention panels use the planner shell with no grid overlay.

**Billeteras attention (below `md`):** a wallet that needs attention shows its reason as a small pill on the top edge of its face, as on web: `text-status-pending` when due soon, `text-status-overdue` when negative or over limit. The flow shows one card at a time, so when a flagged wallet is not the front card, one quiet line under the flow ("1 billetera más requiere atención") jumps to the next one. There is no attention card.

**Billeteras (card gallery, `md` and up):** the web page is only a grid of wallet faces (`WalletFlowFace`, 2 columns, 3 from `lg`, 4 from `xl`, `gap-6`, cash and debit first, then cards). There are no tabs, totals, captions under the faces, movements panel, action pills or create tile: the face already shows the name, type and amount, the header create button adds a wallet, and a face is a link to the wallet or card detail page (it prefetches on hover and focus). The grid has `p-1.5` so the focus ring (`ring-2 ring-primary` with an offset) of the outer cards never clips. A wallet that needs attention (due soon, over limit, negative) shows its reason as a small `text-status-pending` pill on the top edge of its face. Plan: `docs/plans/wallets-master-detail-web-plan.md`, revision 3. Faces stay solid; there is no summary strip or attention block on web.

**Aura language (Panel financiero / planner):** the planner echoes the faces at lower intensity through one shared kit — `AuraSurface` (`src/components/aura/aura-surface.tsx`) and `src/lib/ui/aura-palette.ts` (`AURA_TONE_HEX`, `getAuraWalletColor`, `getAuraBloomImage`, `getAuraBarStyle`). Do not hand-roll blooms or glows.

- **Hero tiles** (Balance actual / Liquidez actual): the glass shell with `getAuraBloomImage` only (no grid, no shine) — emerald when healthy, destructive when negative — plus a health badge from `sm` up.
- **Static** `AuraSurface`: Liquidez month metrics outside the planner.
- **Gastos / Tarjetas / Préstamos rows:** inside the lists card, separated by hairlines, no bloom. Hue comes from `getDueRowTone` in `aura-palette.ts` for the due badge (Gastos) and the colored date (Tarjetas): pagado emerald, vencido destructive, vence en ≤7 días or falta dato amber, más adelante blue, sin cargo / cancelado neutral. Paid rows dim. The provider icon carries wallet identity.
- **Bars:** budget fills use `getAuraBarStyle`; the quincena progress is electric blue → violet with a glow (tracks are not `overflow-hidden` so the glow shows).
- **Tabs:** planner tab groups use `AURA_TAB_INDICATOR_CLASS` (glass pill + `.liquid-glass-pill-aura` halo). The wallet and card detail tabs use `DETAIL_TAB_BAR_PROPS` instead: a neutral frosted track (`.liquid-tabbar`) with a glossy `--primary` active pill (`.liquid-tabbar-pill`) in both themes, tabs sharing the width.

Sticky header: `bg-background/85 backdrop-blur-xl` and in dark `dark:bg-[#060914]/55` plus saturate so atmosphere shows through the chrome.

---

## Logged-in UI contract

Panel financiero is the reference for **tokens, glass, overlay chrome, and operate motion** — not a layout to paste onto Configuración or onto wallet and goal card faces. These decisions are locked; do not invent a second pattern. F1 and F2 live in **Glossary**, **Fintech data UI**, **Filters**, **Surfaces**, **Empty, error, and loading**, and **Chrome**. F3 screen choices (Operaciones as a mobile list, Billeteras mobile deck vs desktop faces, Alertas, onboarding, one mobile plus) are in **Surfaces** and **Chrome**.

### Page archetypes

Every logged-in route is one of four archetypes:

| Archetype | Purpose | Routes | Surface |
| --- | --- | --- | --- |
| **Planner** | Plan a period; period controls live in the page | Panel financiero (`/monthly/…`), Análisis (Proyección / Deudas / Simular compra), quincena (`/fortnight/…`, deep links only) | Glass via `MONTHLY_PANEL_SHELL_CLASS` |
| **Collection** | Scan and filter many records, one create action | Billeteras, Metas, Préstamos, Operaciones, Presupuestos | Calm cards / tables; glass only via the planner shell. Operaciones below `md` is a row list, not a table |
| **Detail** | One object, back to its collection | Billetera, estado de cuenta (tarjeta), meta | Same as collection; card faces stay solid |
| **Settings** | Quiet catalogs and account | Configuración (cuenta, categorías, plantillas, usuarios, conexiones) | Calm `bg-card` cards — **never** glass |

The quincena route stays for deep links and adopts planner chrome. It is **not** in the sidebar or the mobile dock.

### Chrome (toolbar-first)

- The **app header** owns the route title, search, filters, and the **one primary action** — register them with `useRegisterToolbarActions` (`src/context/toolbar-actions-context.tsx`). Rare actions go in the header overflow (`overflow` / `useRegisterToolbarOverflow`).
- **Create actions.** The header primary is an icon button in the glass group: `variant="ghost"`, `size="icon"`, `TOOLBAR_GLASS_GROUP_ITEM`. `aria-label` and the tooltip carry the verb (`Agregar meta`, `Ahorrar`, …). No visible label, in light and dark, including at 390px. Each page registers its own alta with `useRegisterToolbarActions`; the map lives in `src/lib/ui/page-create-action.ts`. Pages without their own alta use **Agregar gasto o ingreso**. On mobile, **Más** in the dock also offers **Agregar gasto** and **Agregar ingreso**, so that action stays available when the header primary is a page alta.
- **Desktop navigation** is a floating icon rail: three glass pills on the canvas (context + theme, the canonical destinations, alerts + ayuda + cuenta). Inactive icons are muted line icons. The active destination is a solid `bg-primary` circle. Tooltips and `aria-label` carry the names. Light and dark use Orion tokens (`bg-card` / `bg-secondary`, `border-border`, `shadow-panel`), not a light-only palette.
- Do **not** repeat the header title with an in-page heading. Do **not** add an in-page sticky action bar.
- Page rhythm under the header is **`space-y-5`**.
- The month name in the planner glass band stays — that band is the period control, not a second page title.
- Glass uses the single planner shell. Wallet and goal card faces stay solid. Do not glass-wash Configuración.
- Do not put a grid or a tinted wash on glass panels.

### Mobile map

- **Dock** is one floating icon pill: **Panel financiero**, **Billeteras**, **Tarjetas**, **Préstamos**, **Presupuestos**, **Configuración**, then **Más**. All six primaries stay in the pill.
- **Tarjetas** opens Billeteras (credit cards have no separate list; `/credit-cards` redirects there) and is the active icon on `/credit-cards/…`. **Presupuestos** opens `/settings/budgets`. Neither is a new destination.
- **Más** opens the overflow sheet: **Análisis**, **Operaciones**, the context switcher, theme, alerts, ayuda, cuenta, and **Agregar gasto o ingreso**.
- **Desktop rail order** (canonical): Panel financiero, Billeteras, Préstamos, Análisis, Operaciones, Configuración. Presupuestos lives under Configuración. Configuración stays in that list; the context switcher is the top pill.
- The active dock icon is a solid primary circle. Inactive icons stay muted. There is no visible label in the pill; the name is the tooltip and `aria-label`.

### Motion allow-list

Tokens first (see **Motion tokens**). Dialog and sheet open/close use `--motion-panel` + `--ease-out-soft`. Operate motion stays ≤ 320ms. Honor `prefers-reduced-motion` everywhere.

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

### Out of scope

Login and signup (one shared auth stage), admin, the tasks route, and OAuth consent keep their own surfaces. The marketing landing is dark only and has its own pill buttons (see Marketing landing).

---

## Layout and controls

Keep chrome **sparse**. One dominant labeled control per block; rare actions in `DropdownMenu`.

1. **Chrome row** — month / owner / prev-next as icon + Spanish `Tooltip`. No strip of equal-weight buttons.
2. **Content row** — wide data (wallet chips, KPI strips) full width **below** chrome, not squeezed beside nav icons.
3. **Primary work** — the repeated action (add expense, pay, etc.) sits next to the data it changes.

Tertiary view controls: `Button variant="ghost"` at `h-8`–`h-9`. Stronger secondary: `outline` + `rounded-xl`. Default buttons use the shared `Button` radius (`rounded-xl`) unless the control is a pill toggle (quincena). Landing CTAs are pills.

Icon-only: always `aria-label` + usually `Tooltip` in Spanish.

Binary preferences: `Toggle` / `ToggleField` (`src/components/ui/toggle.tsx`). ON = `bg-primary` (electric blue). Checkbox only for multi-select.

### Viewport delete

List/card delete is viewport-split (`md` = 768px):

- **`md+`:** quiet trash icon (`hidden md:inline-flex`), no swipe.
- **Below `md`:** swipe-to-delete only (`swipeEnabled={isMobile}`); hide the trash icon.

Shared row wrapper: `SwipeDeleteRow` (`src/components/ui/swipe-delete-row.tsx`) around the trailing control `SwipeDeleteAction`; tables opt in with `DataTable` `renderMobileRow`. Confirm with `ConfirmDeleteDialog`. Reference: `src/components/categories/CategoryTreeRow.tsx`. Shared swipe thresholds: `src/lib/ui/swipe-delete.ts`.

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

### Motion tokens

CSS variables in `globals.css` (respect `prefers-reduced-motion`):

| Token | Value | Use |
| --- | --- | --- |
| `--motion-fast` | 120ms | Press / toggle feedback |
| `--motion-base` | 200ms | Routine state / route fade |
| `--motion-panel` | 320ms | Dialog / sheet open-close |
| `--ease-out-soft` | cubic-bezier(0.22, 1, 0.36, 1) | Continuity |
| `--ease-spring` | cubic-bezier(0.16, 1, 0.3, 1) | Snappy micro feedback |

Utilities: `.motion-fade-in` (`--motion-base`) and `.motion-slide-up` (`--motion-panel`); both are disabled under reduced motion. Tailwind usage: `duration-(--motion-panel) ease-(--ease-out-soft) motion-reduce:animate-none` (as in `src/components/ui/dialog.tsx` / `sheet.tsx`). Route transitions use View Transitions + a short mobile page settle. Operate surfaces stay ≤ 320ms; no scroll-reveal theater on the planner. What may animate is fixed by the **Motion allow-list** above.

### Light mode inventory (known gaps)

Fix these when touching light parity (do not leave new hardcoded dark-only chrome):

- Glass / monthly shells: light uses `--shadow-card`; dark keeps Orion glass under `dark:`
- Primary `Button`: `--primary` fill in both themes (electric blue in `.dark`)
- The landing is dark only; it does not follow the theme toggle
- Card faces that are always “dark plastic” (e.g. wallet list card art) may stay dark by design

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

1. **Cancelar** — `Button variant="ghost"` + `text-primary-text`, absolute **left** in the header; `showCloseButton={false}` (no top-right **X**)
2. **Title** — centered (`text-base font-semibold`); **no** icon beside the title
3. **Description** — not visible; keep `DialogDescription` / `SheetDescription` as **`sr-only`** for accessibility
4. **Primary** — one full-width submit (`OVERLAY_PRIMARY_BUTTON_CLASS`); no second Cancelar or Guardar
5. **Body** — grouped bordered rows (below), single column on both breakpoints

All of this is owned by `ResponsiveOverlay`. Do not re-implement the header.

### Body anatomy (top to bottom)

Wrap the body in `flex flex-col gap-3` (a `<form>` when it submits). Only these blocks, in this order; skip the ones you do not need:

1. **Context line** — optional one-liner that explains where the record lands (e.g. `Va a: 2ª quincena · septiembre 2026`). `OverlayHint role="status"`.
2. **Error** — `OverlayErrorBanner`. One style; never a hand-rolled `bg-destructive/*` box.
3. **Grouped card** — `OVERLAY_GROUPED_CARD_CLASS`. Each field is a row:
   - label + control → `FormGroupedRow` (react-hook-form) or `GroupedRow` (`htmlFor` when the control has an `id`)
   - amount → `FormAmountRow` / `AmountRow` (MXN chip + big mono amount; label sits **above** the amount)
   - date → `DateStepper` (required) or `OptionalDateStepper` (nullable, e.g. Fecha límite)
   - hero amount (Agregar movimiento) → `FormAmountHero`: white panel (`bg-white`, `border-primary/30`, `shadow-sm`) above the grouped card, MXN pinned left and a centered (on the panel, not beside the prefix) `text-4xl` (`md:text-5xl`) bold mono figure; the 0 placeholder disappears on focus
4. **Extra sections** — `OverlaySectionLabel` + a second grouped card (e.g. "Datos de crédito", "Comisión").
5. **Hint** — `OverlayHint` **below** the card it explains. Never inside the card.
6. **Warnings** — amber notice (`InsufficientWalletExpenseNotice` style) when a value needs attention before saving.
7. **Toggle rows** — `ToggleField layout="row" className="px-3"` (optional `helper`), outside the card.
8. **Primary** — one `Button` with `OVERLAY_PRIMARY_BUTTON_CLASS`. Loading copy uses `…` (`Guardando…`).
9. **Secondary actions** — optional `Button variant="ghost"` with `OVERLAY_SECONDARY_BUTTON_CLASS`, below the primary (e.g. "Quitar plan"). Destructive ones add `text-destructive`.

### Sizes (fixed; do not override per screen)

| Element | Value | Source |
| --- | --- | --- |
| Dialog | `max-w-md`, `p-5`, `gap-4` | `ResponsiveOverlay` |
| Sheet | `side="bottom"`, `max-h` = `min(92dvh, 100dvh − safe-area-top − 0.75rem)` (header stays below the notch / Dynamic Island), `rounded-t-xl`, body `p-4` + safe-area bottom | `ResponsiveOverlay` |
| Header | `min-h-10`; Cancelar `h-9 px-2 text-primary-text`; title `text-base font-semibold` | `ResponsiveOverlay` |
| Grouped card | `rounded-xl border border-border/60 bg-card divide-y divide-border/60` | `OVERLAY_GROUPED_CARD_CLASS` |
| Row | `px-3 py-1.5`, `min-h-11`, `gap-3` | `GroupedRow` / `FormGroupedRow` |
| Row label | `w-[5rem] text-sm font-medium` | `OVERLAY_GROUPED_LABEL_CLASS` |
| Row label, wide ("1ª quincena") | `w-[6rem]`, same type | `GroupedRow` or `FormGroupedRow` with `labelWidth="wide"` / `OVERLAY_GROUPED_LABEL_WIDE_CLASS` |
| Select trigger in a row | `h-11`, borderless, transparent | `OVERLAY_ROW_TRIGGER_CLASS` |
| Text input in a row | `h-11`, borderless, transparent | `OVERLAY_ROW_INPUT_CLASS` |
| Number input in a row | same + `font-mono tabular-nums` | `OVERLAY_ROW_NUMBER_INPUT_CLASS` |
| Textarea in a row | `min-h-11`, borderless, `resize-none` | `OVERLAY_ROW_TEXTAREA_CLASS` |
| Amount | MXN chip + `text-2xl` (`md:text-4xl`) bold mono | `AmountRow` / `FormAmountRow` |
| Hint / context line | `px-1 text-xs text-muted-foreground` | `OverlayHint` |
| Section label | `px-1 text-xs font-medium text-muted-foreground` | `OverlaySectionLabel` |
| Primary | `h-11 w-full rounded-xl` | `OVERLAY_PRIMARY_BUTTON_CLASS` |
| Secondary | ghost, `h-9 w-full rounded-xl` | `OVERLAY_SECONDARY_BUTTON_CLASS` |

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

- Login, admin: out of scope. The marketing landing is dark only.
- Existing Dialog-only forms: migrate onto `ResponsiveOverlay` + the kit (one flow per change is fine)
- Do not extract a mega form wrapper that owns fields/validation; the kit stays presentational

Agent rule: `.cursor/rules/responsive-overlays.mdc`. Skill: `/responsive-overlay` (`.claude/skills/responsive-overlay/SKILL.md`).

---

## Fintech data UI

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

- `SectionHeader` (`src/components/section-header.tsx`) is the only section heading. `LiquidityPanelHeader` renders it. Page sections are `h2`; nested sections are `h3`. Do not add a second `h1`.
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
- **No colored left accents** (Jorge, 2026-11-15, Plania decision 41117366). No `border-l-[3px]` / `border-l-*` status or brand stripe on any card, tile, strip or row, no inline `borderLeftColor`, and no inset left shadow that draws one. Status goes on the value color, a `STATUS_BADGE` chip or a soft tint (`src/lib/status-tone.ts`). A neutral hairline (`border-l border-border/60`) for a nested list is fine. Enforced by `npm run validate:metric-strips`.
- Metric / KPI strips: `METRIC_STRIP_CLASS` (even calm border, `bg-card`). **No** tinted panel fills (`bg-*-500/5`). Enforced by the same validator.
  - Gastos programados and Ingresos programados (`src/components/scheduled/ScheduledSummary.tsx`) use one calm `bg-card` card split by hairlines, with a dot before 1ª / 2ª quincena (`bg-primary` / `bg-chart-4`, the same colours as the row chips) and a thin 1ª-vs-2ª bar under Al mes.
- Semantic status (both themes, `globals.css`): **success** (pagado), **pending**, **overdue** (vencido), **income**, **expense**, **info**. Each token has text (`text-status-*`), soft fill (`bg-status-*-soft`), and border (`border-status-*-border`). Use `STATUS_*_CLASS` in `src/lib/status-tone.ts`. Do not use raw Tailwind palette classes (emerald, rose, amber, violet, blue…) for these states.
- Brand badges (`WalletProviderIcon`, catalog in `src/lib/wallet-provider-icons.ts`) are a valid exception to that palette. The mark keeps the issuer hue so a billetera stays recognizable. That color is not income, expense, or paid. The short label or fallback glyph must stay at least 4.5:1 against the badge fill in both themes. Do not reuse those classes for status.
  - An expense row uses **expense** for the icon, the amount, and the type badge. A due or paid chip may use **overdue**, **pending**, or **success** — that is the time status, not a second type color.
  - Income rows use **income** the same way.
  - Overdue shares the destructive hue; it is its own token so Préstamos and the rest of the app match.
- Icon pills: `STATUS_SOFT_CLASS`, not a full card wash.
- `Button` `default` is `bg-primary` in both themes (no hex override). `destructive` stays full `--destructive` with `--destructive-foreground` in dark — do not fade it to `/60`.
- Hex in `className` only when no token exists. `#3a37fc` is `--primary`, dark `#060914` is `--background`, the light-mode status-bar strip is `--chrome-ink`, `#0d1327` is `--card` / `--popover`, `#090e1d` is `--secondary` / `--sidebar`. Marketing and login keep their own surfaces.
- Tables: footer row `border-t-2 border-border/60 bg-muted/30`, totals in `<Money size="row">`.
- Horizontal chips (wallets): `overflow-x-auto`, `shrink-0`, edge fades `from-background`.

Pages own **content only**. Do not re-wrap `(app)/layout.tsx` (sidebar, `AppAtmosphere`, sticky header, `container`). Page rhythm: `space-y-5`. Title, search, filters, and the primary action live in the app header — no in-page sticky action bar (see **Chrome**).

---

## Filters

- `FilterChip` (`src/components/filter-chip.tsx`) is a single on/off filter: Billeteras, Metas, Operaciones, and the Configuración mobile nav. It sets `aria-pressed` (or `aria-current="page"` when it is a link), can show a count, and uses a 44px target on mobile (`min-h-11`, `sm:min-h-9`) with a visible focus ring.
- `SegmentedControl` (`src/components/segmented-control.tsx`) chooses one of two or three views. It is the motion tabs (`variant="pill"`) so reduced motion already zeros the indicator. Use it for quincena, Presupuestos, and Análisis (Proyección / Deudas / Simular compra).

## Surfaces

Three surfaces. Radius does not change with the theme.

| Surface | Where | Radius | Shadow |
| --- | --- | --- | --- |
| Panel glass | `orion-panel-glass` / `MONTHLY_PANEL_SHELL_CLASS` (planner, auth stage, onboarding) | `rounded-2xl` (20px in this theme; do not override it to 16px per screen) | `--shadow-panel` (`shadow-panel`) |
| Calm card | `.card-surface`, settings cards | `rounded-xl` | `--shadow-card` (`shadow-card`) |
| Card face | Wallet and credit-card faces (Billeteras deck below `md`, grid from `md`) | `rounded-face` (1.375rem) | `--shadow-face` (`shadow-face`) |

**Billeteras layout.** Below `md`, Billeteras is a stacked deck of `wow` card faces, not calm rows. Each collapsed card shows a strip with the provider icon, the name, the type or cycle, and the primary amount (saldo or deuda). The next card overlaps only the bottom padding of that strip, so the amount stays readable. Touch, focus, Enter, and Space expand the card to the full face (Disponible, Límite, Utilización, the masked number, the temporary-limit chip, the holder, and “Fuera de la liquidez” when they apply). The following card moves down so it does not cover the expanded face. The last card is always fully visible. The deck springs open with `SPRING_LAYOUT`; `prefers-reduced-motion` skips the spring and snaps. From `md` up, the same wallets are card faces in a grid with no overlap. That face uses the `wow` tone: dark plastic in light and dark, like a physical card, not a theme surface (`isProviderCardDarkSurface`). Do not paint a light-theme version of the face. The Panel wallet strip may still use the theme-adaptive `aura` tone. The Prestamistas chip stays off this page.

**Alertas.** The bell sits in the desktop rail’s bottom pill. Below `md` it sits in the overflow sheet (Más). Opening it on a phone closes that sheet and shows a `ResponsiveOverlay` titled Alertas. From `md` it opens a menu to the right of the pill. Severity uses status tokens (`overdue`, `pending`, `info`). Empty, error, and loading use `EmptyState`, `ErrorBanner`, and skeletons.

**Onboarding** sits outside the `(app)` layout, so it draws `AppAtmosphere` itself and uses the planner glass shell (`rounded-2xl`), the type scale, and the Panel card kit. It continues signup's five steps: "Cuenta creada" is shown as step 1 and always done, then Billeteras, Ingresos, Gastos fijos and Resumen (`OnboardingStepper` in the aside from 781px, `OnboardingProgressBar` below it). Each step has one `h1` (the question) and one description line; the header names the next step. The card is capped to the viewport and its body scrolls, so header and footer never clip. The draft is saved per user in `localStorage` (`onboarding-draft-storage.ts`) and cleared on finish. Items are single rows (`OnboardingDeletableRow`, chips from `OnboardingChip`): wallets as bank chips with provider icons, income as one amount with its monthly equivalent and chips for when and where, fixed expenses with a 1ª / 2ª / Ambas toggle. A live "te queda libre" per quincena (`onboarding-preview.ts`) sits in the aside and, on phones, in a strip above the footer. Resumen shows the next two quincenas, Editar per group and the quincena diagram. Gastos fijos is optional ("Omitir por ahora"). Create copy starts with **Agregar**. Finishing goes straight to Panel financiero, with no toast or query flag.

**Primeros pasos** is the first card on Panel financiero for new accounts (`FirstStepsCard`, rules in `src/components/monthly/first-steps.ts`, facts from `loadFirstStepsFacts`). It is the card kit: liquid glass shell, `SectionHeader` ("Tu quincena está lista, {nombre}", "Primeros pasos · N de 4", Ocultar), and four `PANEL_INSET_CLASS` rows that link to their action. Items come from data: Cuenta y quincenas creadas (always done), Marca un gasto como pagado (or Agrega tus gastos fijos when there are no fixed expenses and nothing is paid), Agrega tu tarjeta de crédito, Invita a alguien a tu casa. It shows only when onboarding is complete, the account is younger than 30 days, an item is left, and Ocultar was not pressed (`localStorage`, keyed by user id).

Do not use `dark:rounded-*`, `rounded-[...]`, or `shadow-[...]`. A table inside a card passes `embedded` to `DataTable` so the card owns the border. Buttons use `rounded-xl` on the page and in overlays. KPI tiles are a calm card (`KPI_METRIC_CARD_SHELL_CLASS`) with the status on the label and value color: no left accent, no gradient fill. `--shadow-glow` is only the planner progress knob.

## Empty, error, and loading

- Empty lists, filters, and charts use `EmptyState` (`src/components/EmptyState.tsx`).
- Failures use one banner: `ErrorBanner` (`src/components/error-banner.tsx`). Overlays re-export it as `OverlayErrorBanner`. Route errors use `AppErrorScreen`.
- Each route `loading.tsx` matches its archetype (planner, collection cards, collection table, detail, settings, form) via `src/components/loading/page-skeletons.tsx`. The root splash stays the Orion brand loader.
- A button in progress shows a word with an ellipsis (`Guardando…`, `Creando…`). It does not show a spinner.
- Billeteras hides the “N de N” count until stored filters are applied and the list has finished loading.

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

## Do / don’t

**Do**

- Reuse CSS variables and the shared glass / CTA classes.
- Put **electric blue** on the primary action (app and landing); keep `--primary` for selection, icon-pill fills, and focus. Use `--primary-text` (`text-primary-text`) for dates, links, and amounts on navy — in dark that is `#f7f8ff`, same as body text.
- Match Panel financiero before inventing a new card language.
- Capture README screenshots from **this** app (see below).

**Don’t**

- Commit Orion/Oriton (or any vendor) mockup PNGs, or chat-attached reference frames.
- Paint whole panels with `bg-blue-500/5` / `bg-violet-500/5` for “identity.”
- Load a second marketing typeface. The landing uses Geist + Manrope, same as the app.
- Add a second orange button beside the primary CTA.
- Use `toISOString().split('T')[0]` for business dates (see `src/lib/calendar-dates.ts`).

---

## Page design rules (Panel as reference)

Jorge's rules for every new or redesigned app page, decided in the Simular compra review (MIC-I17, Nov 2026). They are also kept in Plania (project doc "UI design · how MiCasa pages look"). Panel financiero is the reference: when a page and Panel disagree, the page changes. Where an older rule above says otherwise, this section wins.

### Page frame

- The app header owns the title, the context switcher and the one primary action. No second title inside the page.
- Planner-style pages use Panel's grid: `MONTHLY_PANEL_CONTENT_GRID_CLASS` (one column, then **main 2/3 + aside 1/3 from `xl`**), `MONTHLY_PANEL_MAIN_COLUMN_CLASS` and `MONTHLY_PANEL_SIDEBAR_COLUMN_CLASS` (`src/components/monthly/MonthlyPanelLayout.tsx`).
- **Results go in the main column; inputs and controls go in the aside**, sticky from `xl` (`xl:sticky xl:top-24`). On phones the input comes first and the results after (`xl:order-*`).
- Every grid has an explicit single column below its breakpoint (`grid-cols-1` or Panel's grid) and its children get `min-w-0`. **Nothing scrolls sideways at 375 px**: `document.documentElement.scrollWidth` equals `clientWidth`.

### Tabs

- **Whole-view tabs** (Análisis: Proyección · Deudas · Simular compra): `SegmentedControl` in a glass frame (`MONTHLY_LIQUID_PANEL_CLASS`, `p-1 sm:p-1.5`), `stretch`, `AURA_TAB_INDICATOR_CLASS`, `GLASS_TAB_ACTIVE_LABEL_CLASS`, icon + label. Labels fit at 375 px; when they don't, phones get a short label (`sm:hidden` / `hidden sm:inline`), e.g. "Simular". A choice that changes the whole form right under these tabs (e.g. "¿Cómo lo pagas?") may use the same framed style.
- **Choices inside a card** (Panel's Gastos / Tarjetas / Préstamos): `SegmentedControl` on `GLASS_TAB_TRACK_CLASS` with `AURA_TAB_INDICATOR_CLASS` and `overflowControls="fade"`, stretched with 4 options or fewer (or 1–3 character labels), sized to content otherwise. Simular compra wraps it as `InCardTabs` (`src/components/wallets/liquidity/purchase/InCardTabs.tsx`); move it to a shared folder when a second page needs it.
- No groups of blue-filled chips for a single choice. A `bg-primary` fill is only the primary button and the active nav icon.

### Cards and tiles

- Every card is `MONTHLY_LIQUID_PANEL_CLASS` at `p-3 sm:p-4` and starts with `SectionHeader` (icon pill, title, one-line subtitle, actions slot for a chip, toggle or menu). No card without a header.
- Inside a card, rows and tiles use `PANEL_INSET_CLASS` or a hairline. No glass card inside a glass card, no `bg-card` boxes on glass, no tinted washes. The only wash is Panel's aura bloom (`getAuraBloomImage(AURA_TONE_HEX.*)`) on hero tiles and a verdict-type card, in the status tone.
- **Never a colored left accent** (a `border-l-[3px]` stripe or an inset left shadow) on a card, tile or row. Status goes on the value's color, a chip or a soft tint.
- **Hero metrics** use Panel's `AccountMetric` (`src/components/monthly/FortnightSummaryHero.tsx`) with `glassSurface`: icon pill, uppercase eyebrow, status chip, amount, caption. A figure that is not money ("1 de 29", a date) goes in `display`. Grid `grid-cols-1 min-[360px]:grid-cols-2`, four tiles at most.
- **Status chips** are Panel's soft chip: `Badge variant="outline"` + `STATUS_SOFT_CLASS[tone]`, `h-5 rounded-full border-transparent px-2 text-caption font-semibold`, short words ("Holgado", "En rojo", "Buena idea").

### Picking a wallet

- One `Select`: `WalletProviderIcon` + name in the trigger; the menu grouped **Tarjetas** / **Efectivo y débito**, each item with its line (cards: disponible · corte · pago; debit: saldo); the chosen wallet's line repeats under the trigger. Never a list of every wallet as radio rows (`WalletSelect` in Simular compra).

### Forms

- Use the overlay kit rows outside overlays too: `OVERLAY_GROUPED_CARD_CLASS` + `GroupedRow`, `AmountRow`, `DateStepper`; hints below the card, `OverlayWarning` for warnings, `ErrorBanner` for errors.
- One primary `Button` (`h-11 rounded-xl`); controls at least 44 px tall.
- Results recalculate on change (about 400 ms debounce) on desktop; on phones a primary button folds the form into a summary card with "Editar".

### Lists and charts

- Fold long lists with a full-width outline "Ver N más" / "Ver menos": about 8 lines in a detail, 12 rows in a table, 4 cards in a list. Put what the user changed first, then by size.
- Selected row: soft primary tint. Row in the red: soft overdue tint. Tables become row cards on phones.
- Charts take colors from `chart-theme.ts` and status tokens and axis money from `formatAxisMoney`; labels never overlap (thin them on phones); estimates are labeled with text ("Estimado"); a bar that opens detail is a real `button` with `aria-label`.
- Dates show the year when they are in a past month or more than 11 months away ("2ª de abril de 2026").

### States and data notices

- First load: skeletons with the card silhouettes. Recalculation: the last result stays dimmed with a "Calculando…" chip. Empty: `EmptyState` inside the card. Error: `ErrorBanner` with "Reintentar", the previous result dimmed under it.
- Data the page leaves out or assumes gets a one-line notice, with one action when there is a clear one ("Completar datos").

### Check before a PR

- Look at the page at **1440 and 375 px** in dark theme next to Panel, with sandbox data when the dev server is up: header, card shells, chips, tabs, no sideways scroll, no clipped text, long names truncated with `title`.
- `npm run ci` green; screenshots in the PR for a new page.

---

## Applying this to remaining app pages

When restyling Billeteras, Gastos, Tarjetas, Préstamos, etc.:

1. Pick the archetype (planner, collection, detail, settings) and keep domain structure (tables vs cards) from `.claude/skills/dashboard-ui/SKILL.md`.
2. Planner-grade panels use `MONTHLY_PANEL_SHELL_CLASS`; settings stay calm cards; card faces stay solid.
3. Register the one primary action in the app header; overflow for rare actions.
4. Metric strips stay calm: no colored left accent, no tinted fill.
5. Verify in **dark and light** at desktop and a narrow viewport.

---

## Refreshing README screenshots

Product captures for the README live in `public/landing/` (fictional house Hogar). One file per screen, viewport, and theme: `{id}-{desktop|mobile}-{dark|light}.webp`. Screens: `panel`, `billeteras`, `liquidez`, `plan`, `prestamos`, `metas`, `operaciones`, `toca-pagar`. The README links those files. Do not add a second copy under `docs/images/`, and do not commit captures that show a real name, email, wallet, issuer, or amount.

`docs/images/orion-tokens.svg` is the palette swatch drawn from the table above; update it if hex values change.
