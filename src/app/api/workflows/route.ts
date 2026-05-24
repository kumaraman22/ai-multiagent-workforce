import { auth } from "@clerk/nextjs/server";
import { NextResponse } from "next/server";
import { recordActivityEvent } from "@/lib/activity/record";
import { getDefaultOpenAIModel } from "@/lib/openai/client";
import { getSupabaseAdmin } from "@/lib/supabase/admin";
import { ensureUserWorkspace } from "@/lib/workspace/ensure-workspace";
import type { Workflow, WorkflowListPayload, WorkflowRun, WorkflowType } from "@/lib/workflows/types";

const workflowTypes: WorkflowType[] = ["knowledge_answer", "summarize_knowledge", "support_response", "problem_solver"];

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

  return {
    userId,
    workspaceId: workspaceSync.workspace.id,
    defaultModel: workspaceSync.workspace.default_model || getDefaultOpenAIModel(),
  };
}

function normalizeWorkflowType(value: unknown): WorkflowType {
  return workflowTypes.includes(value as WorkflowType) ? (value as WorkflowType) : "knowledge_answer";
}

export async function GET() {
  try {
    const workspace = await getWorkspace();

    if ("error" in workspace) {
      return workspace.error;
    }

    const supabase = getSupabaseAdmin();
    const [workflowsResult, runsResult] = await Promise.all([
      supabase
        .from("workflows")
        .select("*")
        .eq("clerk_user_id", workspace.userId)
        .eq("workspace_id", workspace.workspaceId)
        .order("updated_at", { ascending: false })
        .returns<Workflow[]>(),
      supabase
        .from("workflow_runs")
        .select("*, workflows(name, type)")
        .eq("clerk_user_id", workspace.userId)
        .eq("workspace_id", workspace.workspaceId)
        .order("created_at", { ascending: false })
        .limit(25)
        .returns<WorkflowRun[]>(),
    ]);

    if (workflowsResult.error || runsResult.error) {
      throw workflowsResult.error || runsResult.error;
    }

    const payload: WorkflowListPayload = {
      workflows: workflowsResult.data || [],
      runs: runsResult.data || [],
    };

    return NextResponse.json(payload);
  } catch (error) {
    const message = error instanceof Error ? error.message : "Could not load workflows.";
    return NextResponse.json({ error: message }, { status: 500 });
  }
}

export async function POST(request: Request) {
  try {
    const workspace = await getWorkspace();

    if ("error" in workspace) {
      return workspace.error;
    }

    const body = await request.json();
    const name = typeof body.name === "string" ? body.name.trim() : "";
    const prompt = typeof body.prompt === "string" ? body.prompt.trim() : "";
    const description = typeof body.description === "string" ? body.description.trim() : "";
    const type = normalizeWorkflowType(body.type);

    if (!name || !prompt) {
      return NextResponse.json({ error: "Workflow name and instructions are required." }, { status: 400 });
    }

    const supabase = getSupabaseAdmin();
    const { data, error } = await supabase
      .from("workflows")
      .insert({
        clerk_user_id: workspace.userId,
        workspace_id: workspace.workspaceId,
        name,
        description: description || null,
        type,
        prompt,
        status: "active",
        model: workspace.defaultModel,
      })
      .select("*")
      .single<Workflow>();

    if (error || !data) {
      throw error || new Error("Could not create workflow.");
    }

    await recordActivityEvent({
      clerkUserId: workspace.userId,
      workspaceId: workspace.workspaceId,
      type: "workflow.created",
      title: `${data.name} created`,
      description: data.description || `New ${data.type.replace(/_/g, " ")} workflow is ready to run.`,
      entityType: "workflow",
      entityId: data.id,
      metadata: {
        workflowId: data.id,
        workflowType: data.type,
        status: data.status,
        model: data.model,
      },
    });

    return NextResponse.json({ workflow: data });
  } catch (error) {
    const message = error instanceof Error ? error.message : "Could not create workflow.";
    return NextResponse.json({ error: message }, { status: 500 });
  }
}
