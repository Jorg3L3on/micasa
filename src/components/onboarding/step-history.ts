/**
 * Each wizard step is one browser history entry (`/onboarding?paso=3`), so the
 * phone's Back button goes to the previous step instead of leaving the wizard.
 */
import { displayStepNumber } from '@/components/onboarding/OnboardingStepper';

const STEP_PARAM = 'paso';
/** Entry state: the step the entry before this one shows. */
const PREVIOUS_KEY = 'onboardingPrevious';

/** Internal step (0-based) named by the URL, or null when absent or out of range. */
export const stepFromSearch = (search: string, totalSteps: number): number | null => {
  const raw = new URLSearchParams(search).get(STEP_PARAM);
  if (raw === null || !/^\d+$/.test(raw)) return null;
  const step = Number(raw) - displayStepNumber(0);
  return step >= 0 && step < totalSteps ? step : null;
};

export const searchForStep = (search: string, step: number): string => {
  const params = new URLSearchParams(search);
  params.set(STEP_PARAM, String(displayStepNumber(step)));
  return `?${params.toString()}`;
};

const urlFor = (step: number) =>
  `${window.location.pathname}${searchForStep(window.location.search, step)}`;

export const replaceStepEntry = (step: number) =>
  window.history.replaceState(window.history.state, '', urlFor(step));

export const pushStepEntry = (step: number, previous: number) =>
  window.history.pushState({ [PREVIOUS_KEY]: previous }, '', urlFor(step));

export const previousEntryStep = (): number | null => {
  const value: unknown = (window.history.state as Record<string, unknown> | null)?.[PREVIOUS_KEY];
  return typeof value === 'number' ? value : null;
};
