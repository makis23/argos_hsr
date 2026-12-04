# Argos v2

## Tech Stack

- **Frontend:** React, TypeScript, Tailwind CSS, Vite
- **Backend:** Node.js, Express, TypeScript
- **Database:** Google Cloud SQL (MySQL)
- **Auth:** Google OAuth2.0
- **Build:** Turborepo, pnpm

## Getting Started

### Prerequisites

#### Node.js (via nvm)

We use [nvm](https://github.com/nvm-sh/nvm) to manage Node.js versions. Install nvm first:

```sh
curl -o- https://raw.githubusercontent.com/nvm-sh/nvm/v0.40.1/install.sh | bash
```

Close and reopen your terminal, then install the latest LTS version of Node:

```sh
nvm install --lts
nvm use --lts
```

Verify the installation:

```sh
node -v
npm -v
```

#### Other Requirements

- **Google Cloud SDK:** Installed and authenticated
- **Cloud SQL Auth Proxy:** Downloaded and executable

### Installation

1. **Install pnpm globally**

   ```sh
   npm install -g pnpm
   ```

2. **Clone & Setup**

   ```sh
   git clone https://github.com/statbid/argos_v2
   cd argos_v2
   pnpm install
   ```

3. **Create .env files**

   Create `.env` files in the `apps/server` and `apps/client` directories using the `.env.example` files as references for the required values.

   **Critical Note for Local DB:** Ensure your `apps/server/.env` uses port 3307 to route through the Cloud SQL Proxy and avoid local MySQL conflicts:

   ```sh
   ARGOS_DB_PORT=3307
   ```

### Setting Up the Database (Secure Tunnel)

Instead of importing a local SQL dump, we connect directly to the Cloud SQL production database using the Auth Proxy.

1. **Authenticate Google Cloud**

   ```sh
   gcloud auth application-default login
   ```

   Log in with your @statbid.com account and grant permissions.

2. **Start the Proxy Tunnel**

   Run this command in a dedicated terminal tab. Rub this in the path to your `cloud-sql-proxy` binary:

   ```sh
  .\cloud-sql-proxy.exe --port 3307 argos-31415:us-west2:argos-db
   ```

   Wait until it says "Ready for new connections" and leave this tab open.

### Start Development

Once the database tunnel is running, you need two more active terminal tabs to run the full stack:

1. **Start the Server (Tab 2)**

   ```sh
   pnpm dev
   ```

### Access Points

- **Frontend:** [http://localhost:3000](http://localhost:3000)
- **Backend API:** [http://localhost:5000](http://localhost:5000)

## Local Development Troubleshooting

If the server crashes or hangs, check these common local environment issues:

### 1. Port 5000 Conflict (macOS AirPlay)

If the server fails with `Error: listen EADDRINUSE :::5000`, macOS "AirPlay Receiver" is likely using the port.

**Fix:** Go to **System Settings > General > AirDrop & Handoff** and toggle **AirPlay Receiver** to OFF.

### 2. Session Store Connection Refused (3306)

The server connects but throws `ECONNREFUSED 127.0.0.1:3306`. The `express-mysql-session` library natively ignores promise-based pools and defaults to port 3306.

**Fix:** Ensure `apps/server/src/config/env.ts` has the default port set to `3307`, and the session store is initialized with an explicit `mysql.createPool` (patched via AI).

### 3. Protocol Connection Lost

If the database throws `PROTOCOL_CONNECTION_LOST` immediately upon connection:

- **Check Proxy String:** Ensure the proxy is pointing to `us-west1:thedatabase` and not the legacy `us-central1` instance.
- **Refresh Auth:** Your OAuth token likely expired. Re-run `gcloud auth application-default login` and restart the proxy.

### 4. Zombie Node Processes

If ports 3000 or 5000 stay blocked after an improper shutdown, force-kill the hanging processes:

```sh
killall -9 node
```

## AI Collaboration

This project supports local development with [Claude Code](https://docs.anthropic.com/en/docs/claude-code). We are actively developing custom skills to improve token efficiency and streamline local vibe coding workflows. More documentation to come as those skills are built out.

## License
