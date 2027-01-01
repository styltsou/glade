# Text diagrams demo

## Flow

```
┌──────────┐      ┌──────────┐      ┌──────────┐
│  Editor  │─────▶│  Parser  │─────▶│ Markdown │
│          │      │          │      │   file   │
└──────────┘      └────┬─────┘      └──────────┘
                       │
                       ▼
                  ┌──────────┐
                  │ Preview  │
                  └──────────┘
```

## Tree

```
notes/
┌── inbox/
│   ┌── ideas.md
│   └── todo.md
├── projects/
│   +-- glade.md
└── README.md
```

## Table

```
┌─────────┬────────┐
│ Feature │ Status │
├─────────┼────────┤
│ Lines   │ joined │
│ Blocks  │ ██████ │
└─────────┴────────┘
```

## Plain ASCII, for comparison

This one keeps the normal line spacing.

```
+----------+      +----------+
|  Editor  |----->|  Parser  |
+----------+      +----------+
```



```typescript
import React, { useState } from "react";

const [isOpen, setIsOpen] = useState(false);
```


