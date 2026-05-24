import Link from "next/link";
import React from "react";
import DashboardLayout from "@/components/DashboardLayout";
import { getSupabaseAdmin } from "@/lib/supabase/admin";
import type { SupportAgent, SupportConversation } from "@/lib/support/types";
import { getCurrentUserWorkspace } from "@/lib/workspace/current";

export const dynamic = "force-dynamic";
export const revalidate = 0;

type UsageEvent = {
  id: string;
  agent_id: string | null;
  conversation_id: string | null;
  workflow_id: string | null;
  workflow_run_id: string | null;
  provider: string;
  model: string;
  input_tokens: number | null;
  output_tokens: number | null;
  total_tokens: number | null;
  created_at: string;
  workflows?: {
    name: string;
  } | null;
};

type MessageEvent = {
  id: string;
  role: string;
  total_tokens: number | null;
  created_at: string;
};

type AnalyticsData = {
  agents: SupportAgent[];
  conversations: SupportConversation[];
  recentUsage: UsageEvent[];
  messages: MessageEvent[];
  conversationCount: number;
  messageCount: number;
};

const MODEL_PRICING_PER_1M: Record<string, { input: number; output: number }> = {
  "local-knowledge": { input: 0, output: 0 },
  "gpt-4.1": { input: 2, output: 8 },
  "gpt-4.1-mini": { input: 0.4, output: 1.6 },
  "gpt-4o": { input: 2.5, output: 10 },
  "gpt-4o-mini": { input: 0.15, output: 0.6 },
};

function formatNumber(value: number) {
  return new Intl.NumberFormat("en").format(Math.round(value));
}

function formatCurrency(value: number) {
  return new Intl.NumberFormat("en", {
    style: "currency",
    currency: "USD",
    maximumFractionDigits: value < 1 ? 4 : 2,
  }).format(value);
}

function formatDate(value: string) {
  return new Intl.DateTimeFormat("en", {
    month: "short",
    day: "numeric",
    hour: "numeric",
    minute: "2-digit",
  }).format(new Date(value));
}

function getLastDays(count: number) {
  return Array.from({ length: count }, (_, index) => {
    const date = new Date();
    date.setHours(0, 0, 0, 0);
    date.setDate(date.getDate() - (count - 1 - index));
    return date;
  });
}

function dayLabel(date: Date) {
  return new Intl.DateTimeFormat("en", { weekday: "short" }).format(date).toUpperCase();
}

function getUsageCost(event: UsageEvent) {
  const pricing = MODEL_PRICING_PER_1M[event.model] || MODEL_PRICING_PER_1M["gpt-4.1-mini"];
  const inputCost = ((event.input_tokens || 0) / 1_000_000) * pricing.input;
  const outputCost = ((event.output_tokens || 0) / 1_000_000) * pricing.output;
  return inputCost + outputCost;
}

function groupUsageByModel(events: UsageEvent[]) {
  const models = new Map<string, { input: number; output: number; total: number; cost: number }>();

  events.forEach((event) => {
    const current = models.get(event.model) || { input: 0, output: 0, total: 0, cost: 0 };
    current.input += event.input_tokens || 0;
    current.output += event.output_tokens || 0;
    current.total += event.total_tokens || 0;
    current.cost += getUsageCost(event);
    models.set(event.model, current);
  });

  return [...models.entries()]
    .map(([model, data]) => ({ model, ...data }))
    .sort((a, b) => b.total - a.total);
}

function getDailyUsage(events: UsageEvent[]) {
  return getLastDays(7).map((day) => {
    const nextDay = new Date(day);
    nextDay.setDate(day.getDate() + 1);
    const dayEvents = events.filter((event) => {
      const createdAt = new Date(event.created_at);
      return createdAt >= day && createdAt < nextDay;
    });

    return {
      label: dayLabel(day),
      tokens: dayEvents.reduce((sum, event) => sum + (event.total_tokens || 0), 0),
      runs: dayEvents.length,
      cost: dayEvents.reduce((sum, event) => sum + getUsageCost(event), 0),
    };
  });
}

function getAgentAnalytics(agents: SupportAgent[], conversations: SupportConversation[], usage: UsageEvent[]) {
  return agents.map((agent) => {
    const agentConversations = conversations.filter((conversation) => conversation.agent_id === agent.id);
    const agentUsage = usage.filter((event) => event.agent_id === agent.id);
    const tokens = agentUsage.reduce((sum, event) => sum + (event.total_tokens || 0), 0);
    const cost = agentUsage.reduce((sum, event) => sum + getUsageCost(event), 0);

    return {
      ...agent,
      cases: agentConversations.length,
      runs: agentUsage.length,
      tokens,
      cost,
    };
  }).sort((a, b) => b.tokens - a.tokens);
}

async function loadAnalyticsData(clerkUserId: string, workspaceId: string): Promise<AnalyticsData> {
  const supabase = getSupabaseAdmin();
  const sinceThirtyDays = new Date();
  sinceThirtyDays.setDate(sinceThirtyDays.getDate() - 30);

  const [
    agentsResult,
    conversationsResult,
    usageResult,
    messagesResult,
    conversationCountResult,
    messageCountResult,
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
      .limit(100)
      .returns<SupportConversation[]>(),
    supabase
      .from("usage_events")
      .select("id, agent_id, conversation_id, workflow_id, workflow_run_id, provider, model, input_tokens, output_tokens, total_tokens, created_at, workflows(name)")
      .eq("clerk_user_id", clerkUserId)
      .eq("workspace_id", workspaceId)
      .gte("created_at", sinceThirtyDays.toISOString())
      .order("created_at", { ascending: false })
      .limit(250)
      .returns<UsageEvent[]>(),
    supabase
      .from("support_messages")
      .select("id, role, total_tokens, created_at")
      .eq("clerk_user_id", clerkUserId)
      .eq("workspace_id", workspaceId)
      .gte("created_at", sinceThirtyDays.toISOString())
      .order("created_at", { ascending: false })
      .limit(250)
      .returns<MessageEvent[]>(),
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
  ]);

  const errors = [
    agentsResult.error,
    conversationsResult.error,
    usageResult.error,
    messagesResult.error,
    conversationCountResult.error,
    messageCountResult.error,
  ].filter(Boolean);

  if (errors[0]) {
    throw errors[0];
  }

  return {
    agents: agentsResult.data || [],
    conversations: conversationsResult.data || [],
    recentUsage: usageResult.data || [],
    messages: messagesResult.data || [],
    conversationCount: conversationCountResult.count || 0,
    messageCount: messageCountResult.count || 0,
  };
}

function StatCard({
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
  const classes = {
    primary: "bg-primary/15 text-primary border-primary/25",
    secondary: "bg-secondary/15 text-secondary border-secondary/25",
    tertiary: "bg-tertiary/15 text-tertiary border-tertiary/25",
  }[tone];

  return (
    <div className="rounded-2xl border border-white/10 bg-surface-container-low p-5">
      <div className="flex items-start justify-between gap-4">
        <div>
          <p className="text-label-caps uppercase text-on-surface-variant">{label}</p>
          <p className="mt-3 text-display-sm font-bold text-on-surface">{value}</p>
          <p className="mt-2 text-body-sm text-on-surface-variant">{detail}</p>
        </div>
        <div className={`flex h-11 w-11 items-center justify-center rounded-xl border ${classes}`}>
          <span className="material-symbols-outlined">{icon}</span>
        </div>
      </div>
    </div>
  );
}

export default async function AnalyticsPage() {
  const workspaceSync = await getCurrentUserWorkspace();

  if (workspaceSync.status !== "ready") {
    return (
      <DashboardLayout>
        <main className="p-8 max-w-container-max mx-auto">
          <div className="rounded-2xl border border-secondary/30 bg-secondary/10 p-6">
            <p className="text-label-caps uppercase tracking-[0.16em] text-secondary">
              Analytics unavailable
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

  const analytics = await loadAnalyticsData(
    workspaceSync.profile.clerk_user_id,
    workspaceSync.workspace.id,
  );
  const totalTokens = analytics.recentUsage.reduce((sum, event) => sum + (event.total_tokens || 0), 0);
  const inputTokens = analytics.recentUsage.reduce((sum, event) => sum + (event.input_tokens || 0), 0);
  const outputTokens = analytics.recentUsage.reduce((sum, event) => sum + (event.output_tokens || 0), 0);
  const totalCost = analytics.recentUsage.reduce((sum, event) => sum + getUsageCost(event), 0);
  const assistantMessages = analytics.messages.filter((message) => message.role === "assistant").length;
  const openCases = analytics.conversations.filter((conversation) => conversation.status === "open").length;
  const dailyUsage = getDailyUsage(analytics.recentUsage);
  const maxDailyTokens = Math.max(...dailyUsage.map((day) => day.tokens), 1);
  const modelUsage = groupUsageByModel(analytics.recentUsage);
  const agentAnalytics = getAgentAnalytics(
    analytics.agents,
    analytics.conversations,
    analytics.recentUsage,
  );

  return (
    <DashboardLayout>
      <main className="p-4 md:p-8 max-w-container-max mx-auto space-y-8 overflow-x-hidden">
        <header className="sticky top-0 z-40 -mx-4 md:-mx-8 border-b border-white/10 bg-background/80 px-4 md:px-8 py-4 backdrop-blur-xl">
          <div className="flex flex-col gap-3 md:flex-row md:items-center md:justify-between">
            <div>
              <p className="text-[10px] uppercase tracking-[0.18em] text-primary font-bold">
                Live Analytics
              </p>
              <h1 className="font-headline-sm text-headline-sm tracking-tight text-on-surface">
                {workspaceSync.workspace.name}
              </h1>
            </div>
            <div className="flex flex-wrap gap-3">
              <Link
                className="inline-flex items-center gap-2 rounded-lg border border-white/10 px-4 py-2 text-body-sm font-semibold text-on-surface-variant transition hover:bg-white/5 hover:text-on-surface"
                href="/dashboard"
              >
                <span className="material-symbols-outlined text-[18px]">dashboard</span>
                Dashboard
              </Link>
              <Link
                className="inline-flex items-center gap-2 rounded-lg bg-primary px-4 py-2 text-body-sm font-bold text-on-primary transition hover:brightness-110"
                href="/workspace"
              >
                <span className="material-symbols-outlined text-[18px]">smart_toy</span>
                Generate Activity
              </Link>
            </div>
          </div>
        </header>

        <section className="grid grid-cols-1 gap-4 md:grid-cols-2 xl:grid-cols-4">
          <StatCard
            icon="token"
            label="30-day tokens"
            value={formatNumber(totalTokens)}
            detail={`${formatNumber(inputTokens)} input / ${formatNumber(outputTokens)} output`}
          />
          <StatCard
            icon="payments"
            label="Estimated AI cost"
            value={formatCurrency(totalCost)}
            detail="Estimated from model token pricing"
            tone="tertiary"
          />
          <StatCard
            icon="forum"
            label="Cases"
            value={formatNumber(analytics.conversationCount)}
            detail={`${formatNumber(openCases)} currently open`}
            tone="secondary"
          />
          <StatCard
            icon="mark_chat_read"
            label="Assistant replies"
            value={formatNumber(assistantMessages)}
            detail={`${formatNumber(analytics.messageCount)} total saved messages`}
          />
        </section>

        <section className="grid grid-cols-1 gap-6 xl:grid-cols-[1.4fr_0.9fr]">
          <div className="glass-card rounded-2xl p-6">
            <div className="flex flex-col gap-3 md:flex-row md:items-center md:justify-between">
              <div>
                <h2 className="font-headline-sm text-headline-sm tracking-tight text-on-surface">
                  Token Activity
                </h2>
                <p className="text-body-sm text-on-surface-variant">
                  Automatically changes when workspace conversations create usage events.
                </p>
              </div>
              <span className="inline-flex w-fit items-center gap-2 rounded-full bg-primary/10 px-3 py-1 text-[11px] font-bold uppercase tracking-wider text-primary">
                <span className="status-pulse"></span>
                Last 7 days
              </span>
            </div>

            <div className="mt-8 flex h-[260px] items-end gap-3">
              {dailyUsage.map((day) => {
                const height = Math.max((day.tokens / maxDailyTokens) * 100, day.tokens > 0 ? 8 : 2);

                return (
                  <div className="flex h-full flex-1 flex-col justify-end gap-3" key={day.label}>
                    <div className="relative flex flex-1 items-end rounded-xl bg-white/[0.03] px-2">
                      <div
                        className="w-full rounded-t-lg bg-gradient-to-t from-primary/80 to-secondary/80 shadow-[0_0_18px_rgba(192,193,255,0.18)]"
                        style={{ height: `${height}%` }}
                        title={`${day.label}: ${formatNumber(day.tokens)} tokens`}
                      />
                    </div>
                    <div className="text-center">
                      <p className="text-[10px] font-bold uppercase text-on-surface-variant">
                        {day.label}
                      </p>
                      <p className="mt-1 text-[10px] text-on-surface-variant/60">
                        {formatNumber(day.runs)} runs
                      </p>
                    </div>
                  </div>
                );
              })}
            </div>
          </div>

          <div className="glass-card rounded-2xl p-6">
            <h2 className="font-headline-sm text-headline-sm tracking-tight text-on-surface">
              Model Spend
            </h2>
            <p className="mt-1 text-body-sm text-on-surface-variant">
              Tokens and estimated cost by model.
            </p>
            <div className="mt-7 space-y-5">
              {modelUsage.length === 0 ? (
                <div className="rounded-xl border border-white/10 bg-white/5 p-4 text-body-sm text-on-surface-variant">
                  No model usage yet. Send a workspace chat message to populate analytics.
                </div>
              ) : modelUsage.map((item) => {
                const percent = Math.max((item.total / totalTokens) * 100, 4);

                return (
                  <div key={item.model}>
                    <div className="mb-2 flex items-center justify-between gap-3 text-body-sm">
                      <span className="truncate font-semibold text-on-surface">{item.model}</span>
                      <span className="text-primary">{formatCurrency(item.cost)}</span>
                    </div>
                    <div className="h-2 overflow-hidden rounded-full bg-white/5">
                      <div className="h-full rounded-full bg-primary" style={{ width: `${percent}%` }} />
                    </div>
                    <div className="mt-1 flex justify-between text-[10px] text-on-surface-variant">
                      <span>{formatNumber(item.total)} tokens</span>
                      <span>{formatNumber(item.input)} in / {formatNumber(item.output)} out</span>
                    </div>
                  </div>
                );
              })}
            </div>
          </div>
        </section>

        <section className="grid grid-cols-1 gap-6 xl:grid-cols-[1fr_1fr]">
          <div className="glass-card rounded-2xl p-0 overflow-hidden">
            <div className="border-b border-white/5 p-6">
              <h2 className="font-headline-sm text-headline-sm tracking-tight text-on-surface">
                Agent Performance
              </h2>
              <p className="text-body-sm text-on-surface-variant">
                Workload based on real cases and usage events.
              </p>
            </div>
            <div className="overflow-x-auto">
              <table className="w-full text-left">
                <thead className="border-b border-white/5 text-label-caps uppercase text-on-surface-variant">
                  <tr>
                    <th className="px-6 py-4 font-semibold">Agent</th>
                    <th className="px-6 py-4 font-semibold">Runs</th>
                    <th className="px-6 py-4 font-semibold">Tokens</th>
                    <th className="px-6 py-4 text-right font-semibold">Cost</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-white/5">
                  {agentAnalytics.length === 0 ? (
                    <tr>
                      <td className="px-6 py-8 text-body-sm text-on-surface-variant" colSpan={4}>
                        Create an agent and send a workspace message to see agent performance.
                      </td>
                    </tr>
                  ) : agentAnalytics.map((agent) => (
                    <tr className="transition hover:bg-white/[0.02]" key={agent.id}>
                      <td className="px-6 py-4">
                        <p className="font-semibold text-on-surface">{agent.name}</p>
                        <p className="text-[11px] text-on-surface-variant">{agent.role}</p>
                      </td>
                      <td className="px-6 py-4 text-body-sm text-on-surface">{formatNumber(agent.runs)}</td>
                      <td className="px-6 py-4 text-body-sm text-on-surface">{formatNumber(agent.tokens)}</td>
                      <td className="px-6 py-4 text-right text-body-sm text-primary">{formatCurrency(agent.cost)}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </div>

          <div className="glass-card rounded-2xl p-0 overflow-hidden">
            <div className="border-b border-white/5 p-6">
              <h2 className="font-headline-sm text-headline-sm tracking-tight text-on-surface">
                Recent AI Runs
              </h2>
              <p className="text-body-sm text-on-surface-variant">
                Created when OpenAI responses are saved.
              </p>
            </div>
            <div className="divide-y divide-white/5">
              {analytics.recentUsage.length === 0 ? (
                <div className="p-6 text-body-sm text-on-surface-variant">
                  No runs recorded yet.
                </div>
              ) : analytics.recentUsage.slice(0, 8).map((event) => {
                const agent = analytics.agents.find((item) => item.id === event.agent_id);
                const workflowName = event.workflows?.name || (event.workflow_id ? "Workflow run" : null);

                return (
                  <div className="flex items-center justify-between gap-4 p-5 transition hover:bg-white/[0.02]" key={event.id}>
                    <div className="min-w-0">
                      <p className="truncate font-semibold text-on-surface">
                        {agent?.name || workflowName || "Workspace AI run"}
                      </p>
                      <p className="text-[11px] text-on-surface-variant">
                        {event.workflow_id ? "Workflow" : "Agent"} · {event.model} · {formatDate(event.created_at)}
                      </p>
                    </div>
                    <div className="text-right">
                      <p className="text-body-sm font-bold text-primary">{formatNumber(event.total_tokens || 0)}</p>
                      <p className="text-[11px] text-on-surface-variant">{formatCurrency(getUsageCost(event))}</p>
                    </div>
                  </div>
                );
              })}
            </div>
          </div>
        </section>

        <section className="glass-card rounded-2xl p-0 overflow-hidden">
          <div className="border-b border-white/5 p-6 flex items-center justify-between gap-4">
            <div>
              <h2 className="font-headline-sm text-headline-sm tracking-tight text-on-surface">
                Conversation Operations
              </h2>
              <p className="text-body-sm text-on-surface-variant">
                Latest real support cases from the current workspace.
              </p>
            </div>
            <Link className="text-body-sm font-bold text-primary hover:text-primary-fixed" href="/workspace">
              Open workspace
            </Link>
          </div>
          <div className="overflow-x-auto">
            <table className="w-full min-w-[760px] text-left">
              <thead className="border-b border-white/5 text-label-caps uppercase text-on-surface-variant">
                <tr>
                  <th className="px-6 py-4 font-semibold">Case</th>
                  <th className="px-6 py-4 font-semibold">Agent</th>
                  <th className="px-6 py-4 font-semibold">Customer</th>
                  <th className="px-6 py-4 font-semibold">Status</th>
                  <th className="px-6 py-4 text-right font-semibold">Updated</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-white/5">
                {analytics.conversations.length === 0 ? (
                  <tr>
                    <td className="px-6 py-8 text-body-sm text-on-surface-variant" colSpan={5}>
                      No conversations yet. The table fills as soon as workspace chat creates support cases.
                    </td>
                  </tr>
                ) : analytics.conversations.slice(0, 10).map((conversation) => {
                  const agent = analytics.agents.find((item) => item.id === conversation.agent_id);

                  return (
                    <tr className="transition hover:bg-white/[0.02]" key={conversation.id}>
                      <td className="px-6 py-4">
                        <p className="max-w-[260px] truncate font-semibold text-on-surface">{conversation.title}</p>
                      </td>
                      <td className="px-6 py-4 text-body-sm text-on-surface-variant">
                        {agent?.name || "Default agent"}
                      </td>
                      <td className="px-6 py-4 text-body-sm text-on-surface-variant">
                        {conversation.customer_email || conversation.customer_name || "Workspace user"}
                      </td>
                      <td className="px-6 py-4">
                        <span className="inline-flex items-center gap-1.5 rounded-full bg-primary/10 px-2 py-0.5 text-xs font-bold uppercase tracking-wider text-primary">
                          <span className="h-1.5 w-1.5 rounded-full bg-primary" />
                          {conversation.status}
                        </span>
                      </td>
                      <td className="px-6 py-4 text-right text-body-sm text-on-surface-variant">
                        {formatDate(conversation.updated_at)}
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        </section>
      </main>
    </DashboardLayout>
  );
}
