// SPDX-License-Identifier: MIT
import { createContext, useContext } from 'react';
import type { Brand } from '../core';

export interface Theme {
  /** The customer's brand colour, from the workspace's widget appearance. */
  accent: string;
  brandName: string;
  background: string;
  text: string;
  mutedText: string;
  border: string;
  surface: string;
}

export const DEFAULT_ACCENT = '#F05735';

export function themeFor(brand: Brand | null, dark: boolean): Theme {
  return {
    accent: typeof brand?.accent === 'string' && /^#[0-9a-fA-F]{6}$/.test(brand.accent) ? brand.accent : DEFAULT_ACCENT,
    brandName: brand?.name ?? '',
    background: dark ? '#17181A' : '#FFFFFF',
    text: dark ? '#F2F2F3' : '#1B1C1E',
    mutedText: dark ? '#A0A3A8' : '#62666D',
    border: dark ? '#2C2E31' : '#E4E5E7',
    surface: dark ? '#222427' : '#F6F6F7',
  };
}

export const ThemeContext = createContext<Theme>(themeFor(null, false));

export function useTheme(): Theme {
  return useContext(ThemeContext);
}
