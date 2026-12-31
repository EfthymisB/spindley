import '@testing-library/jest-dom/vitest'

// jsdom has none
window.matchMedia ??= () => ({ matches: false })
window.ResizeObserver ??= class { observe () {} disconnect () {} }
