import { auth } from "@clerk/nextjs/server";
import { after, NextResponse } from "next/server";
import { getSupabaseAdmin } from "@/lib/supabase/admin";
import type { SupportAgent } from "@/lib/support/types";
import { ensureUserWorkspace } from "@/lib/workspace/ensure-workspace";
import { buildAgentRunTitle, executeAgentRun } from "@/lib/agent-runs/engine";
import type { AgentRun, AgentRunPayload, AgentRunStep } from "@/lib/agent-runs/types";

async function getWorkspace() {
  const { userId, sessionClaims } = await auth();

  if (!userId) {
    return { error: NextResponse.json({ error: "Unauthorized" }, { status: 401 }) };
  }

  const workspaceSync = await ensureUserWorkspace({
    id: userId,
    emailAddress: typeof sessionClaims?.email === "string" ? sessionClaims.email : null,
    fullName: typeof sessionClaims?.name === "string" ? sessionClaims.name : null,
    imageUrl: typeof sessionClaims?.picture === "string" ? sessionClaims.picture : null,
  });

  if (workspaceSync.status !== "ready") {
    return { error: NextResponse.json({ error: workspaceSync.message }, { status: 503 }) };
  }

  return { userId, workspace: workspaceSync.workspace };
}

async function getAgent({
  agentId,
  clerkUserId,
  workspaceId,
}: {
  agentId?: string;
  clerkUserId: string;
  workspaceId: string;
}) {
  if (!agentId) {
    return null;
  }

  const { data, error } = await getSupabaseAdmin()
    .from("support_agents")
    .select("*")
    .eq("id", agentId)
    .eq("clerk_user_id", clerkUserId)
    .eq("workspace_id", workspaceId)
    .maybeSingle<SupportAgent>();

  if (error) {
    throw error;
  }

  return data || null;
}

export async function GET() {
  try {
    const workspaceResult = await getWorkspace();

    if ("error" in workspaceResult) {
      return workspaceResult.error;
    }

    const { data: runs, error } = await getSupabaseAdmin()
      .from("agent_runs")
      .select("*, support_agents(name, role)")
      .eq("clerk_user_id", workspaceResult.userId)
      .eq("workspace_id", workspaceResult.workspace.id)
      .order("created_at", { ascending: false })
      .limit(20)
      .returns<AgentRun[]>();

    if (error) {
      throw error;
    }

    return NextResponse.json({ runs: runs || [] });
  } catch (error) {
    const message = error instanceof Error ? error.message : "Could not load agent runs.";
    return NextResponse.json({ error: message }, { status: 500 });
  }
}

export async function POST(request: Request) {
  try {
    const workspaceResult = await getWorkspace();

    if ("error" in workspaceResult) {
      return workspaceResult.error;
    }

    const body = await request.json();
    const goal = typeof body.goal === "string" ? body.goal.trim() : "";
    const agentId = typeof body.agentId === "string" ? body.agentId : undefined;

    if (!goal) {
      return NextResponse.json({ error: "Agent run goal is required." }, { status: 400 });
    }

    const supabase = getSupabaseAdmin();
    const agent = await getAgent({
      agentId,
      clerkUserId: workspaceResult.userId,
      workspaceId: workspaceResult.workspace.id,
    });
    const { data: run, error: runError } = await supabase
      .from("agent_runs")
      .insert({
        clerk_user_id: workspaceResult.userId,
        workspace_id: workspaceResult.workspace.id,
        agent_id: agent?.id || null,
        title: buildAgentRunTitle(goal),
        goal,
        status: "queued",
      })
      .select("*, support_agents(name, role)")
      .single<AgentRun>();

    if (runError || !run) {
      throw runError || new Error("Could not create agent run.");
    }

    after(async () => {
      await executeAgentRun({
        run,
        agent,
        defaultModel: workspaceResult.workspace.default_model,
      });
    });

    const payload = {
      run,
      steps: [],
    };

    return NextResponse.json(payload satisfies AgentRunPayload);
  } catch (error) {
    const message = error instanceof Error ? error.message : "Could not run agent task.";
    return NextResponse.json({ error: message }, { status: 500 });
  }
}

export async function PATCH(request: Request) {
  try {
    const workspaceResult = await getWorkspace();

    if ("error" in workspaceResult) {
      return workspaceResult.error;
    }

    const body = await request.json();
    const runId = typeof body.runId === "string" ? body.runId : "";

    if (!runId) {
      return NextResponse.json({ error: "runId is required." }, { status: 400 });
    }

    const supabase = getSupabaseAdmin();
    const { data: run, error: runError } = await supabase
      .from("agent_runs")
      .select("*")
      .eq("id", runId)
      .eq("clerk_user_id", workspaceResult.userId)
      .eq("workspace_id", workspaceResult.workspace.id)
      .single<AgentRun>();

    if (runError || !run) {
      throw runError || new Error("Agent run was not found.");
    }

    const { data: steps } = await supabase
      .from("agent_run_steps")
      .select("*")
      .eq("run_id", run.id)
      .order("step_index", { ascending: true })
      .returns<AgentRunStep[]>();

    return NextResponse.json({ run, steps: steps || [] });
  } catch (error) {
    const message = error instanceof Error ? error.message : "Could not load agent run.";
    return NextResponse.json({ error: message }, { status: 500 });
  }
}
