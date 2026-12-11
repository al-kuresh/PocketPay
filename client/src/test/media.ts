import { vi } from 'vitest'

/**
 * Fake the screen width for the admin panel's `lg`/`xl` switches (lib/media.ts). jsdom has no matchMedia.
 * 'desktop' matches every min-width query, 'laptop' only `lg` (64rem, 1024px), 'phone' none. Undo with
 * vi.unstubAllGlobals().
 */
export function setScreen(size: 'desktop' | 'laptop' | 'phone') {
  vi.stubGlobal('matchMedia', (media: string) => ({
    matches: media.includes('min-width') && (size === 'desktop' || (size === 'laptop' && media.includes('64rem'))),
    media,
    addEventListener: () => {},
    removeEventListener: () => {},
  }))
}
