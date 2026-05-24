import { auth } from "@clerk/nextjs/server";
import { NextResponse } from "next/server";
import { getSupabaseAdmin } from "@/lib/supabase/admin";
import { ensureUserWorkspace } from "@/lib/workspace/ensure-workspace";
import { runWorkflow } from "@/lib/workflows/execution";
import type { Workflow, WorkflowRun } from "@/lib/workflows/types";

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

  return { userId, workspaceId: workspaceSync.workspace.id };
}

export async function POST(
  request: Request,
  { params }: { params: Promise<{ workflowId: string }> },
) {
  try {
    const workspace = await getWorkspace();

    if ("error" in workspace) {
      return workspace.error;
    }

    const { workflowId } = await params;
    const body = await request.json().catch(() => ({}));
    const input = typeof body.input === "string" ? body.input.trim() : "";
    const supabase = getSupabaseAdmin();

    const { data: workflow, error: workflowError } = await supabase
      .from("workflows")
      .select("*")
      .eq("id", workflowId)
      .eq("clerk_user_id", workspace.userId)
      .eq("workspace_id", workspace.workspaceId)
      .single<Workflow>();

    if (workflowError || !workflow) {
      throw workflowError || new Error("Workflow was not found.");
    }

    if (workflow.status !== "active") {
      return NextResponse.json({ error: "Only active workflows can run." }, { status: 409 });
    }

    const { data: run, error: runError } = await supabase
      .from("workflow_runs")
      .insert({
        workflow_id: workflow.id,
        clerk_user_id: workspace.userId,
        workspace_id: workspace.workspaceId,
        status: "queued",
        input: input || null,
      })
      .select("*")
      .single<WorkflowRun>();

    if (runError || !run) {
      throw runError || new Error("Could not create workflow run.");
    }

    const completedRun = await runWorkflow({ workflow, run, input });

    return NextResponse.json({ run: completedRun });
  } catch (error) {
    const message = error instanceof Error ? error.message : "Could not run workflow.";
    return NextResponse.json({ error: message }, { status: 500 });
  }
}
