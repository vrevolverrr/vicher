import type { TourStep } from '@/chat/ChatRecord';
import type { TourEvent } from '@/tour/HighlightTour';

export interface WalkthroughHost {
  /** The student picked stop `index` of `steps`: show it, then carry on from there. */
  pick(steps: readonly TourStep[], index: number): void;
  /** Tells `listener` which stop is on screen, for as long as the chat shows this walkthrough. */
  watch(listener: (event: TourEvent) => void): void;
}
