import '@testing-library/jest-dom/vitest';
import { afterEach, beforeAll, vi } from 'vitest';
import { cleanup } from '@testing-library/react';
import i18n from '@/i18n';

window.matchMedia ??= () => ({ matches: false, addEventListener() {}, removeEventListener() {} });
// jsdom lacks these; Radix switch/checkbox/select use them.
globalThis.ResizeObserver ??= class { observe() {} unobserve() {} disconnect() {} };
Element.prototype.scrollIntoView ??= function () {};
Element.prototype.hasPointerCapture ??= () => false;
Element.prototype.releasePointerCapture ??= () => {};

beforeAll(() => i18n.changeLanguage('en'));

afterEach(() => {
  localStorage.clear();
  cleanup();
  vi.unstubAllGlobals();
});
