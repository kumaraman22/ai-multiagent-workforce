import Link from "next/link";
import React from "react";
import ActivityFeed from "@/components/ActivityFeed";
import DashboardLayout from "@/components/DashboardLayout";
import type { ActivityEvent } from "@/lib/activity/types";
import { getSupabaseAdmin } from "@/lib/supabase/admin";
import type { SupportAgent, SupportConversation } from "@/lib/support/types";
import { getCurrentUserWorkspace } from "@/lib/workspace/current";

export const dynamic = "force-dynamic";
export const revalidate = 0;

type UsageEvent = {
  id: string;
  model: string;
  input_tokens: number | null;
  output_tokens: number | null;
  total_tokens: number | null;
  created_at: string;
};

type DashboardMetrics = {
  agents: SupportAgent[];
  conversations: SupportConversation[];
  usageEvents: UsageEvent[];
  activityEvents: ActivityEvent[];
  conversationCount: number;
  messageCount: number;
};

function formatNumber(value: number) {
  return new Intl.NumberFormat("en").format(value);
}

function formatDateTime(value: string) {
  return new Intl.DateTimeFormat("en", {
    month: "short",
    day: "numeric",
    hour: "numeric",
    minute: "2-digit",
  }).format(new Date(value));
}

function formatDayLabel(date: Date) {
  return new Intl.DateTimeFormat("en", { weekday: "short" }).format(date).toUpperCase();
}

function getLastSevenDays() {
  return Array.from({ length: 7 }, (_, index) => {
    const date = new Date();
    date.setHours(0, 0, 0, 0);
    date.setDate(date.getDate() - (6 - index));
    return date;
  });
}

function getUsageByDay(events: UsageEvent[]) {
  const days = getLastSevenDays();

  return days.map((day) => {
    const nextDay = new Date(day);
    nextDay.setDate(day.getDate() + 1);

    const total = events
      .filter((event) => {
        const createdAt = new Date(event.created_at);
        return createdAt >= day && createdAt < nextDay;
      })
      .reduce((sum, event) => sum + (event.total_tokens || 0), 0);

    return {
      label: formatDayLabel(day),
      total,
    };
  });
}

function getUsageByModel(events: UsageEvent[]) {
  const usage = new Map<string, number>();

  events.forEach((event) => {
    usage.set(event.model, (usage.get(event.model) || 0) + (event.total_tokens || 0));
  });

  return [...usage.entries()]
    .map(([model, total]) => ({ model, total }))
    .sort((a, b) => b.total - a.total)
    .slice(0, 4);
}

function isMissingTable(error: unknown) {
  return Boolean(
    error &&
      typeof error === "object" &&
      "code" in error &&
      ((error as { code?: string }).code === "PGRST205" ||
        (error as { code?: string }).code === "42P01"),
  );
}

async function loadDashboardMetrics(
  clerkUserId: string,
  workspaceId: string,
): Promise<DashboardMetrics> {
  const supabase = getSupabaseAdmin();
  const sinceThirtyDays = new Date();
  sinceThirtyDays.setDate(sinceThirtyDays.getDate() - 30);

  const [
    agentsResult,
    conversationsResult,
    conversationCountResult,
    messageCountResult,
    usageResult,
    activityResult,
  ] = await Promise.all([
    supabase
      .from("support_agents")
      .select("*")
      .eq("clerk_user_id", clerkUserId)
      .eq("workspace_id", workspaceId)
      .order("created_at", { ascending: true })
      .returns<SupportAgent[]>(),
    supabase
      .from("support_conversations")
      .select("*")
      .eq("clerk_user_id", clerkUserId)
      .eq("workspace_id", workspaceId)
      .order("updated_at", { ascending: false })
      .limit(6)
      .returns<SupportConversation[]>(),
    supabase
      .from("support_conversations")
      .select("id", { count: "exact", head: true })
      .eq("clerk_user_id", clerkUserId)
      .eq("workspace_id", workspaceId),
    supabase
      .from("support_messages")
      .select("id", { count: "exact", head: true })
      .eq("clerk_user_id", clerkUserId)
      .eq("workspace_id", workspaceId),
    supabase
      .from("usage_events")
      .select("id, model, input_tokens, output_tokens, total_tokens, created_at")
      .eq("clerk_user_id", clerkUserId)
      .eq("workspace_id", workspaceId)
      .gte("created_at", sinceThirtyDays.toISOString())
      .order("created_at", { ascending: true })
      .returns<UsageEvent[]>(),
    supabase
      .from("activity_events")
      .select("*")
      .eq("clerk_user_id", clerkUserId)
      .eq("workspace_id", workspaceId)
      .order("created_at", { ascending: false })
      .limit(8)
      .returns<ActivityEvent[]>(),
  ]);

  const errors = [
    agentsResult.error,
    conversationsResult.error,
    conversationCountResult.error,
    messageCountResult.error,
    usageResult.error,
    isMissingTable(activityResult.error) ? null : activityResult.error,
  ].filter(Boolean);

  if (errors[0]) {
    throw errors[0];
  }

  return {
    agents: agentsResult.data || [],
    conversations: conversationsResult.data || [],
    usageEvents: usageResult.data || [],
    activityEvents: activityResult.error ? [] : activityResult.data || [],
    conversationCount: conversationCountResult.count || 0,
    messageCount: messageCountResult.count || 0,
  };
}

function MetricCard({
  icon,
  label,
  value,
  hint,
  tone = "primary",
}: {
  icon: string;
  label: string;
  value: string;
  hint: string;
  tone?: "primary" | "secondary" | "tertiary";
}) {
  const toneClass = {
    primary: "text-primary bg-primary/15 border-primary/20",
    secondary: "text-secondary bg-secondary/15 border-secondary/20",
    tertiary: "text-tertiary bg-tertiary/15 border-tertiary/20",
  }[tone];

  return (
    <div className="rounded-2xl border border-white/10 bg-surface-container-low p-5">
      <div className="flex items-start justify-between gap-4">
        <div>
          <p className="text-label-caps uppercase text-on-surface-variant">{label}</p>
          <p className="mt-3 text-display-sm font-bold text-on-surface">{value}</p>
          <p className="mt-2 text-body-sm text-on-surface-variant">{hint}</p>
        </div>
        <div className={`flex h-11 w-11 items-center justify-center rounded-xl border ${toneClass}`}>
          <span className="material-symbols-outlined">{icon}</span>
        </div>
      </div>
    </div>
  );
}

function WorkspaceStatusBanner({
  workspaceName,
  clerkUserId,
}: {
  workspaceName: string;
  clerkUserId: string;
}) {
  return (
    <div className="rounded-2xl border border-primary/20 bg-primary/10 px-5 py-4">
      <div className="flex flex-col gap-3 md:flex-row md:items-center md:justify-between">
        <div>
          <p className="text-label-caps uppercase tracking-[0.16em] text-primary">
            Live workspace
          </p>
          <h2 className="mt-1 text-headline-sm font-bold text-on-surface">
            {workspaceName}
          </h2>
          <p className="mt-1 text-body-sm text-on-surface-variant">
            Dashboard data is pulled from Supabase for owner{" "}
            <span className="font-mono text-on-surface">{clerkUserId}</span>.
          </p>
        </div>
        <Link
          className="inline-flex w-fit items-center gap-2 rounded-full border border-primary/25 bg-background/40 px-3 py-2 text-body-sm font-semibold text-primary transition hover:bg-primary/10"
          href="/workspace"
        >
          <span className="material-symbols-outlined text-[18px]">play_circle</span>
          Open workspace
        </Link>
      </div>
    </div>
  );
}

export default async function DashboardPage() {
  const workspaceSync = await getCurrentUserWorkspace();

  if (workspaceSync.status !== "ready") {
    return (
      <DashboardLayout>
        <div className="p-8 max-w-container-max mx-auto">
          <div className="rounded-2xl border border-secondary/30 bg-secondary/10 p-6">
            <p className="text-label-caps uppercase tracking-[0.16em] text-secondary">
              Dashboard setup pending
            </p>
            <h1 className="mt-2 text-headline-md font-bold text-on-surface">
              Supabase workspace sync is not ready
            </h1>
            <p className="mt-2 max-w-3xl text-body-md text-on-surface-variant">
              {workspaceSync.message}
            </p>
          </div>
        </div>
      </DashboardLayout>
    );
  }

  const metrics = await loadDashboardMetrics(
    workspaceSync.profile.clerk_user_id,
    workspaceSync.workspace.id,
  );
  const activeAgents = metrics.agents.filter((agent) => agent.status === "active");
  const openCases = metrics.conversations.filter((conversation) => conversation.status === "open");
  const totalTokens = metrics.usageEvents.reduce(
    (sum, event) => sum + (event.total_tokens || 0),
    0,
  );
  const inputTokens = metrics.usageEvents.reduce(
    (sum, event) => sum + (event.input_tokens || 0),
    0,
  );
  const outputTokens = metrics.usageEvents.reduce(
    (sum, event) => sum + (event.output_tokens || 0),
    0,
  );
  const usageByDay = getUsageByDay(metrics.usageEvents);
  const maxDailyUsage = Math.max(...usageByDay.map((day) => day.total), 1);
  const usageByModel = getUsageByModel(metrics.usageEvents);

  return (
    <DashboardLayout>
      <header className="sticky top-0 z-40 bg-background/80 backdrop-blur-xl border-b border-white/10 h-16 px-8 flex justify-between items-center w-full">
        <div>
          <p className="text-[10px] uppercase tracking-[0.18em] text-primary font-bold">
            Oryn Command Center
          </p>
          <h1 className="font-headline-sm text-headline-sm tracking-tight text-on-surface">
            Dashboard
          </h1>
        </div>
        <div className="flex items-center gap-3">
          <Link
            className="hidden sm:inline-flex items-center gap-2 rounded-lg border border-white/10 px-4 py-2 text-body-sm font-semibold text-on-surface-variant transition hover:bg-white/5 hover:text-on-surface"
            href="/agents/new"
          >
            <span className="material-symbols-outlined text-[18px]">add_circle</span>
            New Agent
          </Link>
          <Link
            className="inline-flex items-center gap-2 rounded-lg bg-primary px-4 py-2 text-body-sm font-bold text-on-primary shadow-[0_0_18px_rgba(192,193,255,0.22)] transition hover:brightness-110 active:scale-95"
            href="/workspace"
          >
            <span className="material-symbols-outlined text-[18px]">smart_toy</span>
            Workspace
          </Link>
        </div>
      </header>

      <main className="p-8 max-w-container-max mx-auto space-y-8">
        <WorkspaceStatusBanner
          workspaceName={workspaceSync.workspace.name}
          clerkUserId={workspaceSync.profile.clerk_user_id}
        />

        <section className="grid grid-cols-1 gap-4 md:grid-cols-2 xl:grid-cols-4">
          <MetricCard
            icon="group_work"
            label="Agents"
            value={formatNumber(metrics.agents.length)}
            hint={`${formatNumber(activeAgents.length)} active in this workspace`}
          />
          <MetricCard
            icon="forum"
            label="Support cases"
            value={formatNumber(metrics.conversationCount)}
            hint={`${formatNumber(openCases.length)} recent open cases`}
            tone="secondary"
          />
          <MetricCard
            icon="chat"
            label="Messages"
            value={formatNumber(metrics.messageCount)}
            hint="Saved user and assistant messages"
            tone="tertiary"
          />
          <MetricCard
            icon="token"
            label="30-day tokens"
            value={formatNumber(totalTokens)}
            hint={`${formatNumber(inputTokens)} in / ${formatNumber(outputTokens)} out`}
          />
        </section>

        <section className="grid grid-cols-12 gap-gutter">
          <div className="col-span-12 lg:col-span-8 glass-card rounded-2xl p-6">
            <div className="flex flex-col gap-3 md:flex-row md:items-center md:justify-between">
              <div>
                <h2 className="font-headline-sm text-headline-sm text-on-surface">
                  Token Activity
                </h2>
                <p className="text-body-sm text-on-surface-variant">
                  Updates as workspace conversations generate OpenAI usage events.
                </p>
              </div>
              <span className="inline-flex w-fit items-center gap-2 rounded-full bg-primary/10 px-3 py-1 text-[11px] font-bold uppercase tracking-wider text-primary">
                <span className="status-pulse"></span>
                Live from Supabase
              </span>
            </div>

            <div className="mt-8 flex h-64 items-end gap-3">
              {usageByDay.map((day) => {
                const height = Math.max((day.total / maxDailyUsage) * 100, day.total > 0 ? 8 : 2);

                return (
                  <div className="flex h-full flex-1 flex-col justify-end gap-3" key={day.label}>
                    <div className="relative flex flex-1 items-end rounded-xl bg-white/[0.03] px-2">
                      <div
                        className="w-full rounded-t-lg bg-gradient-to-t from-primary/80 to-secondary/80 shadow-[0_0_18px_rgba(192,193,255,0.18)] transition-all"
                        style={{ height: `${height}%` }}
                        title={`${day.label}: ${formatNumber(day.total)} tokens`}
                      />
                    </div>
                    <div className="text-center">
                      <p className="text-[10px] font-bold uppercase text-on-surface-variant">
                        {day.label}
                      </p>
                      <p className="mt-1 text-[10px] text-on-surface-variant/60">
                        {formatNumber(day.total)}
                      </p>
                    </div>
                  </div>
                );
              })}
            </div>
          </div>

          <div className="col-span-12 lg:col-span-4 glass-card rounded-2xl p-6">
            <h2 className="font-headline-sm text-headline-sm text-on-surface">
              Model Usage
            </h2>
            <p className="mt-1 text-body-sm text-on-surface-variant">
              30-day token usage by model.
            </p>
            <div className="mt-7 space-y-5">
              {usageByModel.length === 0 ? (
                <div className="rounded-xl border border-white/10 bg-white/5 p-4 text-body-sm text-on-surface-variant">
                  No usage yet. Send a message in the workspace to populate this panel.
                </div>
              ) : usageByModel.map((item) => {
                const percent = Math.max((item.total / totalTokens) * 100, 4);

                return (
                  <div key={item.model}>
                    <div className="mb-2 flex justify-between gap-3 text-body-sm">
                      <span className="truncate text-on-surface">{item.model}</span>
                      <span className="font-bold text-primary">{formatNumber(item.total)}</span>
                    </div>
                    <div className="h-2 overflow-hidden rounded-full bg-white/5">
                      <div className="h-full rounded-full bg-primary" style={{ width: `${percent}%` }} />
                    </div>
                  </div>
                );
              })}
            </div>
          </div>

          <div className="col-span-12 lg:col-span-5 glass-card rounded-2xl p-6">
            <div className="mb-6 flex items-center justify-between">
              <div>
                <h2 className="font-headline-sm text-headline-sm text-on-surface">
                  Active Agents
                </h2>
                <p className="text-body-sm text-on-surface-variant">
                  Pulled from `support_agents`.
                </p>
              </div>
              <Link className="text-body-sm font-bold text-primary hover:text-primary-fixed" href="/agents">
                Manage
              </Link>
            </div>
            <div className="space-y-3">
              {metrics.agents.length === 0 ? (
                <Link
                  className="flex items-center gap-3 rounded-xl border-2 border-dashed border-white/10 p-4 text-on-surface-variant transition hover:border-primary/40 hover:text-on-surface"
                  href="/agents/new"
                >
                  <span className="material-symbols-outlined text-primary">add_circle</span>
                  Create your first workspace agent
                </Link>
              ) : metrics.agents.slice(0, 5).map((agent) => (
                <div className="flex items-center justify-between gap-4 rounded-xl border border-white/5 bg-white/5 p-4" key={agent.id}>
                  <div className="min-w-0">
                    <p className="truncate text-body-md font-bold text-on-surface">{agent.name}</p>
                    <p className="truncate text-body-sm text-on-surface-variant">{agent.role}</p>
                  </div>
                  <span className={`shrink-0 rounded-full px-2 py-1 text-[10px] font-bold uppercase ${
                    agent.status === "active"
                      ? "bg-primary/10 text-primary"
                      : "bg-white/5 text-on-surface-variant"
                  }`}>
                    {agent.status}
                  </span>
                </div>
              ))}
            </div>
          </div>

          <div className="col-span-12 lg:col-span-7 glass-card rounded-2xl p-0 overflow-hidden">
            <div className="border-b border-white/5 p-6 flex items-center justify-between">
              <div>
                <h2 className="font-headline-sm text-headline-sm text-on-surface">
                  Recent Support Cases
                </h2>
                <p className="text-body-sm text-on-surface-variant">
                  Created by the real workspace chat flow.
                </p>
              </div>
              <Link className="text-body-sm font-bold text-primary hover:text-primary-fixed" href="/workspace">
                Open
              </Link>
            </div>
            <div className="overflow-x-auto">
              <table className="w-full text-left">
                <thead>
                  <tr className="border-b border-white/5 text-label-caps uppercase text-on-surface-variant">
                    <th className="px-6 py-4 font-semibold">Case</th>
                    <th className="px-6 py-4 font-semibold">Customer</th>
                    <th className="px-6 py-4 font-semibold">Status</th>
                    <th className="px-6 py-4 text-right font-semibold">Updated</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-white/5">
                  {metrics.conversations.length === 0 ? (
                    <tr>
                      <td className="px-6 py-8 text-body-sm text-on-surface-variant" colSpan={4}>
                        No support cases yet. Open the workspace and send the first message.
                      </td>
                    </tr>
                  ) : metrics.conversations.map((conversation) => (
                    <tr className="transition hover:bg-white/[0.02]" key={conversation.id}>
                      <td className="px-6 py-5">
                        <p className="max-w-[280px] truncate text-body-md font-semibold text-on-surface">
                          {conversation.title}
                        </p>
                      </td>
                      <td className="px-6 py-5 text-body-sm text-on-surface-variant">
                        {conversation.customer_email || conversation.customer_name || "Workspace user"}
                      </td>
                      <td className="px-6 py-5">
                        <span className="inline-flex items-center gap-1.5 rounded-full bg-primary/10 px-2 py-0.5 text-xs font-bold uppercase tracking-wider text-primary">
                          <span className="h-1.5 w-1.5 rounded-full bg-primary" />
                          {conversation.status}
                        </span>
                      </td>
                      <td className="px-6 py-5 text-right text-body-sm text-on-surface-variant">
                        {formatDateTime(conversation.updated_at)}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </div>

          <div className="col-span-12 glass-card rounded-2xl p-0 overflow-hidden">
            <div className="border-b border-white/5 p-6 flex items-center justify-between">
              <div>
                <h2 className="font-headline-sm text-headline-sm text-on-surface">
                  Workspace Activity
                </h2>
                <p className="text-body-sm text-on-surface-variant">
                  Files, agents, chats, and workflow runs recorded as real activity events.
                </p>
              </div>
              <Link className="text-body-sm font-bold text-primary hover:text-primary-fixed" href="/workflows">
                Workflows
              </Link>
            </div>
            <ActivityFeed
              emptyText="No activity yet. Upload a file, create an agent, or run a workflow."
              events={metrics.activityEvents}
            />
          </div>
        </section>
      </main>
    </DashboardLayout>
  );
}
