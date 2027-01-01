import Utils from './Utils'

test('shows 24 hours in every language', () => {
  const evening = new Date(2026, 11, 30, 21, 5)
  const midnight = new Date(2026, 11, 30, 0, 5)
  for (const language of ['en-US', 'en-GB', 'el-GR']) {
    for (const method of ['toLocaleString', 'toLocaleTimeString']) {
      const original = Date.prototype[method]
      vi.spyOn(Date.prototype, method).mockImplementation(function (_, options) { return original.call(this, language, options) })
    }
    expect(Utils.formatTime(evening)).toBe('21:05')
    expect(Utils.formatTime(midnight)).toBe('00:05')
    expect(Utils.formatDateTime(evening)).toMatch(/21:05$/)
    vi.restoreAllMocks()
  }
})
