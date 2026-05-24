import Link from "next/link";
import React from "react";
import DashboardLayout from "@/components/DashboardLayout";
import { getSupabaseAdmin } from "@/lib/supabase/admin";
import type { SupportAgent } from "@/lib/support/types";
import { getCurrentUserWorkspace } from "@/lib/workspace/current";

function formatDate(value: string) {
  return new Intl.DateTimeFormat("en", {
    month: "short",
    day: "numeric",
    hour: "numeric",
    minute: "2-digit",
  }).format(new Date(value));
}

function getAgentTone(index: number) {
  const tones = [
    {
      icon: "support_agent",
      ring: "border-primary/40",
      bg: "bg-primary/15",
      text: "text-primary",
    },
    {
      icon: "psychology",
      ring: "border-secondary/40",
      bg: "bg-secondary/15",
      text: "text-secondary",
    },
    {
      icon: "query_stats",
      ring: "border-tertiary/40",
      bg: "bg-tertiary/15",
      text: "text-tertiary",
    },
  ];

  return tones[index % tones.length];
}

export default async function AgentsPage() {
  const workspaceSync = await getCurrentUserWorkspace();

  if (workspaceSync.status !== "ready") {
    return (
      <DashboardLayout>
        <div className="p-8 max-w-container-max mx-auto">
          <div className="rounded-2xl border border-secondary/30 bg-secondary/10 p-6">
            <p className="text-label-caps uppercase tracking-[0.16em] text-secondary">
              Agents unavailable
            </p>
            <h1 className="mt-2 text-headline-md font-bold text-on-surface">
              Finish Supabase setup
            </h1>
            <p className="mt-2 max-w-2xl text-body-md text-on-surface-variant">
              {workspaceSync.message}
            </p>
          </div>
        </div>
      </DashboardLayout>
    );
  }

  const supabase = getSupabaseAdmin();
  const { data: agents, error } = await supabase
    .from("support_agents")
    .select("*")
    .eq("clerk_user_id", workspaceSync.profile.clerk_user_id)
    .eq("workspace_id", workspaceSync.workspace.id)
    .order("created_at", { ascending: true })
    .returns<SupportAgent[]>();

  if (error) {
    throw error;
  }

  const activeAgents = (agents || []).filter((agent) => agent.status === "active").length;
  const averageToolAccess = agents?.length
    ? Math.round(
        agents.reduce((sum, agent) => sum + (agent.tool_permissions?.length || 0), 0) / agents.length,
      )
    : 0;

  return (
    <DashboardLayout>
      <header className="sticky top-0 z-40 bg-background/80 backdrop-blur-xl border-b border-white/10 h-16 px-8 flex justify-between items-center w-full">
        <div>
          <p className="text-[10px] uppercase tracking-[0.18em] text-primary font-bold">
            {workspaceSync.workspace.name}
          </p>
          <h1 className="font-headline-sm text-headline-sm tracking-tight text-on-surface">
            Agents
          </h1>
        </div>
        <div className="flex items-center gap-3">
          <Link
            className="inline-flex items-center gap-2 rounded-lg border border-white/10 px-4 py-2 text-body-sm font-semibold text-on-surface-variant transition hover:bg-white/5 hover:text-on-surface"
            href="/agents/run"
          >
            <span className="material-symbols-outlined text-[19px]">play_circle</span>
            Run Task
          </Link>
          <Link
            className="inline-flex items-center gap-2 rounded-lg bg-primary px-4 py-2 text-body-sm font-bold text-on-primary shadow-[0_0_18px_rgba(192,193,255,0.24)] transition hover:brightness-110 active:scale-95"
            href="/agents/new"
          >
            <span className="material-symbols-outlined text-[19px]">add_circle</span>
            Create Agent
          </Link>
        </div>
      </header>

      <div className="p-8 max-w-container-max mx-auto space-y-8">
        <section className="grid grid-cols-1 gap-4 md:grid-cols-3">
          <div className="rounded-2xl border border-white/10 bg-surface-container-low p-5">
            <p className="text-label-caps uppercase text-on-surface-variant">Total agents</p>
            <p className="mt-2 text-display-sm font-bold text-on-surface">{agents?.length || 0}</p>
          </div>
          <div className="rounded-2xl border border-white/10 bg-surface-container-low p-5">
            <p className="text-label-caps uppercase text-on-surface-variant">Active</p>
            <p className="mt-2 text-display-sm font-bold text-primary">{activeAgents}</p>
          </div>
          <div className="rounded-2xl border border-white/10 bg-surface-container-low p-5">
            <p className="text-label-caps uppercase text-on-surface-variant">Tool policy</p>
            <p className="mt-2 text-display-sm font-bold text-secondary">{averageToolAccess}</p>
            <p className="mt-1 text-body-sm text-on-surface-variant">
              Avg tools per agent
            </p>
          </div>
        </section>

        {!agents?.length ? (
          <section className="rounded-2xl border-2 border-dashed border-white/10 bg-white/[0.02] p-10 text-center">
            <div className="mx-auto mb-4 flex h-14 w-14 items-center justify-center rounded-2xl bg-primary/15 text-primary">
              <span className="material-symbols-outlined text-[30px]">smart_toy</span>
            </div>
            <h2 className="text-headline-sm font-bold text-on-surface">
              Create your first real agent
            </h2>
            <p className="mx-auto mt-2 max-w-xl text-body-md text-on-surface-variant">
              Agents created here are saved in Supabase under this workspace and can power the workspace chat flow.
            </p>
            <Link
              className="mt-6 inline-flex items-center gap-2 rounded-xl bg-primary px-5 py-3 text-body-md font-bold text-on-primary transition hover:brightness-110"
              href="/agents/new"
            >
              Initialize Agent
              <span className="material-symbols-outlined text-[18px]">arrow_forward</span>
            </Link>
          </section>
        ) : (
          <section className="grid grid-cols-1 gap-6 md:grid-cols-2 xl:grid-cols-3">
            {agents.map((agent, index) => {
              const tone = getAgentTone(index);
              const isActive = agent.status === "active";

              return (
                <article
                  className="glass-card rounded-2xl p-6 transition-all duration-300 hover:-translate-y-1"
                  key={agent.id}
                >
                  <div className="flex items-start justify-between gap-4">
                    <div className={`flex h-14 w-14 items-center justify-center rounded-2xl border ${tone.ring} ${tone.bg}`}>
                      <span className={`material-symbols-outlined text-[30px] ${tone.text}`}>
                        {tone.icon}
                      </span>
                    </div>
                    <span
                      className={`rounded-full border px-3 py-1 text-[10px] font-bold uppercase tracking-wider ${
                        isActive
                          ? "border-primary/30 bg-primary/10 text-primary"
                          : "border-white/10 bg-white/5 text-on-surface-variant"
                      }`}
                    >
                      {agent.status}
                    </span>
                  </div>

                  <div className="mt-6">
                    <h2 className="text-headline-sm font-bold text-on-surface">
                      {agent.name}
                    </h2>
                    <p className="mt-1 text-body-sm text-primary">{agent.role}</p>
                    <p className="mt-4 line-clamp-4 min-h-[88px] text-body-sm leading-relaxed text-on-surface-variant">
                      {agent.instructions}
                    </p>
                  </div>

                  <div className="mt-6 grid grid-cols-2 gap-3">
                    <div className="rounded-xl border border-white/5 bg-white/5 p-3">
                      <p className="text-[10px] uppercase tracking-wider text-on-surface-variant">
                        Model
                      </p>
                      <p className="mt-1 truncate text-body-sm font-semibold text-on-surface">
                        {agent.model}
                      </p>
                    </div>
                    <div className="rounded-xl border border-white/5 bg-white/5 p-3">
                      <p className="text-[10px] uppercase tracking-wider text-on-surface-variant">
                        Tools
                      </p>
                      <p className="mt-1 text-body-sm font-semibold text-on-surface">
                        {agent.tool_permissions?.length || 0} allowed
                      </p>
                    </div>
                  </div>
                  <p className="mt-4 text-xs text-on-surface-variant">
                    Created {formatDate(agent.created_at)}
                  </p>
                </article>
              );
            })}
          </section>
        )}
      </div>
    </DashboardLayout>
  );
}
