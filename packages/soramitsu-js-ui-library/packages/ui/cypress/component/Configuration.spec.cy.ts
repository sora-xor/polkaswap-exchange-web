it('keeps runner environment values out of component browser code', () => {
  expect(Cypress.config('allowCypressEnv')).to.equal(false)
})
