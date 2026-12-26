/**
 * Run after building with TypeScript 5.9 (for the DOM types used by VueUse).
 * tsc --strict --noEmit --target esnext --module preserve --types node,web-bluetooth test/packaging/consumer.ts
 * The package must expose its declared types without the development workspace's global Vue imports.
 */
import type { SLink, SPopover, STable } from '@soramitsu-ui/ui'

type Row = { id: number }
type TableProps = Parameters<typeof STable<Row>>[0]
type Select = NonNullable<TableProps['onSelect']>

declare const select: Select

select([{ id: 1 }], { id: 2 })

// @ts-expect-error The clicked row must have the table's row type.
select([{ id: 1 }], { id: 'wrong' })

// @ts-expect-error Selection is an array of rows.
select({ id: 1 }, { id: 2 })

type IconSlot = NonNullable<InstanceType<typeof SLink>['$slots']['icon']>
declare const renderIcon: IconSlot
renderIcon({ class: 'active' })
// @ts-expect-error Named slot props must preserve their class type.
renderIcon({ class: 1 })

type Trigger = InstanceType<typeof SPopover>['$props']['trigger']
declare const setTrigger: (trigger: Trigger) => void
setTrigger('manual')
// @ts-expect-error Custom strings cannot be used as popover triggers.
setTrigger('bogus')
