# Oryn Full-Stack Product Setup

This project now has the first production foundation for an AI customer support workforce:

- Clerk authentication
- Clerk-to-Supabase user/workspace sync
- Supabase Postgres storage
- OpenAI-powered support chat
- Saved support agents, conversations, messages, and usage events
- Workspace conversation history with case switching
- Workspace file upload and basic text knowledge retrieval

## 1. Create Accounts

Create these accounts before running the live integration:

- Clerk: authentication and users
- Supabase: Postgres database
- OpenAI Platform: AI responses

## 2. Configure Environment Variables

Copy `.env.example` to `.env.local` and fill in:

```bash
NEXT_PUBLIC_CLERK_PUBLISHABLE_KEY=
CLERK_SECRET_KEY=
NEXT_PUBLIC_CLERK_SIGN_IN_URL=/sign-in
NEXT_PUBLIC_CLERK_SIGN_UP_URL=/sign-up
NEXT_PUBLIC_CLERK_SIGN_IN_FORCE_REDIRECT_URL=/dashboard
NEXT_PUBLIC_CLERK_SIGN_UP_FORCE_REDIRECT_URL=/dashboard

NEXT_PUBLIC_SUPABASE_URL=
SUPABASE_SERVICE_ROLE_KEY=

OPENAI_API_KEY=
OPENAI_MODEL=gpt-4.1-mini
```

Use the Supabase service role key only on the server. Do not expose it in client components.

## 3. Create Supabase Tables

Open the Supabase SQL editor and run:

```sql
-- Paste the contents of supabase/schema.sql
```

The app currently writes through trusted Next.js route handlers using the service role key.

The schema creates:

- `user_profiles`: one row per Clerk user, keyed by `clerk_user_id`
- `workspaces`: one default workspace per Clerk user
- Support tables scoped by both `clerk_user_id` and `workspace_id`
- `workspace_files`: uploaded file metadata for each workspace
- `workspace_file_chunks`: searchable text chunks used by agents during chat

When a signed-in user opens `/dashboard`, the app creates or updates their Supabase profile and default workspace automatically. If Supabase env vars are missing, the dashboard stays usable and shows a setup banner instead of crashing.

## 4. Run Locally

```bash
npm run dev
```

Open `/sign-in`, sign in through Clerk, and send a customer support message from `/workspace`.

## 5. What Works Now

- A Supabase user profile is created or updated from the signed-in Clerk account.
- A default workspace is created for each Clerk user.
- Support data is scoped to the current user's default workspace.
- A default support agent is created automatically for each signed-in user.
- A support conversation is created on the first message.
- User and assistant messages are saved in Supabase.
- Previous support cases load in the `/workspace` left panel.
- Clicking a support case reloads the saved message transcript.
- OpenAI usage tokens are recorded in `usage_events`.
- Text-like uploaded files are chunked into `workspace_file_chunks`.
- Workspace chat searches relevant file chunks and passes them to the selected agent.
- Assistant responses show source file chips when workspace knowledge was used.

## 6. Best Next Product Milestones

1. Add an agent editor connected to `support_agents`.
2. Add file upload and knowledge retrieval for support docs.
3. Turn `/analytics` into real usage, cost, latency, and resolution metrics.
4. Add team organizations, billing limits, and human handoff queues.
