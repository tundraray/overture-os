'use client';

import { useEffect, useLayoutEffect } from 'react';

const hasWindow =
  (globalThis as typeof globalThis & { window?: unknown }).window !== undefined;

export const useIsomorphicLayoutEffect = hasWindow
  ? useLayoutEffect
  : useEffect;
