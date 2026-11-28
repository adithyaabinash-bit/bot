# MINEAI Reliability, Smart Pathfinding & In-Game Chat Tasks

Fixes the post-spawn timeout disconnect bug, upgrades the navigation engine with automatic stuck detection and tiered recovery rerouting, adds a hybrid in-game Minecraft chat task listener, and saves your test server addresses for live verification (Java Edition only).

## User Review & Critical Decisions

> [!IMPORTANT]
> All four Phase 1 product preferences are locked into this plan, along with two live findings from probing `sharp-rod-147.anvil-mc.app`:
> 1. **Live Server Probe Finding**: `sharp-rod-147.anvil-mc.app` resolves via Minecraft SRV DNS to `sg-2.anvil-mc.com:7878` and currently advertises version `26.3` (protocol `777`, latency ~131ms). Because Mineflayer supports Java protocols up to `1.21.x`, the connection manager will add graceful protocol fallback selection when a server reports an unrecognized/proxy version string rather than blocking login outright.
> 2. **No Bedrock Support Yet**: Both `sharp-rod-147.anvil-mc.app` (Java) and `sg-2.anvil-mc.com:7878` (saved as a labeled Bedrock reference entry) will be stored in a Saved Test Servers list, while keeping protocol support strictly Java Edition until you ask for Bedrock.

- **Confirmed — Chat Trigger**: Prefix (`!bot`, editable) or direct bot username mention (`BotName ...` / `@BotName ...`).
- **Confirmed — Task Interpretation**: Hybrid mode — instant local parsing for common commands (`goto`, `come`, `follow`, `mine`, `chop`, `build`, `stop`, `status`, `eat`, `defend`, `help`) plus Gemini AI natural-language planning for open-ended requests.
- **Confirmed — Access & Replies**: Anyone on the server can issue tasks by default, with brief, anti-spam rate-limited in-game chat replies (plus an optional allowlist toggle in Settings if you ever want to restrict it).
- **Confirmed — Pathfinder Priority**: Automatic stuck detection and multi-tier recovery rerouting, backed by event-loop-safe A* budgets so pathfinding never causes server timeouts.

---

## 1. Overview & Core Concept

- **What It Does**:
  1. **Stable Long-Running Sessions**: Eliminates the ~15-second post-spawn timeout disconnect by separating initial login timeouts from keep-alive timeouts, preventing synchronous chunk/pathfinding CPU stalls that delay `keep_alive` replies, and supporting SRV-backed / multi-version Java servers.
  2. **Self-Healing Pathfinding**: Continuously monitors real bot displacement during navigation. When the bot gets snagged on corners, fences, water currents, or shifting terrain, it automatically executes escalating recovery maneuvers (unstick jump/strafe, node avoidance rerouting, and fallback reporting) without freezing the connection.
  3. **In-Game Chat Task Execution**: Lets players in Minecraft chat command the bot directly using `!bot <task>` or `<BotName> <task>`, resolving speaker-relative phrases like `"come to me"` or `"follow me"` automatically and replying concisely in game chat.
  4. **Saved Test Server Profiles**: Stores `sharp-rod-147.anvil-mc.app` (one-click Java connect) alongside `sg-2.anvil-mc.com:7878` (reference record only, Bedrock disabled) for rapid testing.
- **Target Audience / Persona**: Minecraft Java players and server operators running MINEAI on public, SMP, or proxy-hosted Java servers who want hands-free in-game task delegation and reliable uninterrupted play.
- **Key Value**: The bot stays online without dropping from keep-alive timeouts, recovers autonomously from tricky Minecraft terrain, and responds directly to teammates in game chat.

---

## 2. User Experience & Visual Design

### Key User Flows

1. **Saved Server Selection & Resilient Connection**:
   - Operator opens **Settings** → clicks the saved `sharp-rod-147.anvil-mc.app` Java preset (or edits host/port/version).
   - Sees separate **Connect Timeout** (initial handshake) and **Keep-Alive Timeout** (in-game heartbeat tolerance, default `60,000ms`), plus a clear protocol compatibility note if a server advertises an unrecognized/ViaVersion protocol.
   - Clicks **Connect**; live connection health stays steady without mid-game timeout drops, and disconnect reasons clearly distinguish keep-alive timeouts from server kicks.
2. **Self-Healing Pathfinding & Live Recovery Diagnostics**:
   - Operator or in-game player sends the bot to coordinates, a player, or a resource.
   - In the **Pathfinding** view and **3D World Viewer** HUD, the operator sees real-time navigation status (`MOVING`, `RECOVERING`, `RECALCULATING`, `REACHED`, `BLOCKED`), stuck-recovery attempt count, and active obstacle-avoidance policy toggles (including automatic stuck recovery and bounded search time).
   - If the bot gets stuck for >2.5 seconds, recovery triggers automatically and logs the maneuver cleanly without stalling the 3D viewport or server heartbeat.
3. **In-Game Chat Task Control & Monitoring**:
   - A player in Minecraft types `!bot come`, `!bot mine iron 4`, or `MineAI_Unit01 equip your best armor and follow me`.
   - The bot ignores its own messages, parses instant commands immediately (or delegates natural-language instructions to the Gemini AI planner with the speaker's username and live coordinates), executes the task, and sends a brief rate-limited confirmation + completion/error reply in game chat.
   - In the **Settings / Chat Tasks** card (and the Console/Tasks sidebar), the operator can toggle the in-game listener on/off, change the prefix, switch between **Anyone** and **Allowlist**, toggle in-game replies, and inspect recent chat-triggered tasks.

### Visual Identity & Theme

- **Aesthetic Direction**: Continues MINEAI's existing high-density, utilitarian dark operations console — flat single-elevation panels with crisp `1px` borders, zero decorative clutter, and instant scannability.
- **Color Palette & Mood**: Preserves the established dark palette (`#111315` canvas background, `#15181C` surface panels, `#252B33` hairline borders, `#E6E8EB` primary ink, `#9CA3AF` secondary ink) with strict semantic accents: Emerald (`#22C55E`) for connected/active/recovered states, Amber (`#F97316`) for rerouting/recovering/warnings, and Crimson (`#EF4444`) for errors/kicks.
- **Typography & Hierarchy**: Keeps the configured display/body sans pairing with strict `font-mono tabular-nums` for coordinates, latency, timeouts, recovery counters, and timestamps. Zero static pill badges — metadata uses clean inline text with `·` separators.
- **Component Styling & Layout**: New controls integrate directly into the existing **Settings** (Saved Servers + Keep-Alive settings + In-Game Chat Listener controls) and **Pathfinding** (Stuck Recovery status & tuning) panels using single-line `whitespace-nowrap shrink-0` buttons and flat `1px` containers with generous padding.

---

## 3. Key Product Decisions & Trade-Offs

- **Decision 1 — Root-Cause Timeout Fix (Keep-Alive vs. Connect Timeout + Event-Loop Slicing)**
  - *Chosen Approach*: Decouple initial handshake timeout (`timeoutMs`, default `20s`) from Mineflayer's `checkTimeoutInterval` (raised to `60s`, configurable) with `keepAlive: true`; time-slice chunk block extraction to <=12ms per tick and cap pathfinder `tickTimeout` (`35ms`) / `thinkTimeout` (`4000ms`).
  - *Why*: Previously, passing `checkTimeoutInterval: 15000` caused Mineflayer to self-disconnect after 15 seconds on any server whose keep-alive cadence or network jitter exceeded 15s. Simultaneously, synchronous chunk scanning and heavy A* searches could stall the Node.js event loop and delay `keep_alive` responses. Fixing both eliminates client-side and server-side timeout kicks.
  - *Alternatives Considered*: Simply enabling auto-reconnect would mask drops without fixing the underlying disconnect loop.

- **Decision 2 — Tiered Stuck Detection & Recovery Rerouting**
  - *Chosen Approach*: Track bot position at 500ms intervals during active travel (pausing the timer while actively digging a block). When net displacement stays under `0.35` blocks for `2.5s`, run 3 escalating recovery tiers: (1) reset controls + jump/strafe nudge + force path recalculation, (2) temporarily mark the blocked position/approach as avoided and compute an alternate route, (3) stop cleanly after max retries and report the exact obstacle reason.
  - *Why*: `mineflayer-pathfinder` alone frequently gets trapped on fence corners, slab edges, water currents, or moving-entity collisions. Escalating tiers recover cleanly without infinite spinning or packet spam.
  - *Alternatives Considered*: Blindly enabling aggressive block-breaking would grief player builds and trigger server anti-cheat kicks.

- **Decision 3 — Hybrid In-Game Chat Task Router with Anti-Spam Guard**
  - *Chosen Approach*: Match incoming player chat (ignoring self and system noise) against prefix (`!bot`) or bot username mention. Route structured verbs (`goto`, `come`, `follow`, `mine`, `chop`, `build`, `stop`, `status`, `eat`, `defend`, `help`) through instant deterministic handlers; route freeform natural language through the server-side `gemini-4-hydrogen` tool planner with speaker context (`username` + position). Enforce a per-player cooldown (`2.5s`), queue/cancel conflict handling (`stop` interrupts immediately), and concise single-line chat replies (`<=140` chars).
  - *Why*: Instant commands feel immediate and consume zero API calls, while natural language unlocks complex multi-step requests (`"bring me wood and defend me"`). Cooldowns and short replies prevent servers from muting or kicking the bot for chat spam.
  - *Alternatives Considered*: Routing every message through the LLM adds 1–2s latency to simple commands like `!bot stop` or `!bot come`.

- **Decision 4 — Multi-Version / SRV Server Handling & Saved Presets**
  - *Chosen Approach*: Store `sharp-rod-147.anvil-mc.app` (Java) and `sg-2.anvil-mc.com:7878` (reference-only Bedrock note, non-connectable) as saved server profiles. When a Java server advertises an unrecognized/proxy protocol (like `26.3` / protocol `777`), allow automatic fallback negotiation (`1.21.4` → `1.21.1` → `1.20.4`) or manual override instead of hard-failing pre-connect.
  - *Why*: Many hosted Java servers (including Anvil-MC / ViaVersion networks) advertise custom or latest snapshot version strings while accepting standard Mineflayer Java protocols.

---

## 4. Technical Architecture & Data Strategy *(Technical Reference)*

### System Architecture & Data Flow

```
┌──────────────────────────────────────────────────────────────────────────┐
│                     Minecraft Java Server (TCP / SRV)                    │
│     e.g. sharp-rod-147.anvil-mc.app  |  Local Java Protocol Sandbox      │
└───────────────────────────────┬──────────────────────────────────────────┘
                                │ keep_alive (60s tol.) · chunks · chat
                                ▼
┌──────────────────────────────────────────────────────────────────────────┐
│                     MINEAI Backend (Node.js / Express)                   │
│                                                                          │
│  ┌──────────────────────┐     ┌───────────────────────────────────────┐  │
│  │ Connection Manager   │────▶│ Time-Sliced World Chunk Streamer      │  │
│  │ · 60s KeepAlive Guard│     │ · <=12ms/tick CPU budget              │  │
│  │ · SRV & Proto Fallback     │ · Batched block_updates_batch         │  │
│  └──────────┬───────────┘     └───────────────────────────────────────┘  │
│             │                                                            │
│             ├────────────────▶┌───────────────────────────────────────┐  │
│             │                 │ Enhanced Pathfinding Engine           │  │
│             │                 │ · Bounded tickTimeout / thinkTimeout  │  │
│             │                 │ · 500ms Stuck Monitor + 3-Tier Recov. │  │
│             │                 └───────────────────────────────────────┘  │
│             │                                                            │
│             └─ chat events ──▶┌───────────────────────────────────────┐  │
│                               │ In-Game Chat Task Listener            │  │
│                               │ · Prefix (!bot) / Mention (@BotName)  │  │
│                               │ · Cooldown + Self-Loop Guard          │  │
│                               │   ├─ Instant Command Router           │  │
│                               │   └─ Gemini AI Planner (Server-Side)  │  │
│                               │ · Brief Rate-Limited In-Game Replies  │  │
│                               └───────────────────────────────────────┘  │
└───────────────────────────────┬──────────────────────────────────────────┘
                                │ Authenticated WebSocket + REST API
                                ▼
┌──────────────────────────────────────────────────────────────────────────┐
│                     MINEAI Web Dashboard (React / Zustand)               │
│  ┌─────────────────────┐  ┌──────────────────────┐  ┌─────────────────┐  │
│  │ Settings Panel      │  │ Pathfinding Panel    │  │ 3D Viewer &     │  │
│  │ · Saved Test Servers│  │ · Recovery Status &  │  │ Console / Tasks │  │
│  │ · Keep-Alive Config │  │   Stuck Diagnostics  │  │ · Live Route &  │  │
│  │ · Chat Task Config  │  │ · Movement Policies  │  │   Chat Tasks    │  │
│  └─────────────────────┘  └──────────────────────┘  └─────────────────┘  │
└──────────────────────────────────────────────────────────────────────────┘
```

### Data Model & State

- **Connection Configuration**: Adds `keepAliveTimeoutMs` (default `60000`) alongside `timeoutMs` (handshake timeout, default `20000`) and a saved server profiles array (`id`, `label`, `edition: 'java' | 'bedrock_ref'`, `host`, `port`, `version`, `notes`).
- **Pathfinding State & Policy**: Extends policy with `autoRecoverStuck` (default `true`), `stuckTimeoutMs` (`2500`), `maxRecoveryAttempts` (`3`), `thinkTimeoutMs` (`4000`), and `tickTimeoutMs` (`35`). Extends live state with `status: ... | 'recovering'`, `recoveryAttempts`, and `lastRecoveryAction`.
- **In-Game Chat Task Config & History**: Server-authoritative state containing `enabled` (`true`), `prefix` (`'!bot'`), `allowBotNameMention` (`true`), `accessMode` (`'anyone' | 'allowlist'`), `allowlist: string[]`, `replyInChat` (`true`), `cooldownMs` (`2500`), `useAiFallback` (`true`), plus a bounded ring buffer of recent chat-triggered tasks (`id`, `sender`, `rawMessage`, `mode: 'instant' | 'ai'`, `status`, `reply`, `timestamp`).

### Interactive Component & State Mapping

- **Saved Servers Strip (Settings)**: Clicking **Load & Connect** on the saved Java server populates host/port/version and triggers the connect endpoint; clicking **Load** fills the form fields; the Bedrock entry displays its stored IP/port as a read-only reference card with a clear note that Bedrock protocol support is disabled.
- **Keep-Alive & Handshake Controls (Settings)**: Updating connect timeout or keep-alive timeout syncs via REST config update and persists across reconnects.
- **In-Game Chat Listener Card (Settings)**: Toggling enabled, editing trigger prefix, switching Anyone/Allowlist, managing allowlisted usernames, toggling in-game replies, and viewing live chat-triggered task history all sync bi-directionally through dedicated REST + WebSocket events (`chat_task_config`, `chat_task_event`).
- **Stuck Recovery & Diagnostics (Pathfinding)**: Displays live recovery status badge, recovery attempt counter, last recovery maneuver, and toggles for automatic stuck recovery and search timeout tuning, wired directly to the pathfinding policy endpoint.

### Verification Plan (Post-Approval)

1. **Automated Tests**: Unit + integration tests covering keep-alive timeout configuration, time-sliced chunk streaming, stuck detection + recovery rerouting, and hybrid in-game chat task parsing (prefix, mention, self-ignore, instant commands, cooldowns).
2. **Live Server Verification**: Connect MINEAI to `sharp-rod-147.anvil-mc.app` (using compatible Java protocol negotiation), verify the bot stays connected past the previous 15-second timeout window (60s+ stability check), test pathfinding movement & stuck recovery, and verify in-game chat task triggering and reply formatting until everything passes cleanly.
