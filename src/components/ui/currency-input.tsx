'use client';

import * as React from 'react';
import { CircleX } from 'lucide-react';
import { Input } from '@/components/ui/input';
import { cn } from '@/lib/utils';

type CurrencyInputProps = Omit<
  React.ComponentPropsWithoutRef<'input'>,
  'value' | 'onChange' | 'type'
> & {
  value: unknown;
  onChange: (val: number) => void;
  /** Hide the leading `$` when a nearby chip (e.g. MXN) already labels currency. */
  hideSymbol?: boolean;
  /** Trailing clear control (Apple HIG text fields). */
  clearable?: boolean;
};

/** Normalize locale decimal comma and strip invalid chars; keep at most one `.`. */
export const sanitizeCurrencyDraft = (raw: string): string => {
  const normalized = raw.replace(/,/g, '.');
  let result = '';
  let sawDot = false;

  for (const char of normalized) {
    if (char >= '0' && char <= '9') {
      if (sawDot) {
        const fraction = result.slice(result.indexOf('.') + 1);
        if (fraction.length >= 2) continue;
      }
      result += char;
      continue;
    }

    if (char === '.' && !sawDot) {
      result += '.';
      sawDot = true;
    }
  }

  return result;
};

/** Parse a draft to a finite number, or 0 when empty / only `.`. */
export const parseCurrencyDraft = (draft: string): number => {
  if (draft === '' || draft === '.') return 0;
  const parsed = Number.parseFloat(draft);
  return Number.isFinite(parsed) ? parsed : 0;
};

/** Commit draft on blur: empty/`.` → 0; strip trailing `.`; clamp to 2 decimals. */
export const commitCurrencyDraft = (draft: string): number => {
  const sanitized = sanitizeCurrencyDraft(draft);
  if (sanitized === '' || sanitized === '.') return 0;
  const trimmed = sanitized.endsWith('.')
    ? sanitized.slice(0, -1)
    : sanitized;
  if (trimmed === '') return 0;
  const parsed = Number.parseFloat(trimmed);
  if (!Number.isFinite(parsed)) return 0;
  return Math.round(parsed * 100) / 100;
};

const withSeparators = (draft: string): string => {
  const [whole, fraction] = draft.split('.');
  const grouped = whole.replace(/\B(?=(\d{3})+$)/g, ',');
  return fraction === undefined ? grouped : `${grouped}.${fraction}`;
};

/** A stored number as the field shows it: `1234.5` → `1,234.5`; zero is empty. */
export const formatCurrencyDraft = (value: unknown): string => {
  const num = Number(value);
  if (!Number.isFinite(num) || num === 0) return '';
  return withSeparators(String(Math.round(num * 100) / 100));
};

const GROUPED_NUMBER = /^\d{1,3}(,\d{3})+(\.\d*)?$/;

/** Text typed or pasted in one go: a comma is a decimal mark unless it groups thousands. */
const readInserted = (text: string): string => {
  const clean = text.replace(/[^\d.,]/g, '');
  return GROUPED_NUMBER.test(clean) ? clean.replace(/,/g, '') : clean.replace(/,/g, '.');
};

const dropSeparators = (text: string): string => text.replace(/,/g, '');

export type CurrencyEdit = { text: string; caret: number };

/**
 * The field after `inserted` was put between `before` and `after`. Commas that
 * were already there are thousands separators; the caret stays behind the
 * character it followed, however the separators move.
 */
export const applyCurrencyEdit = (
  before: string,
  inserted: string,
  after: string,
): CurrencyEdit => {
  const head = dropSeparators(before) + readInserted(inserted);
  const draft = sanitizeCurrencyDraft(head + dropSeparators(after));
  const text = withSeparators(draft);
  let left = Math.min(sanitizeCurrencyDraft(head).length, draft.length);
  let caret = 0;
  while (left > 0) {
    if (text[caret] !== ',') left -= 1;
    caret += 1;
  }
  return { text, caret };
};

/** What one input event changed, from the text before it, the text after it and the caret. */
export const readCurrencyInput = (
  previous: string,
  next: string,
  caret: number,
): CurrencyEdit => {
  const after = next.slice(caret);
  const typed = next.slice(0, caret);
  let start = 0;
  while (start < typed.length && typed[start] === previous[start]) start += 1;
  return applyCurrencyEdit(typed.slice(0, start), typed.slice(start), after);
};

export const CurrencyInput = React.forwardRef<
  HTMLInputElement,
  CurrencyInputProps
>(function CurrencyInput(
  {
    value,
    onChange,
    className,
    placeholder = '0',
    disabled,
    onFocus,
    onBlur,
    onPaste,
    hideSymbol = false,
    clearable = false,
    ...props
  },
  ref,
) {
  const inputRef = React.useRef<HTMLInputElement>(null);
  React.useImperativeHandle(ref, () => inputRef.current as HTMLInputElement, []);
  const [focused, setFocused] = React.useState(false);
  // A new object per edit, so the caret is set again even when the text is the same.
  const [draft, setDraft] = React.useState<{ text: string; caret: number | null }>(() => ({
    text: formatCurrencyDraft(value),
    caret: null,
  }));
  const { text } = draft;

  React.useEffect(() => {
    if (!focused) setDraft({ text: formatCurrencyDraft(value), caret: null });
  }, [value, focused]);

  React.useLayoutEffect(() => {
    if (draft.caret != null) inputRef.current?.setSelectionRange(draft.caret, draft.caret);
  }, [draft]);

  const applyEdit = (edit: CurrencyEdit) => {
    setDraft(edit);
    onChange(parseCurrencyDraft(edit.text.replace(/,/g, '')));
  };

  const handleChange = (e: React.ChangeEvent<HTMLInputElement>) => {
    const next = e.target.value;
    applyEdit(readCurrencyInput(text, next, e.target.selectionStart ?? next.length));
  };

  const handlePaste = (e: React.ClipboardEvent<HTMLInputElement>) => {
    onPaste?.(e);
    if (e.defaultPrevented) return;
    e.preventDefault();
    const { selectionStart, selectionEnd } = e.currentTarget;
    applyEdit(
      applyCurrencyEdit(
        text.slice(0, selectionStart ?? text.length),
        e.clipboardData.getData('text'),
        text.slice(selectionEnd ?? text.length),
      ),
    );
  };

  const handleFocus = (e: React.FocusEvent<HTMLInputElement>) => {
    setFocused(true);
    onFocus?.(e);
  };

  const handleBlur = (e: React.FocusEvent<HTMLInputElement>) => {
    const committed = commitCurrencyDraft(text.replace(/,/g, ''));
    onChange(committed);
    setDraft({ text: formatCurrencyDraft(committed), caret: null });
    setFocused(false);
    onBlur?.(e);
  };

  const showClear =
    clearable &&
    !disabled &&
    (focused ? text.length > 0 : Number(value) !== 0 && Number.isFinite(Number(value)));

  // Rows of the overlay kit have no side padding: the symbol starts at the edge.
  const flush = /(^|\s)px-0(\s|$)/.test(className ?? '');

  return (
    <div className="relative min-w-0 flex-1">
      {hideSymbol ? null : (
        <span
          className={cn(
            'pointer-events-none absolute top-1/2 -translate-y-1/2 text-sm text-muted-foreground select-none',
            flush ? 'left-0' : 'left-3',
          )}
          aria-hidden
        >
          $
        </span>
      )}
      <Input
        ref={inputRef}
        {...props}
        type="text"
        inputMode="decimal"
        autoComplete="off"
        enterKeyHint={props.enterKeyHint ?? 'done'}
        className={cn(className, !hideSymbol && (flush ? 'pl-4' : 'pl-7'), showClear && 'pr-8')}
        value={text}
        onChange={handleChange}
        onFocus={handleFocus}
        onBlur={handleBlur}
        onPaste={handlePaste}
        placeholder={placeholder}
        disabled={disabled}
        aria-label={props['aria-label'] ?? 'Monto'}
      />
      {showClear ? (
        <button
          type="button"
          tabIndex={-1}
          aria-label="Borrar monto"
          className="absolute top-1/2 right-0 inline-flex size-7 -translate-y-1/2 items-center justify-center rounded-full text-muted-foreground transition-colors before:absolute before:-inset-2 hover:text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring/50"
          onMouseDown={(event) => event.preventDefault()}
          onClick={() => {
            setDraft({ text: '', caret: 0 });
            onChange(0);
          }}
        >
          <CircleX className="h-4 w-4" aria-hidden />
        </button>
      ) : null}
    </div>
  );
});
