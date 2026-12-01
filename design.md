---
description: "UI design specification for the Desktop application: shell geometry, visual tokens, components, states, copy, responsiveness, platform chrome, and review criteria."
---

# Desktop UI Design Specification

This document is the visual and interaction contract for every Desktop surface: welcome, workbench, conversation, sidebar, right panel, settings, dialogs, updates, recovery, and embedded browser. It follows the current DSH visual language and applies to both light and dark themes.

## Table of Contents

- [Core principles](#core-principles)
- [Product structure](#product-structure)
- [Window and layout](#window-and-layout)
- [Visual foundation](#visual-foundation)
- [Components](#components)
- [Feedback and states](#feedback-and-states)
- [Content design](#content-design)
- [Responsive behavior](#responsive-behavior)
- [Platform adaptation](#platform-adaptation)
- [Accessibility](#accessibility)
- [Implementation contract](#implementation-contract)
- [Review checklist](#review-checklist)
- [Further exploration](#further-exploration)

## Core principles

- **The task is the interface.** Navigation, identity, quota, and controls frame the work; they do not compete with the conversation.
- **One visual language.** Desktop shell, workbench, welcome, settings, and update documents use the same tokens. A page may not inject its own palette or component language.
- **Quiet surfaces, clear hierarchy.** Use neutral surfaces, one accent, hairline separation, and purposeful elevation. Avoid decorative gradients, glow, and stacked cards.
- **State is part of the design.** Loading, empty, disabled, selected, focused, warning, error, and offline states are designed before a surface is considered complete.
- **Native where the OS owns it.** Window controls, menus, file dialogs, fullscreen, and system appearance remain native. The product owns navigation and task surfaces.
- **Short copy beats explanation.** Remove helper text that repeats a label or explains an obvious interaction. Explain only first use, destructive consequences, failures, and policy.

## Product structure

```text
┌───────────────────── window chrome / drag region ─────────────────────┐
│ Sidebar 264–420       │ Main content             │ Right panel 45–70%   │
│ Brand / New Session   │ Header: title + actions  │ Tabs + content       │
│ Projects              │ Conversation or page     │                      │
│ Sessions              │ Sticky composer          │                      │
│ Files / Knowledge /   │                          │                      │
│ Skills                │                          │                      │
│ Quota / Account       │                          │                      │
└────────────────────────────────────────────────────────────────────────┘
```

The sidebar is the navigation owner. The main column is the task owner. The right panel is the contextual tool owner. Settings and global pages replace the main column; they do not create a second application shell.

## Window and layout

| Region | Rule |
|---|---|
| Default window | 1280 × 820 CSS px; minimum 520 × 600. |
| Windows caption | 40 DIP native caption. Product content starts below it. Only the top-left content corner uses a 16px radius; all other content corners remain square. |
| macOS chrome | `hiddenInset` titlebar with traffic lights at the leading edge and a 48px top clearance. Window vibrancy applies to the sidebar only. |
| Drag regions | Blank chrome is draggable; every interactive control is `no-drag`. Do not cover controls with a page-wide drag layer. |
| Sidebar | 264–420px wide, 280px default. Expanded rows use 32px height and 2px vertical gaps. |
| Collapsed sidebar | 56px rail at 768px and above. The rail uses 36px controls and a 24px brand mark. |
| Main center | Protect at least 400px. Chat content uses `clamp(680px, 64% of the column, 920px)`. |
| Right panel | Opens at 45% of the viewport, caps at 70%, never opens below a 300px usable width. It closes rather than crushing the center below 400px. |
| Conversation header | 76px when tabs and actions are present; compact rows may reduce height only when the header has no tab strip. |
| Content inset | Follow the published frame clearance on macOS and Windows. Never add a second global top inset. |

The conversation scroll body reserves its scrollbar gutter. The composer sits in a sticky footer with 16px side clearance and may grow to 336px of text before scrolling.

## Visual foundation

### Theme tokens

The authoritative values live in [`design-platform.css`](packages/client/ui-theme/src/styles/design-platform.css), [`base.css`](packages/client/ui-theme/src/styles/base.css), and [`gradient-shadow-text.css`](packages/client/ui-theme/src/styles/gradient-shadow-text.css). Feature code consumes semantic aliases only.

| Role | Token |
|---|---|
| App canvas | `--dsw-alias-bg-base` |
| Sidebar | `--dsw-specific-sidebar-fill` |
| Raised layers | `--dsw-alias-bg-layer-1`, `-2`, `-3` |
| Primary text | `--dsw-alias-label-primary` |
| Secondary text | `--dsw-alias-label-secondary` |
| Supporting text | `--dsw-alias-label-tertiary` |
| Disabled text | `--dsw-alias-label-dimmed` |
| Borders | `--dsw-alias-border-l1` through `--dsw-alias-border-l4` |
| Primary action | `--dsw-alias-button-primary-fill` |
| Hover / pressed | `--dsw-alias-interactive-bg-hover`, `--dsw-alias-interactive-bg-active` |
| Focus | `--dsw-alias-state-business-primary` |
| Menu surface | `--dsw-menu-surface-fill` plus `--dsw-menu-backdrop-filter` |
| Toast | `--dsw-alias-toast-bg`, `--dsw-alias-toast-label` |
| Success / warning / error | `--dsw-alias-state-success-primary`, `-warn-primary`, `-error-primary` |

### Color

- Use semantic aliases in components. Do not copy static palette values or write literal colors in feature CSS.
- Keep the chrome neutral graphite. Brand color belongs to the brand mark and explicit enterprise surfaces, not to every button or selected row.
- Primary actions use the theme's primary fill; do not introduce a second accent for ordinary navigation.
- Menus are translucent over an isolated surface. Blocking masks dim the page without blur.
- Brand artwork, file-type artwork, status dots, and semantic warning/error colors are the only intentional color exceptions.
- Every surface must be reviewed in light and dark themes, including borders, disabled states, menu fill, and scrollbars.

### Typography

| Role | Default |
|---|---|
| Body | 14 / 22 |
| Strong UI label | 14 / 22, 500 |
| Secondary | 13 / 20 |
| Caption / metadata | 12 / 18 |
| Micro label | 11 / 14 |
| Page title | 20 / 28, 500 |
| Hero title | 24 / 32, 600 |
| Brand wordmark | 18 / 24, 600 |
| Code block | 11 / 19, adjustable 10–16 |
| Terminal | 13, adjustable 10–20 |

Use the theme's `--dsw-font-*` roles and pair every size with its line height. Body text follows the user's 10–22px setting together with headings; controls, navigation, and metadata do not grow with it. Do not scale typography from viewport width.

The interface stack is platform-native with CJK fallbacks. Code uses the configured code stack. English UI copy uses sentence case.

### Spacing

Use a 4px base rhythm with the existing 2/4/6/8/12/16/20/24/28/32 steps. Choose the gap from the relationship, not from the component's box:

- 2–4px: icon and its label, adjacent metadata.
- 6–8px: controls in one row, rows in one group.
- 12–16px: row padding, form fields, content blocks.
- 20–32px: section separation and page insets.

Without a divider, separation between groups must be visibly larger than within a group. Reuse sidebar row padding (`8px` inline, `12px` row padding, `6px` label gap) for every sidebar occupant.

### Radius and elevation

| Radius | Use |
|---|---|
| 4px | Inline tags, tiny controls, code fragments. |
| 8px | Compact buttons, icon buttons, compact rows. |
| 12px | Standard buttons, inputs, navigation rows, menu items. |
| 16px | Menus, popovers, grouped cards, composer surfaces. |
| 20px | Settings cards, preview panels, prominent content cards. |
| 28px | Large panel shells and explicit full-panel surfaces. |

Use `corner-shape: round` with every circular or pill radius. Do not invent intermediate radii; preserve the existing role when nesting surfaces.

- Ordinary cards use the settings-card fill and a 0.5px stroke. They do not add a shadow to look important.
- Menus, popovers, dialogs, floating controls, and the composer use the theme elevation tokens with no separate neutral border.
- Sidebars and content columns are structural surfaces; they do not float.
- Modal masks are dark and translucent without blur.

### Motion and focus

- Fast state change: 100ms. Standard transition: 200ms. Column or panel resize: 300ms.
- Use `cubic-bezier(0.4, 0, 0.2, 1)` for layout transitions.
- Animate only opacity, transform, or width/track changes that explain a state change. Do not animate text, controls, or card contents on every render.
- Keyboard focus uses the shared 2px business-color ring. Pointer modality suppresses only the visible ring; it never removes focus or keyboard behavior.
- Honor `prefers-reduced-motion`: remove slides, spins, fades, and shimmer while preserving the state change.

## Components

### Controls

Reuse the primitives catalog in [`ui-primitives`](packages/client/ui-primitives/README.md); do not restyle a button, input, menu, tooltip, or avatar from scratch.

| Control | Geometry |
|---|---|
| Standard button | 36px high, 14/22, 12px radius, 14px inline padding. |
| Compact button | 28px high, 12/18, 8px radius. |
| Icon button | 28 × 28px; 36 × 36px in the collapsed rail. |
| New Session | 38px high, 14/22, 12px radius, elevated fill. |
| Navigation row | 32px high, 2px gap, 16px leading icon, 14px label. |
| Account row | 44px high, 24px circular avatar, 14px name. |
| Input | 32px default; 44px in welcome and authentication forms. Coarse-pointer text fields use 16px text. |
| Menu row | Standard menu item 12px radius, 4px group padding; compact menu uses 8px items. |

Primary, ghost, outline, and toolbar variants share size, radius, and state geometry. Hover only applies under `@media (hover: hover)`. Disabled controls keep their size, show 0.4 opacity, and use a non-pointer cursor. Icon-only controls require an accessible label and a tooltip when the meaning is not obvious.

### Navigation and resources

- The brand row is the only persistent brand lockup. It contains the configured mark plus the `织流` wordmark at 18/600. Do not show build versions, commit hashes, or “本地构建” metadata in the normal brand row.
- New Session is the single primary navigation action. Its shortcut hint yields to the label on narrow widths.
- Use product terms consistently: `项目` for the internal Workspace, `会话`, `文件`, `知识库`, `技能`, `插件`, `额度与套餐`, `管理后台`.
- Files, Knowledge, and Skills share one resource-row pattern: same height, icon slot, text inset, hover, and selected state. Do not duplicate their names in a panel title or breadcrumb when the sidebar row already names them.
- Resource groups do not use explanatory paragraphs. A group heading, row label, and icon are sufficient.
- Settings stays bottom-pinned. Quota and account information also belong to this bottom region, not to the conversation header.

### Brand, avatar, and account

- Use the configured brand mark; the fish fallback is only for an unbranded build.
- The brand mark may repeat in an empty hero, but the full wordmark must not be duplicated in the header and sidebar.
- Account identity uses a 24px circular avatar with a user-glyph fallback, the display name, and secondary team or plan context. Do not synthesize initials unless the avatar service provides them.
- The account menu owns profile, quota or plan, `管理后台` for authorized roles, settings, and sign out. Do not add a floating admin pill, banner, or duplicate account control elsewhere.
- `管理后台` opens the enterprise console in the system browser. The product window does not embed the administration console.
- Quota shown in the account or sidebar area is the only persistent balance display. Do not repeat it in the header or hero.

### Conversation and composer

- The main column opens with a calm empty state: product mark, one short greeting, and the composer. Do not stack feature cards above the input.
- The conversation header uses the content edge for the title and the trailing edge for actions. Breadcrumb separators are caption-colored and only appear when hierarchy requires them.
- Assistant replies use readable body width, not full-window width. Tool output and code preserve columns and scroll horizontally rather than wrapping source.
- The composer uses the elevated soft surface, 16px side clearance, and a sticky footer. The primary action and attachment action share one baseline and equal circular geometry.
- Draft, attachments, selected mode, model, and permission controls remain visible at the composer, not hidden in settings.

### Settings and forms

- Settings uses the main column with a card stack; it does not open a second navigation shell.
- A settings card uses the 20px radius, 0.5px settings-card stroke, and the layer-2 fill. Fields inside it use the shared input control and 12px radius.
- Label first, control second. A description is optional and limited to one short line that adds information not present in the label.
- Destructive actions use the danger state and a confirmation dialog. They do not rely on color alone.
- Form errors appear beside the field and keep the entered value. Page-level load failures keep existing content when possible and offer Retry.

### Menus, dialogs, and overlays

- Menus use the shared `Menu` or `MenuSurface`, portal outside clipped ancestors, close on outside click, and return focus to the anchor.
- Menu items expose shortcuts at the trailing edge. Destructive items keep the error color and require confirmation when irreversible.
- Dialogs use a 24px viewport margin, a focus trap, Escape handling, and focus restoration. The initial control is marked by the modal owner, not by React `autoFocus`.
- Tooltips are for names, shortcuts, and concise explanations. Informational content that needs selection uses a hover card or an in-page disclosure.
- Toasts never receive focus and never carry a blocking choice.

### Entry and system surfaces

- The welcome window is a fixed 600 × 700px surface with a single centered form column of at most 420px. Show the brand lockup, one short heading, the fields, and the primary action. Do not add feature lists or long onboarding copy.
- Enterprise sign-in uses the same typography, 12px control radius, 44px fields, and primary button as the product. Credentials stay in native main-process ownership; the page never renders token or server diagnostics.
- Entering the workbench shows the brand mark and one localized status such as `正在进入工作台`. Use a bare spinner or state dot; do not use a Toast for startup.
- Update, mandatory-update, recovery, and sign-out dialogs use the product tokens and a card width near 380px. They keep technical details collapsed, use a dark translucent mask without blur, and preserve the same light/dark initialization as the product.
- A startup failure replaces the status with an actionable recovery card. Never leave a blank window, an endless spinner, or a raw Electron/Node error.

## Feedback and states

| Situation | Surface |
|---|---|
| List or page load | Skeleton for lists; one centered spinner for other page loads. One loading treatment per page. |
| Button submission | Inline progress in the button; preserve its width and prevent duplicate submission. |
| Field validation | Inline error under the field; keep the draft and focus the field. |
| Copy or reversible save success | Top-center Toast. |
| Failed request with a retry path | In-place notice beside the affected content, with Retry. Do not use a Toast. |
| Quota exhausted or account blocked | Persistent in-place notice with the quota/plan action. Do not use a Toast. |
| Destructive or irreversible action | Confirmation dialog with explicit consequence and a safe default focus. |
| Authentication, Host boot, or update preparation | Dedicated surface status. Do not use a Toast for a blocking startup state. |
| Background work | Quiet inline status with a spinner or state dot; reveal details on demand. |

Every asynchronous region needs a visible busy state, a success state, an empty state, and a retryable failure state. Failed operations retain the previous data; do not replace a populated page with an error card.

## Content design

- Write one idea per line. Prefer a label over a label plus a sentence that repeats it.
- Do not expose implementation terms such as Host, bootstrap, plugin activation, profile, or session projection in ordinary UI copy.
- Errors say what happened and what the user can do next. Omit raw diagnostics from the primary message; keep them behind a technical-details disclosure.
- Chinese notices use at most two sentences and omit the trailing `。` in short notices. English copy uses sentence case.
- Marketing copy belongs to welcome or empty states only. Do not place explanatory paragraphs in resource lists, settings cards, or navigation panels.
- Avoid “预览版”, build labels, and internal codenames beside the product name. Version information belongs to About, Updates, and diagnostics.
- Never use color alone to communicate status; pair it with text, an icon, or a state dot.

## Responsive behavior

- Desktop windows remain usable at 520 × 600. Shared Web surfaces use 390 CSS px as the minimum acceptance width.
- Below 1024px, collapse the sidebar automatically. Below 768px, use the sidebar drawer without reserving a column; trap focus, close on Escape or mask press, and restore focus.
- When the right panel opens at narrow width, first reduce it to 300px, then close it if the center would fall below 400px.
- Prefer wrapping or space reallocation before truncation. Truncated text must remain accessible in a menu or detail view.
- Do not hide primary actions behind hover. On touch, actions remain visible or are reachable through an explicit control.
- Keep the focused control mounted across width changes when it remains visible.

## Platform adaptation

- Windows: native caption and window controls, 40 DIP height, synchronized caption colors, and the top-left content radius. Native caption menus remain above product content.
- macOS: traffic-light clearance, `hiddenInset` behavior, sidebar vibrancy, and fullscreen transitions. Content that reaches the top-left must consume the published leading clearance.
- Fullscreen: remove synthetic chrome clearance, keep overlays clear of system controls, and preserve Escape/focus behavior.
- File pickers, system menus, native notifications, and external admin links use platform affordances. Do not redraw them as product controls.

## Accessibility

- Every interactive control is keyboard reachable and has a visible focus state in keyboard modality.
- Icon-only controls have an accessible name and a tooltip when the action is not universally understood.
- Menus, dialogs, drawers, and command palettes trap focus only while open and restore it on close.
- Use semantic landmarks, headings, labels, and `aria-live` for asynchronous status. Do not use placeholder text as the only label.
- Hit targets remain at least 28px for pointer controls and 44px for coarse-pointer primary actions.
- Text and state colors meet contrast requirements in both themes. Do not lower opacity to create hierarchy when a semantic text token exists.
- Respect reduced motion and never require animation to understand state.

## Implementation contract

- Consume `--dsw-*` tokens through CSS Modules. Do not add Tailwind, another component library, or page-specific global stylesheets.
- Global tokens and shared surfaces belong to [`ui-theme`](packages/client/ui-theme/src/styles/design-platform.css). Component presentation stays beside the component. Desktop owns native shell chrome and the welcome/update documents; client packages own the workbench UI.
- Reuse primitives from [`ui-primitives`](packages/client/ui-primitives/README.md). A visual difference belongs in a primitive variant, not a copied component.
- All user-visible copy goes through the locale dictionaries. Do not hardcode product text in feature components.
- New colors, radii, elevations, and motion values require a token-owner change and light/dark verification together with the consumer change.
- Do not use platform-specific overrides to compensate for a shared-layout defect. Fix the shared owner first; scope a platform override only to genuinely native geometry.

## Review checklist

- Inspect the complete shell at 1280 × 820, 1024px, 768px, and 520px in both themes.
- Check the expanded sidebar, 56px rail, and narrow drawer; verify focus restoration and Escape.
- Check long conversation titles, long Chinese labels, empty resources, and a full session list.
- Check the composer empty, focused, busy, stopped, error, and narrow states.
- Check menu, dialog, tooltip, toast, inline notice, skeleton, and offline states.
- Verify that no page defines a second palette, duplicate account block, duplicate quota, or duplicate resource title.
- Verify that brand version metadata is absent from the normal brand row.
- Verify admin access is in the account menu and opens externally.
- Verify keyboard focus, reduced motion, touch actions, and scrollbar behavior.
- Verify no text is added solely to explain an obvious label or layout.

## Further exploration

- [Web styling rules](docs/web-styling.md): token ownership, component rules, elevation, menus, and scrollbars.
- [Radius standards](docs/ui-radius.md): radius roles, nested surfaces, and geometry review.
- [UI layout](packages/client/ui-layout/README.md): three-column frame, panel widths, drawers, and window chrome.
- [Sidebar](packages/client/ui-sidebar/README.md): brand, navigation, rail, drawer, and scroll behavior.
- [UI primitives](packages/client/ui-primitives/README.md): component catalog, menus, icons, tooltips, and focus behavior.
- [Desktop application](apps/desktop/README.md): native shell, welcome, updates, and recovery.
- [Desktop implementation design](apps/desktop/design.md): process boundaries, identity, credentials, and enterprise integration.

## Dev Note

None.
