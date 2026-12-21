import { useReducedMotion, type Transition } from 'motion/react';

/* MotionConfig only silences separate x/y values. Full transform strings need this so visitors
   who ask for reduced motion still get the fade without the movement. */
export function useCalmTransition() {
  const reduced = useReducedMotion();
  return (transition: Transition): Transition =>
    reduced ? { ...transition, transform: { duration: 0 } } : transition;
}
