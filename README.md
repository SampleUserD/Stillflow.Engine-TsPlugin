# Stillflow.Engine-TsPlugin

# @stillflow/ts-plugin

@stillflow/ts-plugin is a zero-dependency TypeScript Language Service (tsserver) plugin for Stillflow.
It provides native IDE diagnostics, type inference, semantic syntax highlighting, and IntelliSense for Stillflow's compile-time DSL constructs (`$define`, `$root`, `$self`, `$(...)`, `mount_app`, and `<for each={...} as={...} index={...}>`) directly inside VS Code and other TS-powered editors—without modifying your source files on disk.

## Features

- Reactive Macro Inference (`$define`):
	- Transforms `$define($root, name, init)` and `$define($self, name, init)` into length-preserving virtual `let name = (init)` declarations inside tsserver, giving reactive variables full type inference, generic support, and autocompletion.
- Type-Safe Loop Inference (<for>):
	- Rewrites `<for each={collection} as={item} index={idx}>` into a typed generic helper (`__sfFor`) powered by `InferItem<C>` from `@stillflow/compiler/jsx-runtime`, automatically inferring the element type for item and number for idx.
- Exact Semantic Token & Diagnostic Mapping:
	- Preserves character offsets across macro rewrites, shifts diagnostic spans back to original source coordinates, and filters overlapping semantic classification tokens so syntax highlighting stays pixel-accurate.
- Zero Runtime Dependencies: Built against self-contained TypeScript Language Service interfaces with no external runtime packages or version lock-in.

## Installation

```bash
npm install -D @stillflow/ts-plugin @stillflow/compiler typescript@^5.7.0
```

## Configuration (tsconfig.json)

Add "@stillflow/ts-plugin" to compilerOptions.plugins and set jsxImportSource to "@stillflow/compiler":

```json
{
  "compilerOptions": {
    "target": "ESNext",
    "module": "ESNext",
    "moduleResolution": "Bundler",
    "jsx": "react-jsx",
    "jsxImportSource": "@stillflow/compiler",
    "plugins": [
      {
        "name": "@stillflow/ts-plugin"
      }
    ]
  },
  "include": ["src"]
}
```

Activating in VS Code

By default, VS Code uses its bundled TypeScript server and ignores workspace plugins until enabled:
1. Open any .tsx file in your project.
2. Press Ctrl + Shift + P (or Cmd + Shift + P on macOS).
3. Run TypeScript: Select TypeScript Version.
4. Select Use Workspace Version.

## Example

```tsx
import { FlushableCollection } from '@stillflow/collection'

interface Row {
  id: number
  label: string
  selected: boolean
}

// VS Code infers `rows: FlushableCollection<Row>` and `selectedHandle: number`
$define($root, rows, FlushableCollection.fenwick<Row>(1000))
$define($root, selectedHandle, -1)

function selectRow(handle: number) {
  selectedHandle = handle
}

$(
  <table>
    <tbody>
      {/* VS Code infers `row: Row` and `handle: number` inside the loop body */}
      <for each={rows} as={row} index={handle}>
        <tr class={row.selected ? 'danger' : ''}>
          <td>{row.id}</td>
          <td>
            <a sf:click={[selectRow, handle]}>{row.label}</a>
          </td>
        </tr>
      </for>
    </tbody>
  </table>
)

mount_app(document.body)
```

### Notes on TypeScript Versions

- Supported on TypeScript 5.x and 6.x (tsserver on Node.js).
- Native Go-based TypeScript 7 (tsgo) does not execute JavaScript tsserver plugins; for TS 7 environments, use @stillflow/compiler/jsx-runtime directly.

## License

MIT