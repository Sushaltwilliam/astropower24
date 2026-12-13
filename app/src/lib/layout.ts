import { useWindowDimensions } from 'react-native';

/** At this width and above the app switches to its desktop layout: sidebar navigation and multi-column pages. */
export const WIDE_BREAKPOINT = 1024;
export const WIDE_MAX_WIDTH = 1180;
export const SIDEBAR_WIDTH = 248;

export function useWide() {
  return useWindowDimensions().width >= WIDE_BREAKPOINT;
}
