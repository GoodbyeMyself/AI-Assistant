# Official registry components

Installed by the user with `shadcn add trace @assistant-ui/elements-reasoning @assistant-ui/elements-thinking-indicator` (2026-10-29).

- `ui/code-block.tsx`, `ui/button.tsx`: installed through the official shadcn CLI for the Tool composition (https://ui.shadcn.com/docs/ai-elements/base/tool). Local adaptation: relative `.js` Button import and string className typing for Base UI.
- `ui/trace.tsx`, `ui/collapsible.tsx`: shadcn Base UI / base-nova Trace, used by the Chain of Thought pattern. Source: https://ui.shadcn.com/docs/ai-elements/base/chain-of-thought
- `reasoning.tsx`, `thinking-indicator.tsx`, `surfaces.tsx`, `collapsible-root.tsx`, `useIsomorphicLayoutEffect.ts`: assistant-ui standalone Elements. Source: https://www.assistant-ui.com/elements/reasoning

Local adaptations: relative `.js` imports for NodeNext; reuse the installed `cn` package; correct the generated layout-effect path; type-only React import; string className props for Trace's class-merging API; optional Reasoning trigger label for localization; optional fades (disabled around discrete tool rows so text is not obscured).

Keep the registry's shimmer, disclosure transitions, icons and layout. These are source components; no assistant-ui runtime or cloud service is configured. Content comes exclusively from the existing public execution events, never private model reasoning. Tailwind compiles in the UI package build into `dist/ai-elements.css`; the shared stylesheet imports this artifact, including for SDK consumers. Run the UI build once before starting Web/Embed development. For component class changes during development, run `pnpm --filter @assistant/assistant-ui dev:styles` in another terminal.

When updating, review CLI diffs and retain these adaptations. Do not overwrite all generated files without review.

Tool rows follow the official Trace + CodeBlock composition. The current public execution events expose status and tool/task identifiers, not raw tool output. Code blocks explicitly label these as metadata; do not render arbitrary ToolResult payloads or imply metadata is execution output.

Model selection follows the official Base UI Model Selector pattern: Dropdown Menu radio groups + InputGroupButton (https://ui.shadcn.com/docs/ai-elements/base/model-selector). Installed dropdown-menu/input-group/input/textarea through the official CLI. Local adaptations retain NodeNext relative imports, type-only React imports, string className props, and the platform overlay layer for popup positioners. The existing Sender and server-side session model update remain unchanged; no unsupported effort setting is added.

Message actions use official @assistant-ui/elements-message-actions and @assistant-ui/use-copy-to-clipboard (https://www.assistant-ui.com/elements/message-actions). Local adaptations: relative .js imports, reuse cn, Chinese accessible labels, optional callbacks so unavailable regenerate/more buttons are not rendered, and copied-state data attribute to preserve the official success color alongside Ant Design reset styles. The existing citation-to-number transformation and local-only reaction state are retained. No assistant-ui runtime is required by this standalone element.

Model selection now uses assistant-ui Standalone Model Selector (https://www.assistant-ui.com/elements/model-selector), installed by the user from `@assistant-ui/elements-model-selector`. `model-selector.tsx` and `model-selection.ts` compose the local Base UI Popover and cmdk Command. Adaptations: NodeNext paths, local cn, Base UI string className types / anchor-width variable, shared overlay layer, and explicit cmdk data-selected=true matching. ChatModelSelect supplies real models, Chinese search/empty labels and provider groups; selection remains controlled by the existing session update. No reasoning-effort UI or second chat runtime is introduced.

The current ChatModelSelect composition follows the official Outline example: no visible search or provider headings, with brand icon / name / real model identifier / selected check. Brand SVGs in chat/model-brand-icons.tsx come from Lobe Icons; see model-brand-icons.LICENSE. No remote icon requests are made at runtime.
