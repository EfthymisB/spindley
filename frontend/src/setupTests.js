import '@testing-library/jest-dom/vitest'

window.matchMedia ??= () => ({ matches: false }) // jsdom has none
