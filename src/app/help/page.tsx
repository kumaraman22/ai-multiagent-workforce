import Link from "next/link";
import React from "react";
import DashboardLayout from "@/components/DashboardLayout";
import { getConfiguredAIProvider, isGeminiConfigured } from "@/lib/ai/providers";
import { isOpenAIConfigured } from "@/lib/openai/client";
import { getSupabaseAdmin, isSupabaseConfigured } from "@/lib/supabase/admin";
import { getCurrentUserWorkspace } from "@/lib/workspace/current";

export const dynamic = "force-dynamic";
export const revalidate = 0;

type HelpReadiness = {
  agents: number;
  files: number;
  indexedFiles: number;
  workflows: number;
  workflowRuns: number;
  failedWorkflowRuns: number;
};

const setupGuides = [
  {
    icon: "login",
    title: "Sign in and workspace sync",
    detail: "Clerk signs the user in, then the app creates or finds the Supabase profile and default workspace.",
    href: "/settings",
  },
  {
    icon: "folder_open",
    title: "Upload knowledge files",
    detail: "Add PDFs, DOCX, CSV, JSON, Markdown, logs, or text files so chat and workflows can use indexed workspace knowledge.",
    href: "/files",
  },
  {
    icon: "smart_toy",
    title: "Chat with an agent",
    detail: "Use the AI Workspace to ask support, analysis, and operational questions against your workspace context.",
    href: "/workspace",
  },
  {
    icon: "group_work",
    title: "Create agents",
    detail: "Define role, tone, instructions, model, and tool permissions for agents that work on your data.",
    href: "/agents/new",
  },
  {
    icon: "account_tree",
    title: "Run workflows",
    detail: "Create repeatable workflows for support replies, summaries, classifications, and action plans.",
    href: "/workflows",
  },
  {
    icon: "analytics",
    title: "Review analytics",
    detail: "Track usage, tokens, provider behavior, workflow runs, and conversation activity from one place.",
    href: "/analytics",
  },
];

const troubleshooting = [
  {
    issue: "Provider says quota, high demand, or unavailable",
    fix: "Open Settings, test Gemini/OpenAI, keep fallback models enabled, then retry. Uploaded files still let local knowledge mode produce useful fallback responses.",
  },
  {
    issue: "Uploaded file is not helping answers",
    fix: "Open Files and confirm the file status is indexed. For scanned PDFs or images, add a text or DOCX version until OCR/image parsing is added.",
  },
  {
    issue: "Workflow output feels generic",
    fix: "Attach better source files, make the workflow objective specific, and choose a workflow type like Support Reply, Classify Request, or Action Plan.",
  },
  {
    issue: "Agent run fails",
    fix: "Check that the agent exists, provider keys are configured, and the schema has the latest agent_runs and agent_run_steps tables.",
  },
];

function formatNumber(value: number) {
  return new Intl.NumberFormat("en").format(value);
}

async function safeCount(
  table: string,
  clerkUserId: string,
  workspaceId: string,
  filter?: { column: string; value: string },
) {
  let query = getSupabaseAdmin()
    .from(table)
    .select("id", { count: "exact", head: true })
    .eq("clerk_user_id", clerkUserId)
    .eq("workspace_id", workspaceId);

  if (filter) {
    query = query.eq(filter.column, filter.value);
  }

  const { count, error } = await query;
  return error ? 0 : count || 0;
}

async function loadReadiness(): Promise<HelpReadiness | null> {
  const workspaceSync = await getCurrentUserWorkspace();

  if (workspaceSync.status !== "ready") {
    return null;
  }

  const clerkUserId = workspaceSync.profile.clerk_user_id;
  const workspaceId = workspaceSync.workspace.id;

  const [
    agents,
    files,
    indexedFiles,
    workflows,
    workflowRuns,
    failedWorkflowRuns,
  ] = await Promise.all([
    safeCount("support_agents", clerkUserId, workspaceId),
    safeCount("workspace_files", clerkUserId, workspaceId),
    safeCount("workspace_files", clerkUserId, workspaceId, {
      column: "status",
      value: "indexed",
    }),
    safeCount("workflows", clerkUserId, workspaceId),
    safeCount("workflow_runs", clerkUserId, workspaceId),
    safeCount("workflow_runs", clerkUserId, workspaceId, {
      column: "status",
      value: "failed",
    }),
  ]);

  return {
    agents,
    files,
    indexedFiles,
    workflows,
    workflowRuns,
    failedWorkflowRuns,
  };
}

function StatusCard({
  icon,
  label,
  value,
  detail,
  ok,
}: {
  icon: string;
  label: string;
  value: string;
  detail: string;
  ok: boolean;
}) {
  return (
    <div className="rounded-2xl border border-white/10 bg-surface-container-low p-5">
      <div className="flex items-start justify-between gap-4">
        <div>
          <p className="text-label-caps uppercase text-on-surface-variant">{label}</p>
          <p className="mt-3 text-headline-sm font-bold text-on-surface">{value}</p>
          <p className="mt-2 text-body-sm text-on-surface-variant">{detail}</p>
        </div>
        <div
          className={`flex h-11 w-11 items-center justify-center rounded-xl border ${
            ok
              ? "border-primary/25 bg-primary/10 text-primary"
              : "border-secondary/25 bg-secondary/10 text-secondary"
          }`}
        >
          <span className="material-symbols-outlined">{icon}</span>
        </div>
      </div>
    </div>
  );
}

function GuideLink({
  icon,
  title,
  detail,
  href,
}: {
  icon: string;
  title: string;
  detail: string;
  href: string;
}) {
  return (
    <Link
      className="group rounded-2xl border border-white/10 bg-white/[0.03] p-5 transition hover:border-primary/30 hover:bg-white/[0.06]"
      href={href}
    >
      <div className="flex items-start gap-4">
        <span className="material-symbols-outlined rounded-xl border border-primary/20 bg-primary/10 p-2 text-primary">
          {icon}
        </span>
        <div>
          <h3 className="font-semibold text-on-surface group-hover:text-primary">{title}</h3>
          <p className="mt-2 text-body-sm leading-relaxed text-on-surface-variant">{detail}</p>
        </div>
      </div>
    </Link>
  );
}

export default async function HelpPage() {
  const readiness = await loadReadiness();
  const provider = getConfiguredAIProvider();
  const providerReady = provider !== "local";
  const indexedRatio = readiness
    ? `${formatNumber(readiness.indexedFiles)} / ${formatNumber(readiness.files)}`
    : "0 / 0";

  return (
    <DashboardLayout>
      <main className="mx-auto max-w-container-max space-y-8 overflow-x-hidden p-4 md:p-8">
        <header className="sticky top-0 z-40 -mx-4 border-b border-white/10 bg-background/80 px-4 py-4 backdrop-blur-xl md:-mx-8 md:px-8">
          <div className="flex flex-col gap-4 lg:flex-row lg:items-center lg:justify-between">
            <div>
              <p className="text-[10px] font-bold uppercase tracking-[0.18em] text-primary">
                Product Help
              </p>
              <h1 className="font-headline-sm text-headline-sm tracking-tight text-on-surface">
                Oryn Help Center
              </h1>
              <p className="mt-2 max-w-3xl text-body-md text-on-surface-variant">
                Practical setup, troubleshooting, and workflow guidance for turning uploaded knowledge,
                agents, and workflows into a usable AI workspace.
              </p>
            </div>
            <div className="flex flex-wrap gap-3">
              <Link
                className="inline-flex items-center gap-2 rounded-xl border border-white/10 px-4 py-2 text-body-sm font-bold text-on-surface transition hover:bg-white/5"
                href="/settings"
              >
                <span className="material-symbols-outlined text-[18px]">settings</span>
                Check Settings
              </Link>
              <Link
                className="inline-flex items-center gap-2 rounded-xl bg-primary px-4 py-2 text-body-sm font-bold text-on-primary transition hover:brightness-110"
                href="/workspace"
              >
                <span className="material-symbols-outlined text-[18px]">smart_toy</span>
                Open Workspace
              </Link>
            </div>
          </div>
        </header>

        <section className="grid grid-cols-1 gap-4 md:grid-cols-2 xl:grid-cols-4">
          <StatusCard
            detail="Protected routes and Clerk sessions are active."
            icon="verified_user"
            label="Auth"
            ok
            value="Ready"
          />
          <StatusCard
            detail={isSupabaseConfigured() ? "Workspace data can be stored and queried." : "Add Supabase URL and service key."}
            icon="database"
            label="Supabase"
            ok={isSupabaseConfigured()}
            value={isSupabaseConfigured() ? "Connected" : "Missing"}
          />
          <StatusCard
            detail={providerReady ? "AI generation can use the configured provider router." : "Local knowledge fallback is active."}
            icon="auto_awesome"
            label="AI Provider"
            ok={providerReady}
            value={provider}
          />
          <StatusCard
            detail="Files that agents and workflows can search."
            icon="folder_open"
            label="Indexed Files"
            ok={Boolean(readiness?.indexedFiles)}
            value={indexedRatio}
          />
        </section>

        <section className="grid grid-cols-1 gap-6 xl:grid-cols-[1.25fr_0.75fr]">
          <div className="glass-card rounded-2xl p-6" id="guides">
            <div className="flex flex-col gap-2 md:flex-row md:items-end md:justify-between">
              <div>
                <p className="text-label-caps uppercase text-primary">Guides</p>
                <h2 className="mt-2 text-headline-sm font-bold text-on-surface">
                  Common product paths
                </h2>
              </div>
              <p className="text-body-sm text-on-surface-variant">
                Start with files, then agents, then workflows.
              </p>
            </div>
            <div className="mt-6 grid grid-cols-1 gap-4 md:grid-cols-2">
              {setupGuides.map((guide) => (
                <GuideLink key={guide.title} {...guide} />
              ))}
            </div>
          </div>

          <aside className="glass-card rounded-2xl p-6">
            <p className="text-label-caps uppercase text-primary">Workspace Readiness</p>
            <div className="mt-5 space-y-4">
              <div className="rounded-xl border border-white/10 bg-white/[0.03] p-4">
                <div className="flex items-center justify-between gap-3">
                  <span className="text-body-sm text-on-surface-variant">Agents</span>
                  <span className="font-bold text-on-surface">{formatNumber(readiness?.agents || 0)}</span>
                </div>
              </div>
              <div className="rounded-xl border border-white/10 bg-white/[0.03] p-4">
                <div className="flex items-center justify-between gap-3">
                  <span className="text-body-sm text-on-surface-variant">Workflows</span>
                  <span className="font-bold text-on-surface">{formatNumber(readiness?.workflows || 0)}</span>
                </div>
              </div>
              <div className="rounded-xl border border-white/10 bg-white/[0.03] p-4">
                <div className="flex items-center justify-between gap-3">
                  <span className="text-body-sm text-on-surface-variant">Workflow runs</span>
                  <span className="font-bold text-on-surface">{formatNumber(readiness?.workflowRuns || 0)}</span>
                </div>
              </div>
              <div className="rounded-xl border border-white/10 bg-white/[0.03] p-4">
                <div className="flex items-center justify-between gap-3">
                  <span className="text-body-sm text-on-surface-variant">Failed runs</span>
                  <span className={readiness?.failedWorkflowRuns ? "font-bold text-secondary" : "font-bold text-primary"}>
                    {formatNumber(readiness?.failedWorkflowRuns || 0)}
                  </span>
                </div>
              </div>
            </div>

            <div className="mt-5 rounded-xl border border-primary/25 bg-primary/10 p-4">
              <p className="font-semibold text-on-surface">Recommended next action</p>
              <p className="mt-2 text-body-sm leading-relaxed text-on-surface-variant">
                {!readiness?.indexedFiles
                  ? "Upload at least one knowledge file, then test a workspace chat question against it."
                  : !readiness?.agents
                    ? "Create one focused agent with clear role instructions."
                    : !readiness?.workflows
                      ? "Create a workflow for one repeatable task."
                      : "Run a workflow and inspect analytics to tune the agent instructions."}
              </p>
            </div>
          </aside>
        </section>

        <section className="grid grid-cols-1 gap-6 xl:grid-cols-[0.9fr_1.1fr]">
          <div className="glass-card rounded-2xl p-6">
            <p className="text-label-caps uppercase text-primary">Provider Checklist</p>
            <div className="mt-5 space-y-3">
              <div className="flex items-start gap-3 rounded-xl border border-white/10 bg-white/[0.03] p-4">
                <span className={`material-symbols-outlined mt-0.5 ${isGeminiConfigured() ? "text-primary" : "text-secondary"}`}>
                  {isGeminiConfigured() ? "task_alt" : "radio_button_unchecked"}
                </span>
                <div>
                  <p className="font-semibold text-on-surface">Gemini key</p>
                  <p className="mt-1 text-body-sm text-on-surface-variant">
                    Best for low-cost chat, summaries, and fast workflow drafts.
                  </p>
                </div>
              </div>
              <div className="flex items-start gap-3 rounded-xl border border-white/10 bg-white/[0.03] p-4">
                <span className={`material-symbols-outlined mt-0.5 ${isOpenAIConfigured() ? "text-primary" : "text-secondary"}`}>
                  {isOpenAIConfigured() ? "task_alt" : "radio_button_unchecked"}
                </span>
                <div>
                  <p className="font-semibold text-on-surface">OpenAI key</p>
                  <p className="mt-1 text-body-sm text-on-surface-variant">
                    Useful as a stronger or fallback provider for complex planning and generation.
                  </p>
                </div>
              </div>
              <Link
                className="inline-flex w-full items-center justify-center gap-2 rounded-xl border border-white/10 px-4 py-3 text-body-sm font-bold text-on-surface transition hover:bg-white/5"
                href="/settings"
              >
                Test provider connections
                <span className="material-symbols-outlined text-[18px]">network_check</span>
              </Link>
            </div>
          </div>

          <div className="glass-card rounded-2xl p-6">
            <p className="text-label-caps uppercase text-primary">Troubleshooting</p>
            <div className="mt-5 divide-y divide-white/10 rounded-2xl border border-white/10 bg-white/[0.03]">
              {troubleshooting.map((item) => (
                <details className="group p-5" key={item.issue}>
                  <summary className="flex cursor-pointer list-none items-center justify-between gap-4 font-semibold text-on-surface">
                    {item.issue}
                    <span className="material-symbols-outlined text-on-surface-variant transition group-open:rotate-180">
                      expand_more
                    </span>
                  </summary>
                  <p className="mt-3 text-body-sm leading-relaxed text-on-surface-variant">
                    {item.fix}
                  </p>
                </details>
              ))}
            </div>
          </div>
        </section>
      </main>
    </DashboardLayout>
  );
}
