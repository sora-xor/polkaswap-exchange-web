import { generateGlobalTypes, getDefaultCompilerOptions } from '@vue/language-core'
import ts from 'typescript'
import { readdir, readFile, writeFile } from 'node:fs/promises'
import { fileURLToPath } from 'node:url'
import { dirname, resolve, relative } from 'node:path'

const __filename = fileURLToPath(import.meta.url)
const __dirname = dirname(__filename)
const distRoot = resolve(__dirname, '../dist-ts')

// vue-tsc emits helper references for generic components. API Extractor operates
// without the Vue language service, so retain only the exact aliases in use.
const globals = ts.createSourceFile(
  'globals.d.ts',
  generateGlobalTypes(getDefaultCompilerOptions()),
  ts.ScriptTarget.Latest,
  true,
)
const globalModule = globals.statements.find((node) => ts.isModuleDeclaration(node) && node.name.text === 'global')
const vueAliases = new Map(
  globalModule.body.statements.filter(ts.isTypeAliasDeclaration).map((node) => [node.name.text, node]),
)

/** Preserve generated Vue types at their use sites before bundling a declaration file. */
function localizeVueTypes(fileName, source) {
  if (!source.includes('__VLS_') && !source.includes('globalThis.')) return source
  const file = ts.createSourceFile(fileName, source, ts.ScriptTarget.Latest, true)
  const edits = []
  const aliases = new Map(vueAliases)
  const slots = new Map()
  for (const statement of file.statements) {
    if (ts.isTypeAliasDeclaration(statement)) aliases.delete(statement.name.text)
    if (!ts.isVariableStatement(statement)) continue
    for (const variable of statement.declarationList.declarations) {
      if (variable.type && /^__VLS_\d+$/.test(variable.name.text)) {
        slots.set(variable.name.text, variable.type.getText(file))
      }
    }
  }

  const helpers = []
  const vueTypes = new Set(['ComputedRef', 'ExtractPropTypes', 'InjectionKey', 'VNode'])

  /** Follow transitive references once, including recursive aliases. */
  function collect(node) {
    // The auto-import file re-exports Vue types locally but is absent from the published library.
    if (
      ts.isQualifiedName(node) &&
      node.left.text === 'globalThis' &&
      vueTypes.has(node.right.text) &&
      node.getSourceFile() === file
    ) {
      edits.push([node.left.getStart(file), node.left.end, 'import("vue")'])
    }
    // API Extractor drops temporary slot variables. Inline the exact type of each local binding.
    if (ts.isTypeQueryNode(node) && slots.has(node.exprName.text) && node.getSourceFile() === file) {
      edits.push([node.getStart(file), node.end, slots.get(node.exprName.text)])
    }
    if (ts.isTypeReferenceNode(node) && ts.isIdentifier(node.typeName)) {
      const alias = aliases.get(node.typeName.text)
      if (alias) {
        aliases.delete(node.typeName.text)
        helpers.push(alias.getText(globals))
        collect(alias)
      }
    }
    ts.forEachChild(node, collect)
  }
  collect(file)

  let body = source
  for (const [start, end, replacement] of edits.reverse()) {
    body = body.slice(0, start) + replacement + body.slice(end)
  }
  return helpers.length ? `${body}\n${helpers.join('\n')}\n` : body
}

async function fixAliases(dir) {
  const entries = await readdir(dir, { withFileTypes: true })
  for (const entry of entries) {
    const entryPath = resolve(dir, entry.name)
    if (entry.isDirectory()) {
      await fixAliases(entryPath)
      continue
    }
    if (!entry.name.endsWith('.d.ts')) continue

    const content = await readFile(entryPath, 'utf8')
    const localized = localizeVueTypes(entryPath, content)
    const updated = localized.replace(/(['"])@\/([^'"\n]+)\1/g, (match, quote, targetPath) => {
      const absTarget = resolve(distRoot, targetPath)
      let relPath = relative(dirname(entryPath), absTarget).replace(/\\/g, '/')
      if (!relPath.startsWith('.')) relPath = './' + relPath
      return `${quote}${relPath}${quote}`
    })
    if (updated !== content) {
      await writeFile(entryPath, updated)
    }
  }
}

await fixAliases(distRoot)

const tableCardPath = resolve(distRoot, 'components/Table/STableCard.vue.d.ts')
const tableColumnPath = resolve(distRoot, 'components/Table/STableColumn.d.ts')

const tableCardDts = `import type { DefineComponent } from 'vue';
import type { TableActionColumnApi, TableColumnApi } from './api';
import type { TableRow } from './types';

export interface STableCardProps {
  row: { data: TableRow; index: number };
  columns?: (TableColumnApi | TableActionColumnApi)[];
  activeExpandColumn?: (TableActionColumnApi & { type: 'expand' }) | null;
  expanded?: boolean;
  selected?: boolean;
  selectable?: boolean;
}

export type STableCardEmits = {
  (event: 'select'): void;
  (event: 'expand'): void;
  (event: 'click:details'): void;
  (
    event: 'mouse-event:label',
    payload: { column: TableColumnApi | TableActionColumnApi; event: MouseEvent }
  ): void;
  (
    event: 'mouse-event:value',
    payload: { row: TableRow; column: TableColumnApi | TableActionColumnApi; event: MouseEvent }
  ): void;
};

declare const STableCard: DefineComponent<
  STableCardProps,
  {},
  {},
  {},
  {},
  {},
  {},
  STableCardEmits
>;

export default STableCard;
`

const tableColumnDts = `import type { DefineComponent } from 'vue';
import type {
  TableColumnType,
  TableColumnRowSelectableFunc,
  TableColumnCellValueFormatter,
  TableColumnAlign,
  TableColumnSortBy,
  TableColumnSortOrder,
} from './types';

declare const STableColumn: DefineComponent<{
  type?: TableColumnType;
  label?: string;
  prop?: string;
  width?: string;
  minWidth?: string;
  sortable?: boolean | 'custom';
  sortMethod?: (<T>(a: T, b: T) => number) | null;
  sortBy?: TableColumnSortBy;
  sortOrders?: TableColumnSortOrder[];
  formatter?: TableColumnCellValueFormatter | null;
  showOverflowTooltip?: boolean;
  align?: TableColumnAlign;
  headerAlign?: TableColumnAlign | null;
  className?: string;
  labelClassName?: string;
  selectable?: TableColumnRowSelectableFunc | null;
  reserveSelection?: boolean;
}>;

export default STableColumn;
`

await writeFile(tableCardPath, tableCardDts)
await writeFile(tableColumnPath, tableColumnDts)
