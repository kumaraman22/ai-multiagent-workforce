import { revalidatePath } from "next/cache";
import Link from "next/link";
import { redirect } from "next/navigation";
import React from "react";
import DashboardLayout from "@/components/DashboardLayout";
import { getConfiguredAIProvider, getDefaultAIModel, isGeminiConfigured, testAIProvider } from "@/lib/ai/providers";
import { isOpenAIConfigured, getOpenAIClient } from "@/lib/openai/client";
import { getSupabaseAdmin, isSupabaseConfigured } from "@/lib/supabase/admin";
import { getCurrentUserWorkspace } from "@/lib/workspace/current";

export const dynamic = "force-dynamic";
export const revalidate = 0;

const modelOptions = ["gemini-2.5-flash", "gemini-2.0-flash", "gpt-4.1-mini", "gpt-4.1", "gpt-4o-mini", "gpt-4o"];
const workflowModes = [
  {
    value: "auto",
    label: "Auto fallback",
    description: "Use the configured AI provider, otherwise run in local knowledge mode.",
  },
  {
    value: "openai",
    label: "OpenAI only",
    description: "Prefer generated AI output for every workflow run.",
  },
  {
    value: "local",
    label: "Local knowledge",
    description: "Use indexed workspace files without external model calls.",
  },
];

type HealthData = {
  agents: number;
  files: number;
  indexedFiles: number;
  workflows: number;
  workflowRuns: number;
  activityEvents: number;
  bucketReady: boolean;
};

async function safeCount(table: string, clerkUserId: string, workspaceId: string) {
  const supabase = getSupabaseAdmin();
  const { count, error } = await supabase
    .from(table)
    .select("id", { count: "exact", head: true })
    .eq("clerk_user_id", clerkUserId)
    .eq("workspace_id", workspaceId);

  if (error) {
    return 0;
  }

  return count || 0;
}

async function safeIndexedFileCount(clerkUserId: string, workspaceId: string) {
  const { count, error } = await getSupabaseAdmin()
    .from("workspace_files")
    .select("id", { count: "exact", head: true })
    .eq("clerk_user_id", clerkUserId)
    .eq("workspace_id", workspaceId)
    .eq("status", "indexed");

  if (error) {
    return 0;
  }

  return count || 0;
}

async function loadHealthData(clerkUserId: string, workspaceId: string): Promise<HealthData> {
  const supabase = getSupabaseAdmin();
  const [
    agents,
    files,
    indexedFiles,
    workflows,
    workflowRuns,
    activityEvents,
    bucketResult,
  ] = await Promise.all([
    safeCount("support_agents", clerkUserId, workspaceId),
    safeCount("workspace_files", clerkUserId, workspaceId),
    safeIndexedFileCount(clerkUserId, workspaceId),
    safeCount("workflows", clerkUserId, workspaceId),
    safeCount("workflow_runs", clerkUserId, workspaceId),
    safeCount("activity_events", clerkUserId, workspaceId),
    supabase.storage.listBuckets(),
  ]);

  return {
    agents,
    files,
    indexedFiles,
    workflows,
    workflowRuns,
    activityEvents,
    bucketReady: Boolean(bucketResult.data?.some((bucket) => bucket.name === "workspace-files")),
  };
}

async function updateWorkspaceSettings(formData: FormData) {
  "use server";

  const workspaceSync = await getCurrentUserWorkspace();

  if (workspaceSync.status !== "ready") {
    throw new Error(workspaceSync.message);
  }

  const name = String(formData.get("name") || "").trim();
  const defaultModel = String(formData.get("defaultModel") || getDefaultAIModel()).trim();
  const workflowMode = String(formData.get("workflowMode") || "auto").trim();

  if (!name) {
    throw new Error("Workspace name is required.");
  }

  const safeModel = modelOptions.includes(defaultModel) ? defaultModel : getDefaultAIModel();
  const safeWorkflowMode = workflowModes.some((mode) => mode.value === workflowMode) ? workflowMode : "auto";

  const { error } = await getSupabaseAdmin()
    .from("workspaces")
    .update({
      name,
      default_model: safeModel,
      workflow_execution_mode: safeWorkflowMode,
      updated_at: new Date().toISOString(),
    })
    .eq("id", workspaceSync.workspace.id)
    .eq("clerk_user_id", workspaceSync.profile.clerk_user_id);

  if (error) {
    throw error;
  }

  revalidatePath("/settings");
  revalidatePath("/dashboard");
  redirect("/settings?saved=workspace");
}

async function testOpenAIConnection() {
  "use server";

  if (!isOpenAIConfigured()) {
    redirect("/settings?openai=missing");
  }

  try {
    await getOpenAIClient().models.list();
    redirect("/settings?openai=ok");
  } catch {
    redirect("/settings?openai=failed");
  }
}

async function testGeminiConnection() {
  "use server";

  if (!isGeminiConfigured()) {
    redirect("/settings?gemini=missing");
  }

  const result = await testAIProvider("gemini");
  redirect(`/settings?gemini=${result.ok ? "ok" : "failed"}`);
}

function StatusPill({ ok, label }: { ok: boolean; label: string }) {
  return (
    <span
      className={`inline-flex w-fit items-center gap-2 rounded-full border px-3 py-1 text-xs font-bold uppercase tracking-wider ${
        ok
          ? "border-primary/20 bg-primary/10 text-primary"
          : "border-secondary/25 bg-secondary/10 text-secondary"
      }`}
    >
      <span className="material-symbols-outlined text-[15px]">
        {ok ? "check_circle" : "info"}
      </span>
      {label}
    </span>
  );
}

function HealthCard({
  icon,
  label,
  value,
  ok,
  detail,
}: {
  icon: string;
  label: string;
  value: string;
  ok: boolean;
  detail: string;
}) {
  return (
    <div className="rounded-2xl border border-white/10 bg-surface-container-low p-5">
      <div className="flex items-start justify-between gap-4">
        <div>
          <p className="text-label-caps uppercase text-on-surface-variant">{label}</p>
          <p className="mt-3 text-headline-sm font-bold text-on-surface">{value}</p>
          <p className="mt-2 text-body-sm text-on-surface-variant">{detail}</p>
        </div>
        <div className={`flex h-11 w-11 items-center justify-center rounded-xl border ${
          ok ? "border-primary/20 bg-primary/10 text-primary" : "border-secondary/20 bg-secondary/10 text-secondary"
        }`}>
          <span className="material-symbols-outlined">{icon}</span>
        </div>
      </div>
    </div>
  );
}

function ChecklistItem({
  done,
  title,
  detail,
  href,
}: {
  done: boolean;
  title: string;
  detail: string;
  href?: string;
}) {
  const content = (
    <div className="flex items-start gap-3 rounded-xl border border-white/10 bg-white/[0.03] p-4 transition hover:border-white/20">
      <span className={`material-symbols-outlined mt-0.5 ${done ? "text-primary" : "text-secondary"}`}>
        {done ? "task_alt" : "radio_button_unchecked"}
      </span>
      <div className="min-w-0">
        <p className="font-semibold text-on-surface">{title}</p>
        <p className="mt-1 text-body-sm text-on-surface-variant">{detail}</p>
      </div>
    </div>
  );

  return href ? <Link href={href}>{content}</Link> : content;
}

export default async function SettingsPage({
  searchParams,
}: {
  searchParams?: Promise<{ gemini?: string; openai?: string; saved?: string }>;
}) {
  const workspaceSync = await getCurrentUserWorkspace();
  const params = await searchParams;

  if (workspaceSync.status !== "ready") {
    return (
      <DashboardLayout>
        <main className="p-8 max-w-container-max mx-auto">
          <div className="rounded-2xl border border-secondary/30 bg-secondary/10 p-6">
            <p className="text-label-caps uppercase tracking-[0.16em] text-secondary">
              Settings unavailable
            </p>
            <h1 className="mt-2 text-headline-md font-bold text-on-surface">
              Workspace sync is not ready
            </h1>
            <p className="mt-2 max-w-3xl text-body-md text-on-surface-variant">
              {workspaceSync.message}
            </p>
          </div>
        </main>
      </DashboardLayout>
    );
  }

  const health = await loadHealthData(
    workspaceSync.profile.clerk_user_id,
    workspaceSync.workspace.id,
  );
  const openAIReady = isOpenAIConfigured();
  const geminiReady = isGeminiConfigured();
  const configuredProvider = getConfiguredAIProvider();
  const profile = workspaceSync.profile;
  const workspace = workspaceSync.workspace;
  const defaultModel = workspace.default_model || getDefaultAIModel(configuredProvider);
  const workflowMode = workspace.workflow_execution_mode || "auto";

  const openAIMessage = {
    ok: "OpenAI connection test passed.",
    failed: "OpenAI key exists, but the connection test failed.",
    missing: "OPENAI_API_KEY is missing. Workflows will use local knowledge mode.",
  }[params?.openai || ""];
  const geminiMessage = {
    ok: "Gemini connection test passed.",
    failed: "Gemini key exists, but the connection test failed.",
    missing: "GEMINI_API_KEY is missing.",
  }[params?.gemini || ""];

  return (
    <DashboardLayout>
      <main className="p-4 md:p-8 max-w-container-max mx-auto space-y-8 overflow-x-hidden">
        <header className="sticky top-0 z-40 -mx-4 md:-mx-8 border-b border-white/10 bg-background/80 px-4 md:px-8 py-4 backdrop-blur-xl">
          <div className="flex flex-col gap-3 md:flex-row md:items-center md:justify-between">
            <div>
              <p className="text-[10px] uppercase tracking-[0.18em] text-primary font-bold">
                Product Configuration
              </p>
              <h1 className="font-headline-sm text-headline-sm tracking-tight text-on-surface">
                Settings
              </h1>
            </div>
            <div className="flex flex-wrap gap-3">
              <StatusPill ok={isSupabaseConfigured()} label="Supabase" />
              <StatusPill
                ok={configuredProvider !== "local"}
                label={configuredProvider === "local" ? "Local mode" : `${configuredProvider} ready`}
              />
            </div>
          </div>
        </header>

        {(params?.saved || openAIMessage || geminiMessage) && (
          <div className="rounded-2xl border border-primary/25 bg-primary/10 px-5 py-4 text-body-sm text-primary">
            {params?.saved === "workspace" ? "Workspace settings saved." : geminiMessage || openAIMessage}
          </div>
        )}

        <section className="grid grid-cols-1 gap-4 md:grid-cols-2 xl:grid-cols-4">
          <HealthCard
            detail="Signed-in user and protected routes are active."
            icon="verified_user"
            label="Clerk Auth"
            ok
            value="Connected"
          />
          <HealthCard
            detail={health.bucketReady ? "workspace-files bucket is available." : "Upload a file to create or verify the bucket."}
            icon="database"
            label="Supabase Storage"
            ok={health.bucketReady}
            value={health.bucketReady ? "Ready" : "Pending"}
          />
          <HealthCard
            detail={openAIReady ? "Generated AI runs are available." : "Workflow fallback mode is active."}
            icon="auto_awesome"
            label="AI Provider"
            ok={configuredProvider !== "local"}
            value={configuredProvider === "local" ? "Local" : configuredProvider}
          />
          <HealthCard
            detail={`${health.indexedFiles} indexed files, ${health.workflowRuns} workflow runs.`}
            icon="monitoring"
            label="Workspace Data"
            ok={health.files > 0 || health.workflows > 0}
            value={`${health.files + health.workflows + health.agents}`}
          />
        </section>

        <section className="grid grid-cols-1 gap-6 xl:grid-cols-[1fr_0.9fr]">
          <form action={updateWorkspaceSettings} className="glass-card rounded-2xl p-6">
            <div>
              <p className="text-label-caps uppercase text-primary">Workspace</p>
              <h2 className="mt-2 text-headline-sm font-bold text-on-surface">
                Default product behavior
              </h2>
              <p className="mt-1 text-body-sm text-on-surface-variant">
                These defaults guide agents and workflows while keeping every row scoped to your Clerk user.
              </p>
            </div>

            <div className="mt-6 grid gap-5">
              <label className="block">
                <span className="text-label-caps uppercase text-on-surface-variant">Workspace name</span>
                <input
                  className="mt-2 w-full rounded-xl border border-white/10 bg-background px-4 py-3 text-body-sm text-on-surface outline-none transition focus:border-primary/60"
                  defaultValue={workspace.name}
                  name="name"
                  required
                />
              </label>

              <label className="block">
                <span className="text-label-caps uppercase text-on-surface-variant">Default AI model</span>
                <select
                  className="mt-2 w-full rounded-xl border border-white/10 bg-background px-4 py-3 text-body-sm text-on-surface outline-none transition focus:border-primary/60"
                  defaultValue={defaultModel}
                  name="defaultModel"
                >
                  {modelOptions.map((model) => (
                    <option key={model} value={model}>{model}</option>
                  ))}
                </select>
              </label>

              <div>
                <span className="text-label-caps uppercase text-on-surface-variant">Workflow execution mode</span>
                <div className="mt-2 grid gap-3">
                  {workflowModes.map((mode) => (
                    <label
                      className="flex cursor-pointer items-start gap-3 rounded-xl border border-white/10 bg-white/[0.03] p-4 transition hover:border-primary/30"
                      key={mode.value}
                    >
                      <input
                        className="mt-1 accent-primary"
                        defaultChecked={workflowMode === mode.value}
                        name="workflowMode"
                        type="radio"
                        value={mode.value}
                      />
                      <span>
                        <span className="block font-semibold text-on-surface">{mode.label}</span>
                        <span className="mt-1 block text-body-sm text-on-surface-variant">{mode.description}</span>
                      </span>
                    </label>
                  ))}
                </div>
              </div>

              <button
                className="inline-flex items-center justify-center gap-2 rounded-xl bg-primary px-5 py-3 text-body-md font-bold text-on-primary transition hover:brightness-110 active:scale-[0.98]"
                type="submit"
              >
                Save Workspace Settings
                <span className="material-symbols-outlined text-[18px]">save</span>
              </button>
            </div>
          </form>

          <section className="glass-card rounded-2xl p-6">
            <div>
              <p className="text-label-caps uppercase text-primary">AI Provider</p>
              <h2 className="mt-2 text-headline-sm font-bold text-on-surface">
                AI provider configuration
              </h2>
              <p className="mt-1 text-body-sm text-on-surface-variant">
                API keys stay server-side in <span className="font-mono text-on-surface">.env.local</span>.
                The app never exposes the secret key to the browser.
              </p>
            </div>

            <div className="mt-6 space-y-4">
              <div className="rounded-xl border border-white/10 bg-background/60 p-4">
                <div className="flex items-center justify-between gap-3">
                  <span className="font-semibold text-on-surface">OPENAI_API_KEY</span>
                  <StatusPill ok={openAIReady} label={openAIReady ? "Configured" : "Missing"} />
                </div>
                <p className="mt-3 text-body-sm text-on-surface-variant">
                  {openAIReady
                    ? "Workspace chat and workflows can call OpenAI."
                    : "Workflows still run in local knowledge mode until this is added."}
                </p>
              </div>

              <div className="rounded-xl border border-white/10 bg-background/60 p-4">
                <div className="flex items-center justify-between gap-3">
                  <span className="font-semibold text-on-surface">GEMINI_API_KEY</span>
                  <StatusPill ok={geminiReady} label={geminiReady ? "Configured" : "Missing"} />
                </div>
                <p className="mt-3 text-body-sm text-on-surface-variant">
                  {geminiReady
                    ? "Gemini can power chat and workflows through the provider router."
                    : "Add GEMINI_API_KEY for a free-tier friendly provider option."}
                </p>
              </div>

              <form action={testGeminiConnection}>
                <button
                  className="inline-flex w-full items-center justify-center gap-2 rounded-xl border border-white/10 px-4 py-3 text-body-sm font-bold text-on-surface transition hover:bg-white/5"
                  type="submit"
                >
                  Test Gemini Connection
                  <span className="material-symbols-outlined text-[18px]">network_check</span>
                </button>
              </form>

              <form action={testOpenAIConnection}>
                <button
                  className="inline-flex w-full items-center justify-center gap-2 rounded-xl border border-white/10 px-4 py-3 text-body-sm font-bold text-on-surface transition hover:bg-white/5 disabled:cursor-not-allowed disabled:opacity-60"
                  type="submit"
                >
                  Test OpenAI Connection
                  <span className="material-symbols-outlined text-[18px]">network_check</span>
                </button>
              </form>

              <div className="rounded-xl border border-secondary/25 bg-secondary/10 p-4">
                <p className="font-semibold text-on-surface">What to give me when ready</p>
                <p className="mt-2 text-body-sm leading-relaxed text-on-surface-variant">
                  Add provider keys locally in <span className="font-mono text-on-surface">.env.local</span>, then restart the dev server.
                  Recommended free setup:{" "}
                  <span className="font-mono text-on-surface">AI_PROVIDER=gemini</span>,{" "}
                  <span className="font-mono text-on-surface">GEMINI_API_KEY=...</span>,{" "}
                  <span className="font-mono text-on-surface">AI_MODEL=gemini-2.5-flash</span>.
                </p>
              </div>
            </div>
          </section>
        </section>

        <section className="grid grid-cols-1 gap-6 xl:grid-cols-[0.9fr_1.1fr]">
          <section className="glass-card rounded-2xl p-6">
            <p className="text-label-caps uppercase text-primary">Workspace owner</p>
            <div className="mt-5 flex items-start gap-4">
              {profile.image_url ? (
                <img
                  alt="Workspace owner avatar"
                  className="h-16 w-16 rounded-2xl border border-white/10 object-cover"
                  src={profile.image_url}
                />
              ) : (
                <div className="flex h-16 w-16 items-center justify-center rounded-2xl border border-white/10 bg-primary/10 text-primary">
                  <span className="material-symbols-outlined">person</span>
                </div>
              )}
              <div className="min-w-0">
                <h2 className="truncate text-headline-sm font-bold text-on-surface">
                  {profile.full_name || "Workspace user"}
                </h2>
                <p className="mt-1 truncate text-body-sm text-on-surface-variant">{profile.email || "No email saved"}</p>
                <p className="mt-3 break-all font-mono text-[11px] text-on-surface-variant">
                  {profile.clerk_user_id}
                </p>
              </div>
            </div>
          </section>

          <section className="glass-card rounded-2xl p-6">
            <p className="text-label-caps uppercase text-primary">Launch checklist</p>
            <div className="mt-5 grid gap-3">
              <ChecklistItem
                detail="User and default workspace exist in Supabase."
                done
                title="Authentication and workspace sync"
              />
              <ChecklistItem
                detail={`${health.agents} agents are available in this workspace.`}
                done={health.agents > 0}
                href="/agents/new"
                title="Create a workspace agent"
              />
              <ChecklistItem
                detail={`${health.indexedFiles} files are searchable by agents and workflows.`}
                done={health.indexedFiles > 0}
                href="/files"
                title="Upload and index knowledge files"
              />
              <ChecklistItem
                detail={`${health.workflows} workflows are configured.`}
                done={health.workflows > 0}
                href="/workflows"
                title="Create a runnable workflow"
              />
              <ChecklistItem
                detail={`${health.workflowRuns} workflow runs are saved.`}
                done={health.workflowRuns > 0}
                href="/workflows"
                title="Run a workflow"
              />
              <ChecklistItem
                detail={`${health.activityEvents} events recorded across the workspace.`}
                done={health.activityEvents > 0}
                href="/dashboard"
                title="Generate workspace activity"
              />
            </div>
          </section>
        </section>
      </main>
    </DashboardLayout>
  );
}
