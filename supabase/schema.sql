create extension if not exists "pgcrypto";

create table if not exists public.user_profiles (
  id uuid primary key default gen_random_uuid(),
  clerk_user_id text not null unique,
  email text,
  full_name text,
  image_url text,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  last_seen_at timestamptz not null default now()
);

create table if not exists public.workspaces (
  id uuid primary key default gen_random_uuid(),
  clerk_user_id text not null references public.user_profiles(clerk_user_id) on delete cascade,
  name text not null,
  slug text not null unique,
  is_default boolean not null default false,
  plan text not null default 'free',
  default_model text not null default 'gemini-2.5-flash',
  workflow_execution_mode text not null default 'auto',
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create table if not exists public.support_agents (
  id uuid primary key default gen_random_uuid(),
  clerk_user_id text not null,
  workspace_id uuid references public.workspaces(id) on delete set null,
  name text not null,
  role text not null default 'Customer Support Agent',
  instructions text not null,
  model text not null default 'gpt-4.1-mini',
  status text not null default 'active',
  tool_permissions jsonb not null default '["classify_request","search_workspace_files","draft_support_response","create_action_plan","generate_workflow_blueprint","create_workflow_from_blueprint","generate_image_prompt"]'::jsonb,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create table if not exists public.support_conversations (
  id uuid primary key default gen_random_uuid(),
  clerk_user_id text not null,
  workspace_id uuid references public.workspaces(id) on delete set null,
  agent_id uuid references public.support_agents(id) on delete set null,
  customer_name text,
  customer_email text,
  title text not null default 'New support conversation',
  status text not null default 'open',
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create table if not exists public.support_messages (
  id uuid primary key default gen_random_uuid(),
  conversation_id uuid not null references public.support_conversations(id) on delete cascade,
  clerk_user_id text not null,
  workspace_id uuid references public.workspaces(id) on delete set null,
  role text not null check (role in ('user', 'assistant', 'system')),
  content text not null,
  model text,
  prompt_tokens integer,
  completion_tokens integer,
  total_tokens integer,
  created_at timestamptz not null default now()
);

create table if not exists public.usage_events (
  id uuid primary key default gen_random_uuid(),
  clerk_user_id text not null,
  workspace_id uuid references public.workspaces(id) on delete set null,
  conversation_id uuid references public.support_conversations(id) on delete set null,
  agent_id uuid references public.support_agents(id) on delete set null,
  provider text not null,
  model text not null,
  input_tokens integer default 0,
  output_tokens integer default 0,
  total_tokens integer default 0,
  created_at timestamptz not null default now()
);

create table if not exists public.workspace_files (
  id uuid primary key default gen_random_uuid(),
  clerk_user_id text not null,
  workspace_id uuid references public.workspaces(id) on delete cascade,
  bucket text not null default 'workspace-files',
  storage_path text not null,
  file_name text not null,
  content_type text,
  size_bytes bigint not null default 0,
  status text not null default 'uploaded',
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create table if not exists public.workspace_file_chunks (
  id uuid primary key default gen_random_uuid(),
  clerk_user_id text not null,
  workspace_id uuid references public.workspaces(id) on delete cascade,
  file_id uuid not null references public.workspace_files(id) on delete cascade,
  chunk_index integer not null,
  content text not null,
  token_estimate integer not null default 0,
  created_at timestamptz not null default now()
);

create table if not exists public.workflows (
  id uuid primary key default gen_random_uuid(),
  clerk_user_id text not null,
  workspace_id uuid references public.workspaces(id) on delete cascade,
  name text not null,
  description text,
  type text not null default 'knowledge_answer',
  prompt text not null,
  status text not null default 'active',
  model text,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create table if not exists public.workflow_runs (
  id uuid primary key default gen_random_uuid(),
  workflow_id uuid not null references public.workflows(id) on delete cascade,
  clerk_user_id text not null,
  workspace_id uuid references public.workspaces(id) on delete cascade,
  status text not null default 'queued',
  input text,
  output text,
  error text,
  model text,
  input_tokens integer default 0,
  output_tokens integer default 0,
  total_tokens integer default 0,
  metadata jsonb not null default '{}'::jsonb,
  started_at timestamptz,
  completed_at timestamptz,
  created_at timestamptz not null default now()
);

create table if not exists public.agent_runs (
  id uuid primary key default gen_random_uuid(),
  clerk_user_id text not null,
  workspace_id uuid references public.workspaces(id) on delete cascade,
  agent_id uuid references public.support_agents(id) on delete set null,
  title text not null default 'Agent run',
  goal text not null,
  status text not null default 'queued',
  result jsonb not null default '{}'::jsonb,
  error text,
  provider text,
  model text,
  input_tokens integer default 0,
  output_tokens integer default 0,
  total_tokens integer default 0,
  metadata jsonb not null default '{}'::jsonb,
  started_at timestamptz,
  completed_at timestamptz,
  created_at timestamptz not null default now()
);

create table if not exists public.agent_run_steps (
  id uuid primary key default gen_random_uuid(),
  run_id uuid not null references public.agent_runs(id) on delete cascade,
  clerk_user_id text not null,
  workspace_id uuid references public.workspaces(id) on delete cascade,
  agent_id uuid references public.support_agents(id) on delete set null,
  step_index integer not null,
  tool_name text not null,
  status text not null default 'running',
  input jsonb not null default '{}'::jsonb,
  output jsonb not null default '{}'::jsonb,
  error text,
  provider text,
  model text,
  input_tokens integer default 0,
  output_tokens integer default 0,
  total_tokens integer default 0,
  started_at timestamptz,
  completed_at timestamptz,
  created_at timestamptz not null default now()
);

create table if not exists public.activity_events (
  id uuid primary key default gen_random_uuid(),
  clerk_user_id text not null,
  workspace_id uuid references public.workspaces(id) on delete cascade,
  type text not null,
  title text not null,
  description text,
  entity_type text,
  entity_id uuid,
  metadata jsonb not null default '{}'::jsonb,
  created_at timestamptz not null default now()
);

alter table public.workspace_files
  add column if not exists clerk_user_id text,
  add column if not exists workspace_id uuid references public.workspaces(id) on delete cascade,
  add column if not exists bucket text not null default 'workspace-files',
  add column if not exists storage_path text,
  add column if not exists file_name text,
  add column if not exists content_type text,
  add column if not exists size_bytes bigint not null default 0,
  add column if not exists status text not null default 'uploaded',
  add column if not exists updated_at timestamptz not null default now();

alter table public.workspace_file_chunks
  add column if not exists clerk_user_id text,
  add column if not exists workspace_id uuid references public.workspaces(id) on delete cascade,
  add column if not exists file_id uuid references public.workspace_files(id) on delete cascade,
  add column if not exists chunk_index integer,
  add column if not exists content text,
  add column if not exists token_estimate integer not null default 0,
  add column if not exists created_at timestamptz not null default now();

alter table public.support_agents
  add column if not exists workspace_id uuid references public.workspaces(id) on delete set null,
  add column if not exists tool_permissions jsonb not null default '["classify_request","search_workspace_files","draft_support_response","create_action_plan","generate_workflow_blueprint","create_workflow_from_blueprint","generate_image_prompt"]'::jsonb;

alter table public.support_conversations
  add column if not exists workspace_id uuid references public.workspaces(id) on delete set null;

alter table public.support_messages
  add column if not exists workspace_id uuid references public.workspaces(id) on delete set null;

alter table public.usage_events
  add column if not exists workspace_id uuid references public.workspaces(id) on delete set null;

alter table public.workspaces
  add column if not exists default_model text not null default 'gemini-2.5-flash',
  add column if not exists workflow_execution_mode text not null default 'auto',
  add column if not exists updated_at timestamptz not null default now();

alter table public.workspaces
  alter column default_model set default 'gemini-2.5-flash';

alter table public.workflows
  add column if not exists clerk_user_id text,
  add column if not exists workspace_id uuid references public.workspaces(id) on delete cascade,
  add column if not exists name text,
  add column if not exists description text,
  add column if not exists type text not null default 'knowledge_answer',
  add column if not exists prompt text,
  add column if not exists status text not null default 'active',
  add column if not exists model text,
  add column if not exists updated_at timestamptz not null default now();

alter table public.workflow_runs
  add column if not exists workflow_id uuid references public.workflows(id) on delete cascade,
  add column if not exists clerk_user_id text,
  add column if not exists workspace_id uuid references public.workspaces(id) on delete cascade,
  add column if not exists status text not null default 'queued',
  add column if not exists input text,
  add column if not exists output text,
  add column if not exists error text,
  add column if not exists model text,
  add column if not exists input_tokens integer default 0,
  add column if not exists output_tokens integer default 0,
  add column if not exists total_tokens integer default 0,
  add column if not exists metadata jsonb not null default '{}'::jsonb,
  add column if not exists started_at timestamptz,
  add column if not exists completed_at timestamptz;

alter table public.agent_runs
  add column if not exists clerk_user_id text,
  add column if not exists workspace_id uuid references public.workspaces(id) on delete cascade,
  add column if not exists agent_id uuid references public.support_agents(id) on delete set null,
  add column if not exists title text not null default 'Agent run',
  add column if not exists goal text,
  add column if not exists status text not null default 'queued',
  add column if not exists result jsonb not null default '{}'::jsonb,
  add column if not exists error text,
  add column if not exists provider text,
  add column if not exists model text,
  add column if not exists input_tokens integer default 0,
  add column if not exists output_tokens integer default 0,
  add column if not exists total_tokens integer default 0,
  add column if not exists metadata jsonb not null default '{}'::jsonb,
  add column if not exists started_at timestamptz,
  add column if not exists completed_at timestamptz;

alter table public.agent_run_steps
  add column if not exists run_id uuid references public.agent_runs(id) on delete cascade,
  add column if not exists clerk_user_id text,
  add column if not exists workspace_id uuid references public.workspaces(id) on delete cascade,
  add column if not exists agent_id uuid references public.support_agents(id) on delete set null,
  add column if not exists step_index integer,
  add column if not exists tool_name text,
  add column if not exists status text not null default 'running',
  add column if not exists input jsonb not null default '{}'::jsonb,
  add column if not exists output jsonb not null default '{}'::jsonb,
  add column if not exists error text,
  add column if not exists provider text,
  add column if not exists model text,
  add column if not exists input_tokens integer default 0,
  add column if not exists output_tokens integer default 0,
  add column if not exists total_tokens integer default 0,
  add column if not exists started_at timestamptz,
  add column if not exists completed_at timestamptz;

alter table public.activity_events
  add column if not exists clerk_user_id text,
  add column if not exists workspace_id uuid references public.workspaces(id) on delete cascade,
  add column if not exists type text,
  add column if not exists title text,
  add column if not exists description text,
  add column if not exists entity_type text,
  add column if not exists entity_id uuid,
  add column if not exists metadata jsonb not null default '{}'::jsonb,
  add column if not exists created_at timestamptz not null default now();

alter table public.usage_events
  add column if not exists workflow_id uuid references public.workflows(id) on delete set null,
  add column if not exists workflow_run_id uuid references public.workflow_runs(id) on delete set null,
  add column if not exists agent_run_id uuid references public.agent_runs(id) on delete set null;

create index if not exists user_profiles_clerk_user_idx on public.user_profiles(clerk_user_id);
create index if not exists workspaces_user_idx on public.workspaces(clerk_user_id);
create unique index if not exists workspaces_one_default_per_user_idx
  on public.workspaces(clerk_user_id)
  where is_default = true;

create index if not exists support_agents_user_idx on public.support_agents(clerk_user_id);
create index if not exists support_agents_workspace_idx on public.support_agents(workspace_id);
create index if not exists support_conversations_user_idx on public.support_conversations(clerk_user_id);
create index if not exists support_conversations_workspace_idx on public.support_conversations(workspace_id);
create index if not exists support_messages_conversation_idx on public.support_messages(conversation_id, created_at);
create index if not exists support_messages_workspace_idx on public.support_messages(workspace_id);
create index if not exists usage_events_user_idx on public.usage_events(clerk_user_id, created_at);
create index if not exists usage_events_workspace_idx on public.usage_events(workspace_id, created_at);
create index if not exists workspace_files_user_idx on public.workspace_files(clerk_user_id, created_at);
create index if not exists workspace_files_workspace_idx on public.workspace_files(workspace_id, created_at);
create unique index if not exists workspace_files_storage_path_idx on public.workspace_files(storage_path);
create index if not exists workspace_file_chunks_workspace_idx on public.workspace_file_chunks(workspace_id, file_id);
create index if not exists workspace_file_chunks_user_idx on public.workspace_file_chunks(clerk_user_id, created_at);
create unique index if not exists workspace_file_chunks_file_chunk_idx
  on public.workspace_file_chunks(file_id, chunk_index);
create index if not exists workspace_file_chunks_content_search_idx
  on public.workspace_file_chunks using gin(to_tsvector('english', content));
create index if not exists workflows_user_idx on public.workflows(clerk_user_id, created_at);
create index if not exists workflows_workspace_idx on public.workflows(workspace_id, status);
create index if not exists workflow_runs_workflow_idx on public.workflow_runs(workflow_id, created_at);
create index if not exists workflow_runs_workspace_idx on public.workflow_runs(workspace_id, created_at);
create index if not exists usage_events_workflow_idx on public.usage_events(workflow_id, workflow_run_id);
create index if not exists agent_runs_workspace_idx on public.agent_runs(workspace_id, created_at);
create index if not exists agent_runs_user_idx on public.agent_runs(clerk_user_id, created_at);
create index if not exists agent_runs_agent_idx on public.agent_runs(agent_id, created_at);
create index if not exists agent_run_steps_run_idx on public.agent_run_steps(run_id, step_index);
create index if not exists agent_run_steps_workspace_idx on public.agent_run_steps(workspace_id, created_at);
create index if not exists activity_events_workspace_idx on public.activity_events(workspace_id, created_at);
create index if not exists activity_events_user_idx on public.activity_events(clerk_user_id, created_at);
create index if not exists activity_events_entity_idx on public.activity_events(entity_type, entity_id);

alter table public.user_profiles enable row level security;
alter table public.workspaces enable row level security;
alter table public.support_agents enable row level security;
alter table public.support_conversations enable row level security;
alter table public.support_messages enable row level security;
alter table public.usage_events enable row level security;
alter table public.workspace_files enable row level security;
alter table public.workspace_file_chunks enable row level security;
alter table public.workflows enable row level security;
alter table public.workflow_runs enable row level security;
alter table public.agent_runs enable row level security;
alter table public.agent_run_steps enable row level security;
alter table public.activity_events enable row level security;

-- The app writes through SUPABASE_SERVICE_ROLE_KEY from trusted Next.js route handlers.
-- Add user-facing RLS policies later if you expose Supabase directly to the browser.

-- Refresh Supabase/PostgREST schema cache so newly-created tables are visible to API calls.
notify pgrst, 'reload schema';
