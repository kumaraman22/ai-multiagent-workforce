import Link from "next/link";
import React from "react";
import DashboardLayout from "@/components/DashboardLayout";
import {
  getConfiguredAIProvider,
  getDefaultAIModel,
  isGeminiConfigured,
} from "@/lib/ai/providers";
import { isOpenAIConfigured } from "@/lib/openai/client";
import { getSupabaseAdmin } from "@/lib/supabase/admin";
import { getCurrentUserWorkspace } from "@/lib/workspace/current";

export const dynamic = "force-dynamic";
export const revalidate = 0;

type UsageEvent = {
  provider: string | null;
  model: string | null;
  total_tokens: number | null;
  created_at: string;
};

type OptimizationData = {
  agents: number;
  files: number;
  indexedFiles: number;
  workflows: number;
  workflowRuns: number;
  failedWorkflowRuns: number;
  conversations: number;
  messages: number;
  usage: UsageEvent[];
};

function formatNumber(value: number) {
  return new Intl.NumberFormat("en").format(value);
}

function formatPercent(value: number) {
  return new Intl.NumberFormat("en", {
    maximumFractionDigits: 0,
    style: "percent",
  }).format(value);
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

async function loadOptimizationData(): Promise<OptimizationData | null> {
  const workspaceSync = await getCurrentUserWorkspace();

  if (workspaceSync.status !== "ready") {
    return null;
  }

  const clerkUserId = workspaceSync.profile.clerk_user_id;
  const workspaceId = workspaceSync.workspace.id;
  const supabase = getSupabaseAdmin();
  const sinceSevenDays = new Date();
  sinceSevenDays.setDate(sinceSevenDays.getDate() - 7);

  const [
    agents,
    files,
    indexedFiles,
    workflows,
    workflowRuns,
    failedWorkflowRuns,
    conversations,
    messages,
    usageResult,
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
    safeCount("support_conversations", clerkUserId, workspaceId),
    safeCount("support_messages", clerkUserId, workspaceId),
    supabase
      .from("usage_events")
      .select("provider, model, total_tokens, created_at")
      .eq("clerk_user_id", clerkUserId)
      .eq("workspace_id", workspaceId)
      .gte("created_at", sinceSevenDays.toISOString())
      .order("created_at", { ascending: false })
      .limit(100)
      .returns<UsageEvent[]>(),
  ]);

  return {
    agents,
    files,
    indexedFiles,
    workflows,
    workflowRuns,
    failedWorkflowRuns,
    conversations,
    messages,
    usage: usageResult.data || [],
  };
}

function getUsageByModel(events: UsageEvent[]) {
  const totals = new Map<string, number>();

  events.forEach((event) => {
    const model = event.model || "unknown";
    totals.set(model, (totals.get(model) || 0) + (event.total_tokens || 0));
  });

  return [...totals.entries()]
    .map(([model, tokens]) => ({ model, tokens }))
    .sort((a, b) => b.tokens - a.tokens)
    .slice(0, 4);
}

function MetricCard({
  icon,
  label,
  value,
  detail,
  tone = "primary",
}: {
  icon: string;
  label: string;
  value: string;
  detail: string;
  tone?: "primary" | "secondary" | "tertiary";
}) {
  const iconClass = {
    primary: "border-primary/25 bg-primary/10 text-primary",
    secondary: "border-secondary/25 bg-secondary/10 text-secondary",
    tertiary: "border-tertiary/25 bg-tertiary/10 text-tertiary",
  }[tone];

  return (
    <div className="rounded-2xl border border-white/10 bg-surface-container-low p-5">
      <div className="flex items-start justify-between gap-4">
        <div>
          <p className="text-label-caps uppercase text-on-surface-variant">{label}</p>
          <p className="mt-3 text-headline-sm font-bold text-on-surface">{value}</p>
          <p className="mt-2 text-body-sm text-on-surface-variant">{detail}</p>
        </div>
        <div className={`flex h-11 w-11 items-center justify-center rounded-xl border ${iconClass}`}>
          <span className="material-symbols-outlined">{icon}</span>
        </div>
      </div>
    </div>
  );
}

function ActionCard({
  icon,
  title,
  detail,
  href,
  active,
}: {
  icon: string;
  title: string;
  detail: string;
  href: string;
  active: boolean;
}) {
  return (
    <Link
      className={`block rounded-2xl border p-5 transition ${
        active
          ? "border-primary/30 bg-primary/10 hover:bg-primary/15"
          : "border-white/10 bg-white/[0.03] hover:bg-white/[0.06]"
      }`}
      href={href}
    >
      <div className="flex items-start gap-4">
        <span
          className={`material-symbols-outlined rounded-xl border p-2 ${
            active
              ? "border-primary/25 bg-primary/10 text-primary"
              : "border-white/10 bg-white/5 text-on-surface-variant"
          }`}
        >
          {icon}
        </span>
        <div>
          <h3 className="font-semibold text-on-surface">{title}</h3>
          <p className="mt-2 text-body-sm leading-relaxed text-on-surface-variant">{detail}</p>
        </div>
      </div>
    </Link>
  );
}

export default async function OptimizeNetworkPage() {
  const data = await loadOptimizationData();
  const provider = getConfiguredAIProvider();
  const defaultModel = getDefaultAIModel(provider);
  const indexedCoverage = data?.files ? data.indexedFiles / data.files : 0;
  const failureRate = data?.workflowRuns ? data.failedWorkflowRuns / data.workflowRuns : 0;
  const totalTokens = (data?.usage || []).reduce(
    (sum, event) => sum + (event.total_tokens || 0),
    0,
  );
  const usageByModel = getUsageByModel(data?.usage || []);
  const providerReady = isGeminiConfigured() || isOpenAIConfigured();
  const healthScore = Math.max(
    0,
    Math.round(
      100
        - (providerReady ? 0 : 25)
        - Math.min(failureRate * 45, 30)
        - (data?.files && indexedCoverage < 0.6 ? 15 : 0)
        - (!data?.workflows ? 10 : 0),
    ),
  );
  const runLabel = data?.workflowRuns
    ? `${formatNumber(data.workflowRuns)} runs, ${formatNumber(data.failedWorkflowRuns)} failed`
    : "No workflow runs yet";

  return (
    <DashboardLayout>
      <main className="mx-auto max-w-container-max space-y-8 overflow-x-hidden p-4 md:p-8">
        <header className="sticky top-0 z-40 -mx-4 border-b border-white/10 bg-background/80 px-4 py-4 backdrop-blur-xl md:-mx-8 md:px-8">
          <div className="flex flex-col gap-4 lg:flex-row lg:items-center lg:justify-between">
            <div>
              <p className="text-[10px] font-bold uppercase tracking-[0.18em] text-primary">
                AI Operations
              </p>
              <h1 className="font-headline-sm text-headline-sm tracking-tight text-on-surface">
                Network Optimization
              </h1>
              <p className="mt-2 max-w-3xl text-body-md text-on-surface-variant">
                This page is for practical optimization: provider readiness, workflow reliability,
                knowledge indexing, and model usage for the current workspace.
              </p>
            </div>
            <div className="flex flex-wrap gap-3">
              <Link
                className="inline-flex items-center gap-2 rounded-xl border border-white/10 px-4 py-2 text-body-sm font-bold text-on-surface transition hover:bg-white/5"
                href="/settings"
              >
                <span className="material-symbols-outlined text-[18px]">settings</span>
                Provider Settings
              </Link>
              <Link
                className="inline-flex items-center gap-2 rounded-xl bg-primary px-4 py-2 text-body-sm font-bold text-on-primary transition hover:brightness-110"
                href="/analytics"
              >
                <span className="material-symbols-outlined text-[18px]">analytics</span>
                View Analytics
              </Link>
            </div>
          </div>
        </header>

        <section className="grid grid-cols-1 gap-4 md:grid-cols-2 xl:grid-cols-4">
          <MetricCard
            detail={providerReady ? `Default route: ${defaultModel}` : "Generation will rely on local fallback."}
            icon="route"
            label="Provider route"
            tone={providerReady ? "primary" : "secondary"}
            value={provider}
          />
          <MetricCard
            detail="Based on provider, indexing, and workflow reliability."
            icon="health_and_safety"
            label="Health score"
            tone={healthScore >= 80 ? "primary" : "secondary"}
            value={`${healthScore}%`}
          />
          <MetricCard
            detail={`${formatNumber(data?.indexedFiles || 0)} indexed of ${formatNumber(data?.files || 0)} uploaded.`}
            icon="folder_search"
            label="Knowledge coverage"
            tone={indexedCoverage >= 0.6 ? "primary" : "tertiary"}
            value={formatPercent(indexedCoverage)}
          />
          <MetricCard
            detail={runLabel}
            icon="account_tree"
            label="Workflow reliability"
            tone={failureRate > 0 ? "secondary" : "primary"}
            value={data?.workflowRuns ? formatPercent(1 - failureRate) : "No data"}
          />
        </section>

        <section className="grid grid-cols-1 gap-6 xl:grid-cols-[1fr_0.9fr]">
          <div className="glass-card rounded-2xl p-6">
            <div className="flex flex-col gap-3 md:flex-row md:items-center md:justify-between">
              <div>
                <p className="text-label-caps uppercase text-primary">Recommended Actions</p>
                <h2 className="mt-2 text-headline-sm font-bold text-on-surface">
                  What to improve next
                </h2>
              </div>
              <span className="inline-flex w-fit items-center gap-2 rounded-full border border-white/10 bg-white/[0.03] px-3 py-1 text-[11px] font-bold uppercase tracking-wider text-on-surface-variant">
                Real workspace data
              </span>
            </div>

            <div className="mt-6 grid grid-cols-1 gap-4 md:grid-cols-2">
              <ActionCard
                active={!providerReady}
                detail={
                  providerReady
                    ? "Provider routing is configured. Keep Gemini/OpenAI fallback enabled for smoother generation."
                    : "Add or test Gemini/OpenAI keys so chat and workflows do not depend only on local fallback."
                }
                href="/settings"
                icon="network_check"
                title="Provider reliability"
              />
              <ActionCard
                active={Boolean(data?.files && indexedCoverage < 1)}
                detail={
                  data?.files
                    ? "Unindexed files reduce answer quality. Check file status and re-upload unsupported sources as text, DOCX, CSV, JSON, or PDF."
                    : "Upload company docs, product notes, FAQs, policies, or customer examples before relying on agent answers."
                }
                href="/files"
                icon="upload_file"
                title="Knowledge readiness"
              />
              <ActionCard
                active={failureRate > 0}
                detail={
                  failureRate > 0
                    ? "Some workflow runs failed. Open workflow history and tune the objective or provider mode."
                    : "Workflow runs are stable so far. Create more repeatable workflows for high-value tasks."
                }
                href="/workflows"
                icon="rule_settings"
                title="Workflow reliability"
              />
              <ActionCard
                active={!data?.agents}
                detail={
                  data?.agents
                    ? "Agents exist. Improve results by keeping each agent focused on one job with precise instructions."
                    : "Create a focused support, research, sales, or operations agent before scaling workflows."
                }
                href="/agents/new"
                icon="group_work"
                title="Agent focus"
              />
            </div>
          </div>

          <div className="glass-card rounded-2xl p-6">
            <p className="text-label-caps uppercase text-primary">Usage Shape</p>
            <h2 className="mt-2 text-headline-sm font-bold text-on-surface">
              Last 7 days
            </h2>
            <p className="mt-1 text-body-sm text-on-surface-variant">
              Use this to see whether generation load is concentrated on one model.
            </p>

            <div className="mt-6 space-y-5">
              {usageByModel.length === 0 ? (
                <div className="rounded-xl border border-white/10 bg-white/[0.03] p-4 text-body-sm text-on-surface-variant">
                  No model usage yet. Send chat messages or run workflows to populate this view.
                </div>
              ) : (
                usageByModel.map((item) => {
                  const width = totalTokens ? Math.max((item.tokens / totalTokens) * 100, 4) : 4;

                  return (
                    <div key={item.model}>
                      <div className="mb-2 flex items-center justify-between gap-3 text-body-sm">
                        <span className="truncate font-semibold text-on-surface">{item.model}</span>
                        <span className="text-primary">{formatNumber(item.tokens)} tokens</span>
                      </div>
                      <div className="h-2 overflow-hidden rounded-full bg-white/5">
                        <div
                          className="h-full rounded-full bg-primary"
                          style={{ width: `${width}%` }}
                        />
                      </div>
                    </div>
                  );
                })
              )}
            </div>

            <div className="mt-6 grid grid-cols-2 gap-3">
              <div className="rounded-xl border border-white/10 bg-white/[0.03] p-4">
                <p className="text-[10px] uppercase tracking-wider text-on-surface-variant">
                  Tokens
                </p>
                <p className="mt-2 text-headline-sm font-bold text-on-surface">
                  {formatNumber(totalTokens)}
                </p>
              </div>
              <div className="rounded-xl border border-white/10 bg-white/[0.03] p-4">
                <p className="text-[10px] uppercase tracking-wider text-on-surface-variant">
                  Events
                </p>
                <p className="mt-2 text-headline-sm font-bold text-on-surface">
                  {formatNumber(data?.usage.length || 0)}
                </p>
              </div>
            </div>
          </div>
        </section>

        <section className="grid grid-cols-1 gap-6 xl:grid-cols-3">
          <div className="rounded-2xl border border-white/10 bg-surface-container-low p-6">
            <p className="text-label-caps uppercase text-primary">Workload</p>
            <div className="mt-5 space-y-4">
              <div className="flex items-center justify-between">
                <span className="text-body-sm text-on-surface-variant">Agents</span>
                <span className="font-bold text-on-surface">{formatNumber(data?.agents || 0)}</span>
              </div>
              <div className="flex items-center justify-between">
                <span className="text-body-sm text-on-surface-variant">Conversations</span>
                <span className="font-bold text-on-surface">{formatNumber(data?.conversations || 0)}</span>
              </div>
              <div className="flex items-center justify-between">
                <span className="text-body-sm text-on-surface-variant">Messages</span>
                <span className="font-bold text-on-surface">{formatNumber(data?.messages || 0)}</span>
              </div>
            </div>
          </div>

          <div className="rounded-2xl border border-white/10 bg-surface-container-low p-6">
            <p className="text-label-caps uppercase text-primary">Provider Coverage</p>
            <div className="mt-5 space-y-4">
              <div className="flex items-center justify-between">
                <span className="text-body-sm text-on-surface-variant">Gemini</span>
                <span className={isGeminiConfigured() ? "font-bold text-primary" : "font-bold text-secondary"}>
                  {isGeminiConfigured() ? "Ready" : "Missing"}
                </span>
              </div>
              <div className="flex items-center justify-between">
                <span className="text-body-sm text-on-surface-variant">OpenAI</span>
                <span className={isOpenAIConfigured() ? "font-bold text-primary" : "font-bold text-secondary"}>
                  {isOpenAIConfigured() ? "Ready" : "Missing"}
                </span>
              </div>
              <div className="flex items-center justify-between">
                <span className="text-body-sm text-on-surface-variant">Local fallback</span>
                <span className="font-bold text-primary">Ready</span>
              </div>
            </div>
          </div>

          <div className="rounded-2xl border border-white/10 bg-surface-container-low p-6">
            <p className="text-label-caps uppercase text-primary">Use of this page</p>
            <p className="mt-4 text-body-sm leading-relaxed text-on-surface-variant">
              Use Network Optimization to decide where the product is weak before adding more
              features: provider fallback, file indexing, workflow reliability, and agent focus.
              It is an operations checkpoint, not a decorative network map.
            </p>
          </div>
        </section>
      </main>
    </DashboardLayout>
  );
}
