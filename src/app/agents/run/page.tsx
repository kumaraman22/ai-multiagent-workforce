import Link from "next/link";
import React from "react";
import DashboardLayout from "@/components/DashboardLayout";
import AgentRunWorkspace from "@/components/agent-runs/AgentRunWorkspace";
import { getSupabaseAdmin } from "@/lib/supabase/admin";
import type { SupportAgent } from "@/lib/support/types";
import { getCurrentUserWorkspace } from "@/lib/workspace/current";
import type { AgentRun } from "@/lib/agent-runs/types";

export const dynamic = "force-dynamic";
export const revalidate = 0;

export default async function AgentRunPage() {
  const workspaceSync = await getCurrentUserWorkspace();

  if (workspaceSync.status !== "ready") {
    return (
      <DashboardLayout>
        <main className="p-8 max-w-container-max mx-auto">
          <div className="rounded-2xl border border-secondary/30 bg-secondary/10 p-6">
            <p className="text-label-caps uppercase tracking-[0.16em] text-secondary">
              Agent runs unavailable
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

  const supabase = getSupabaseAdmin();
  const [agentsResult, runsResult] = await Promise.all([
    supabase
      .from("support_agents")
      .select("*")
      .eq("clerk_user_id", workspaceSync.profile.clerk_user_id)
      .eq("workspace_id", workspaceSync.workspace.id)
      .eq("status", "active")
      .order("created_at", { ascending: true })
      .returns<SupportAgent[]>(),
    supabase
      .from("agent_runs")
      .select("*, support_agents(name, role)")
      .eq("clerk_user_id", workspaceSync.profile.clerk_user_id)
      .eq("workspace_id", workspaceSync.workspace.id)
      .order("created_at", { ascending: false })
      .limit(20)
      .returns<AgentRun[]>(),
  ]);

  if (agentsResult.error || runsResult.error) {
    throw agentsResult.error || runsResult.error;
  }

  return (
    <DashboardLayout>
      <main className="p-4 md:p-8 max-w-container-max mx-auto space-y-8 overflow-x-hidden">
        <header className="sticky top-0 z-40 -mx-4 md:-mx-8 border-b border-white/10 bg-background/80 px-4 md:px-8 py-4 backdrop-blur-xl">
          <div className="flex flex-col gap-3 md:flex-row md:items-center md:justify-between">
            <div>
              <p className="text-[10px] uppercase tracking-[0.18em] text-primary font-bold">
                Agentic Operations
              </p>
              <h1 className="font-headline-sm text-headline-sm tracking-tight text-on-surface">
                Run Agent Task
              </h1>
            </div>
            <div className="flex flex-wrap gap-3">
              <Link
                className="inline-flex items-center gap-2 rounded-lg border border-white/10 px-4 py-2 text-body-sm font-semibold text-on-surface-variant transition hover:bg-white/5 hover:text-on-surface"
                href="/agents"
              >
                <span className="material-symbols-outlined text-[18px]">group_work</span>
                Agents
              </Link>
              <Link
                className="inline-flex items-center gap-2 rounded-lg bg-primary px-4 py-2 text-body-sm font-bold text-on-primary transition hover:brightness-110"
                href="/files"
              >
                <span className="material-symbols-outlined text-[18px]">folder_open</span>
                Knowledge Files
              </Link>
            </div>
          </div>
        </header>

        <AgentRunWorkspace
          agents={agentsResult.data || []}
          initialRuns={runsResult.data || []}
        />
      </main>
    </DashboardLayout>
  );
}
