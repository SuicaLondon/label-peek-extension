// Firefox exposes promise-based APIs on browser. Chromium uses chrome.
export const webext = (globalThis as typeof globalThis & { browser?: typeof chrome }).browser ?? globalThis.chrome
export const xOrigin = 'https://x.com/*'
