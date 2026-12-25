/** @vitest-environment jsdom */

import { act, cleanup, render, screen } from '@testing-library/react';
import { hydrateRoot } from 'react-dom/client';
import { renderToString } from 'react-dom/server';
import { useCallback } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const nav = vi.hoisted(() => ({ refresh: vi.fn(), pathname: '/wallets' }));
const saved = vi.hoisted(() => ({ onSave: null as null | ((values: unknown) => Promise<void>) }));

vi.mock('next/navigation', () => ({
  useRouter: () => nav,
  usePathname: () => nav.pathname,
  useSearchParams: () => new URLSearchParams(),
}));
vi.mock('@/context/finance-context', () => ({
  useFinanceContext: () => ({ context: { type: 'house', id: 1 } }),
}));
// Stands in for the lazily loaded sheets: keeps the save handler for the test.
vi.mock('next/dynamic', () => ({
  default: () => (props: { onSave: (values: unknown) => Promise<void> }) => {
    saved.onSave = props.onSave;
    return null;
  },
}));

import { bumpDataVersion, getDataVersion, trackWrite } from '@/lib/api/data-version';
import { MonthlyOwnerGate } from '@/components/monthly/MonthlyPanelLayout';
import { MonthlyPanelError } from '@/components/monthly/MonthlyPanelError';
import { AppErrorScreen } from '@/components/app-error-screen';
import { useRegisterMonthlyPanelRefresh } from '@/components/monthly/monthly-panel-refresh';
import { PwaLifecycle } from '@/components/pwa/PwaLifecycle';
import {
  QuickCaptureHost,
  useQuickCapture,
} from '@/components/quick-capture/QuickCaptureHost';

const Panel = ({ request }: { request: { dataVersion: string } }) => (
  <MonthlyOwnerGate ownerKey="house-1" ownerInUrl request={request} fallback="esqueleto">
    $39,330.80
  </MonthlyOwnerGate>
);

beforeEach(() => {
  nav.refresh.mockReset();
  nav.pathname = '/wallets';
  document.cookie = 'micasa_data_version=; Max-Age=0; Path=/';
  vi.useFakeTimers({ toFake: ['Date'] });
  vi.setSystemTime(new Date('2026-12-10T18:00:00Z'));
  vi.stubGlobal('matchMedia', () => ({ matches: false, addEventListener() {}, removeEventListener() {} }));
  vi.stubGlobal('fetch', vi.fn(async () => new Response('{}')));
});

afterEach(() => {
  cleanup();
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

describe('Panel handed back by the router', () => {
  it('is shown at once when nothing changed', () => {
    const request = { dataVersion: getDataVersion() };
    render(<Panel request={request} />).unmount();
    render(<Panel request={request} />);
    expect(screen.queryByText('$39,330.80')).not.toBeNull();
    expect(nav.refresh).not.toHaveBeenCalled();
  });

  it('never paints old amounts on Back after a write; it waits for a new page (bug B)', () => {
    const request = { dataVersion: getDataVersion() };
    render(<Panel request={request} />).unmount();
    bumpDataVersion(); // e.g. paying a card on its own page
    const view = render(<Panel request={request} />);
    expect(view.container.textContent).toBe('esqueleto');
    expect(nav.refresh).toHaveBeenCalledTimes(1);

    view.rerender(<Panel request={{ dataVersion: getDataVersion() }} />);
    expect(view.container.textContent).toBe('$39,330.80');
    expect(nav.refresh).toHaveBeenCalledTimes(1);
  });

  it('offline it waits in the skeleton and asks once the network returns', async () => {
    const online = vi.spyOn(navigator, 'onLine', 'get').mockReturnValue(false);
    const request = { dataVersion: getDataVersion() };
    bumpDataVersion();
    const view = render(<><PwaLifecycle /><Panel request={request} /></>);
    expect(view.container.textContent).toBe('esqueleto');
    expect(nav.refresh).not.toHaveBeenCalled();
    online.mockRestore();
    await act(async () => {
      window.dispatchEvent(new Event('micasa:connection-restored'));
    });
    expect(nav.refresh).toHaveBeenCalledTimes(1);
  });

  it('asks again for a page requested before a write and received after it', () => {
    const asked = { dataVersion: getDataVersion() };
    bumpDataVersion();
    const view = render(<Panel request={asked} />);
    expect(view.container.textContent).toBe('esqueleto');
    bumpDataVersion();
    view.rerender(<Panel request={{ dataVersion: 'between' }} />);
    expect(view.container.textContent).toBe('esqueleto');
    expect(nav.refresh).toHaveBeenCalledTimes(2);
  });

  it('stays on screen while the user saves on it', () => {
    const request = { dataVersion: getDataVersion() };
    const view = render(<Panel request={request} />);
    bumpDataVersion();
    view.rerender(<Panel request={request} />);
    expect(view.container.textContent).toBe('$39,330.80');
    expect(nav.refresh).not.toHaveBeenCalled();
  });

  it('is asked again after midnight in Mexico City', () => {
    const request = { dataVersion: getDataVersion() };
    render(<Panel request={request} />).unmount();
    vi.setSystemTime(new Date('2026-12-11T06:00:05Z'));
    expect(render(<Panel request={request} />).container.textContent).toBe('esqueleto');
  });

  it('hydrates without a mismatch when another tab wrote during the load', async () => {
    const html = renderToString(<Panel request={{ dataVersion: '' }} />);
    expect(html).toContain('39,330.80');
    const root = document.createElement('div');
    root.innerHTML = html;
    bumpDataVersion();
    const onRecoverableError = vi.fn();
    const mounted = await act(async () =>
      hydrateRoot(root, <Panel request={{ dataVersion: '' }} />, { onRecoverableError }),
    );
    expect(onRecoverableError).not.toHaveBeenCalled();
    expect(root.textContent).toBe('esqueleto');
    act(() => mounted.unmount());
  });
});

const Screen = ({ read }: { read: () => Promise<void> }) => {
  useRegisterMonthlyPanelRefresh(useCallback(() => read(), [read]));
  const { openExpense } = useQuickCapture();
  return <button onClick={openExpense}>+</button>;
};

const comeBack = async () => {
  await act(async () => {
    document.dispatchEvent(new Event('visibilitychange'));
    window.dispatchEvent(new Event('focus'));
  });
};

describe('screens that read in the browser (Billeteras, Análisis, details)', () => {
  it('read again after "+" instead of only refreshing the route (bug A)', async () => {
    const read = vi.fn(async () => {});
    render(<QuickCaptureHost><Screen read={read} /></QuickCaptureHost>);
    act(() => screen.getByText('+').click());
    await act(async () => {
      await saved.onSave?.({ name: 'x', amount: 1, isPaid: true });
    });
    expect(read).toHaveBeenCalledTimes(1);
    expect(nav.refresh).not.toHaveBeenCalled();
  });

  describe('when the user comes back to the tab', () => {
    const later = () => vi.setSystemTime(Date.now() + 10 * 60_000);
    const writeInAnotherTab = () => {
      document.cookie = `micasa_data_version=other${Math.random()}; Path=/`;
    };
    const open = (read = vi.fn(async () => {})) => {
      render(<QuickCaptureHost><PwaLifecycle /><Screen read={read} /></QuickCaptureHost>);
      return read;
    };

    it('ask nothing when nothing was written, however long it took', async () => {
      const read = open();
      for (let i = 0; i < 3; i += 1) {
        later();
        await comeBack();
      }
      expect(read).not.toHaveBeenCalled();
      expect(nav.refresh).not.toHaveBeenCalled();
      expect(fetch).not.toHaveBeenCalled();
    });

    it('read again once after a write in another tab', async () => {
      const read = open();
      writeInAnotherTab();
      await comeBack();
      expect(read).toHaveBeenCalledTimes(1);
      expect(nav.refresh).not.toHaveBeenCalled();
      await comeBack();
      expect(read).toHaveBeenCalledTimes(1);
    });

    it('refresh the route instead when the screen has no browser reads', async () => {
      render(<QuickCaptureHost><PwaLifecycle /></QuickCaptureHost>);
      writeInAnotherTab();
      await comeBack();
      expect(nav.refresh).toHaveBeenCalledTimes(1);
    });

    it('read again on a new day in Mexico City', async () => {
      const read = open();
      vi.setSystemTime(new Date('2026-12-11T06:00:05Z'));
      await comeBack();
      expect(read).toHaveBeenCalledTimes(1);
      expect(nav.refresh).toHaveBeenCalledTimes(1);
      await comeBack();
      expect(read).toHaveBeenCalledTimes(1);
    });

    it('do not repeat the refresh of a save made here', async () => {
      const read = open();
      await trackWrite(async () => {});
      await comeBack();
      expect(read).not.toHaveBeenCalled();
    });

    it('still read again when another tab wrote before a save made here', async () => {
      const read = open();
      writeInAnotherTab();
      await trackWrite(async () => {});
      await comeBack();
      expect(read).toHaveBeenCalledTimes(1);
    });

    it('read again after a save without an answer, and after a refresh that failed', async () => {
      vi.spyOn(console, 'error').mockImplementation(() => {});
      const read = open(vi.fn().mockRejectedValueOnce(new Error('x')).mockResolvedValue(undefined));
      await trackWrite(() => Promise.reject(new TypeError('Failed to fetch'))).catch(() => {});
      await comeBack();
      expect(read).toHaveBeenCalled();
      const failed = read.mock.calls.length;
      await comeBack();
      expect(read.mock.calls.length).toBeGreaterThan(failed);
      const recovered = read.mock.calls.length;
      await comeBack();
      expect(read).toHaveBeenCalledTimes(recovered);
    });

    it('wait while a form is open, then read on the next return', async () => {
      const read = open();
      const form = document.body.appendChild(document.createElement('div'));
      form.setAttribute('role', 'dialog');
      writeInAnotherTab();
      await comeBack();
      expect(read).not.toHaveBeenCalled();
      form.remove();
      await comeBack();
      expect(read).toHaveBeenCalledTimes(1);
    });
  });

  it('read again when the connection returns', async () => {
    const read = vi.fn(async () => {});
    render(<QuickCaptureHost><PwaLifecycle /><Screen read={read} /></QuickCaptureHost>);
    await act(async () => {
      window.dispatchEvent(new Event('micasa:connection-restored'));
    });
    expect(read).toHaveBeenCalledTimes(1);
    expect(nav.refresh).not.toHaveBeenCalled();
  });
});

describe('browser Back to a page with amounts rendered on the server', () => {
  const goBackTo = async (pathname: string, wrote: boolean) => {
    render(<PwaLifecycle />);
    if (wrote) bumpDataVersion();
    window.history.replaceState(null, '', pathname);
    window.dispatchEvent(new PopStateEvent('popstate'));
    expect(nav.refresh).not.toHaveBeenCalled(); // the router goes back first
    await new Promise((resolve) => setTimeout(resolve));
  };

  it('refreshes it only when something was written', async () => {
    await goBackTo('/transactions', false);
    expect(nav.refresh).not.toHaveBeenCalled();
    cleanup();
    await goBackTo('/transactions', true);
    expect(nav.refresh).toHaveBeenCalledTimes(1);
  });

  it('leaves the Panel to its own check', async () => {
    await goBackTo('/monthly/2026/12', true);
    expect(nav.refresh).not.toHaveBeenCalled();
  });
});

describe('a screen the server could not render', () => {
  const at = (pathname: string) => {
    nav.pathname = pathname;
    window.history.replaceState(null, '', pathname);
  };

  it.each([
    ['the Panel message', () => <MonthlyPanelError />],
    ['the error screen', () => <AppErrorScreen error={new Error('x')} reset={() => {}} />],
  ])('%s is asked again when the user comes back, once', (_name, failed) => {
    vi.spyOn(console, 'error').mockImplementation(() => {});
    at('/monthly/2026/12');
    const first = render(failed());
    expect(nav.refresh).not.toHaveBeenCalled();
    at('/wallets');
    first.unmount();

    at('/monthly/2026/12');
    const second = render(failed());
    expect(nav.refresh).toHaveBeenCalledTimes(1);
    second.unmount(); // the retry failed too: shown again without leaving
    render(failed());
    expect(nav.refresh).toHaveBeenCalledTimes(1);
  });

  it('Reintentar asks the server, not only React', () => {
    vi.spyOn(console, 'error').mockImplementation(() => {});
    const reset = vi.fn();
    render(<AppErrorScreen error={new Error('x')} reset={reset} />);
    act(() => screen.getByText('Reintentar').click());
    expect(nav.refresh).toHaveBeenCalledTimes(1);
    expect(reset).toHaveBeenCalledTimes(1);
  });
});
