# Heading 1

A paragraph with **bold**, *italic*, ~~strikethrough~~, <u>underline</u>, `inline code`, a [web link](https://example.com), and notes linked with [[Project plan]], [[Daily notes|a wiki alias]], and [[Missing note]].

## Heading 2

### Heading 3

#### Heading 4

- Bullet item with **bold**
  - Nested bullet
    - Deeply nested bullet
- Second bullet

1. First ordered item
2. Second ordered item
   1. Nested ordered item
   2. Another nested ordered item

- [x] Checked task
- [ ] Unchecked task
  - [x] Nested checked task
  - [ ] Nested unchecked task

> A blockquote with a second line.
>
> And a second paragraph in the quote.

---

## Code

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

```
A bare fence stays plain text.
No language is written after the fence.
```

```
╭───────────────╮
│ Text diagram  │
╰───────────────╯
```

## Table

| Block | Markdown | Notes |
| --- | --- | --- |
| Heading | `# Heading` | Four levels |
| Task list | `- [x] Task` | Nested items |
| Math | `$E = mc^2$` | Inline and block |

## Math

Inline math such as $E = mc^2$ sits in a sentence, and $a^2 + b^2 = c^2$ is another formula.

$$
\int_0^1 x^2 \, dx = \frac{1}{3}
$$

## Mermaid

```mermaid
flowchart LR
  Idea --> Draft
  Draft --> Review
  Review --> Done
```

## Image

![A calm landscape](images/landscape.svg)
