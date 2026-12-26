import { mount } from '@vue/test-utils'
import { expect, test, vi } from 'vitest'

import SJsonInput from './SJsonInput.vue'

const setMode = vi.hoisted(() => vi.fn())

vi.mock('jsoneditor', () => ({
  /** Only the mounted editor's mode changes matter for this watcher. */
  default: class {
    public set = vi.fn()
    public setMode = setMode
    public destroy = vi.fn()
  },
}))

test('applies the requested editor mode and keeps it when options omit a mode', async () => {
  const wrapper = mount(SJsonInput)

  try {
    await wrapper.setProps({ options: { mode: 'tree' } })
    expect(setMode).toHaveBeenCalledWith('tree')

    await wrapper.setProps({ options: {} })
    expect(setMode).toHaveBeenCalledTimes(1)
  } finally {
    wrapper.unmount()
  }
})
