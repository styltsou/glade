## Fenced code blocks

```typescript
type Block = { kind: "paragraph" | "code"; text: string };

export function render(block: Block): string {
  return block.kind === "code" ? block.text.toUpperCase() : block.text;
}
```

```python
def greet(name: str) -> str:
    return f"Hello, {name}!"
```

```bash
bun run storybook
```

Each header names its language. Click the name to open the language picker, and use the copy button to copy the source.
