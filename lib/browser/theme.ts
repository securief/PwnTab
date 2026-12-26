import type { ThemeMode } from '../domain/config';

export type ResolvedTheme = 'light' | 'dark';

const COLOR_SCHEME_META_CONTENT: Record<ThemeMode, string> = {
  system: 'light dark',
  light: 'light',
  dark: 'dark',
};

export function applyThemeToDocument(theme: ThemeMode, doc: Document = document): void {
  let meta = doc.querySelector<HTMLMetaElement>('meta[name="color-scheme"]');
  if (meta === null) {
    meta = doc.createElement('meta');
    meta.name = 'color-scheme';
    doc.head.appendChild(meta);
  }
  meta.content = COLOR_SCHEME_META_CONTENT[theme];
}

export function getSystemTheme(): ResolvedTheme {
  if (typeof window === 'undefined' || typeof window.matchMedia !== 'function') {
    return 'light';
  }
  return window.matchMedia('(prefers-color-scheme: dark)').matches ? 'dark' : 'light';
}

export function subscribeSystemTheme(onChange: (theme: ResolvedTheme) => void): () => void {
  if (typeof window === 'undefined' || typeof window.matchMedia !== 'function') {
    return () => undefined;
  }
  const media = window.matchMedia('(prefers-color-scheme: dark)');
  const handler = (event: MediaQueryListEvent): void => {
    onChange(event.matches ? 'dark' : 'light');
  };
  media.addEventListener('change', handler);
  return () => {
    media.removeEventListener('change', handler);
  };
}
