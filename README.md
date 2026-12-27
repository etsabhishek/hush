# Hush

Anonymous one-to-one text and video conversations. No sign-up screen, email, or password. The browser silently creates a temporary Supabase anonymous-auth session.

## Stack
- Next.js 15 + TypeScript
- Supabase Anonymous Auth, Postgres RPC matchmaking and private Realtime Broadcast
- WebRTC peer-to-peer media (STUN fallback)
- Vercel hosting

## Free setup

### 1. Create a Supabase project
Create a free project at https://supabase.com. In Authentication settings, enable **Allow anonymous sign-ins**. No email/password or OAuth provider is needed.

### 2. Apply the database schema
Open the Supabase SQL Editor and run the complete file `supabase/schema.sql`. It creates matchmaking queues, matches, participants, blocks, reports, atomic matchmaking functions, and private Realtime room policies.

### 3. Add Vercel environment variables
In the Hush project, add these for Production and Preview:
- `NEXT_PUBLIC_SUPABASE_URL` — Supabase Project URL
- `NEXT_PUBLIC_SUPABASE_ANON_KEY` — Supabase publishable/anon key

Redeploy after saving them. Never use a service-role key in the browser or in a `NEXT_PUBLIC_` variable.

### 4. Local development
Copy `.env.example` to `.env.local`, fill in the two values, then run:

```bash
npm install
npm run dev
```

## Notes
- Supabase anonymous auth is silent: visitors are not asked to register or sign in.
- Matching requires mutual preference compatibility. Interests are optional, not a hard filter.
- No Redis is required for the initial free-tier launch; Postgres RPC handles atomic pairing.
- Text and WebRTC signaling use private Supabase Realtime channels.
- Video is peer-to-peer. The configured public STUN server is not a TURN relay; some restrictive networks will need a TURN server.
- Chat messages are not stored. Reports and blocks are stored for safety enforcement.
- The 18+ checkbox is self-attestation, not age verification. This prototype is not a substitute for staffed moderation.
- Free-tier quotas can pause or throttle projects. Do not claim a guaranteed 1,000-user capacity until load-tested.
