# MINEAI — Setup, Architecture & Operations Guide

## Architecture Overview

MINEAI uses a modular client-server architecture:

- **Backend (`/backend/src/`)**: Independent Node.js + TypeScript Minecraft Java bot runtime powered by `mineflayer`, `mineflayer-pathfinder`, `minecraft-data`, `minecraft-protocol`, `prismarine-world`, `prismarine-chunk`, `prismarine-block`, `prismarine-entity`, `prismarine-item`, and `prismarine-physics`.
- **Bi-directional API Bridge**: Authenticated REST endpoints (`/api/*`) and real-time WebSocket delta streaming (`/ws?token=...`) running on Port 3000.
- **Frontend (`/src/`)**: React 19 + TypeScript + Three.js + Zustand + Tailwind CSS tactical desktop dashboard featuring a real-time InstancedMesh 3D World Viewer, 2D Entity Radar, Pathfinding Console, Inventory Manager, Mining/Building/Combat Automation, Natural-Language AI Planner, and Developer Console.

## Environment Variables

Configure secrets in `.env` (or AI Studio Settings > Secrets):

- `GEMINI_API_KEY`: Required on the server for the Natural-Language AI Command Planner (`/api/ai/command`). Never exposed to the browser.

## Commands

- `npm install`: Install all dependencies.
- `npm run dev`: Start the full-stack Express + WebSocket + Vite development server on port 3000.
- `npm run build`: Compile the production frontend bundle (`dist/`).
- `npm start`: Start the production Node.js server (`node server.ts`).
- `npm test`: Execute the automated Vitest integration test suite against real local Minecraft Java protocol servers (`1.20.1` and `1.12.2`).

## Connecting to Minecraft Java Servers

1. Open **Settings** in the left sidebar.
2. Enter your Minecraft Java server IP, port (default `25565`), bot username, authentication mode (`Offline` or `Microsoft OAuth` device-code flow), and version (`Auto-Detect` or explicit version from `1.8.8` through `1.21.x`).
3. Click **Probe Server** to detect the server version & compatibility report, then **Connect**.
4. To test immediately without an external server, click **Start & Connect Local Server** in Settings to launch the built-in `minecraft-protocol` TCP server (`1.20.1`, `1.16.5`, or `1.12.2`) on `127.0.0.1:25565`.
