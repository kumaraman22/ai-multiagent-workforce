import { auth } from "@clerk/nextjs/server";
import { NextResponse } from "next/server";
import { getSupabaseAdmin } from "@/lib/supabase/admin";
import { ensureUserWorkspace } from "@/lib/workspace/ensure-workspace";
import type { Workflow, WorkflowStatus, WorkflowType } from "@/lib/workflows/types";

const statuses: WorkflowStatus[] = ["active", "paused", "draft"];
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

  return { userId, workspaceId: workspaceSync.workspace.id };
}

export async function PATCH(
  request: Request,
  { params }: { params: Promise<{ workflowId: string }> },
) {
  try {
    const workspace = await getWorkspace();

    if ("error" in workspace) {
      return workspace.error;
    }

    const { workflowId } = await params;
    const body = await request.json();
    const updates: Partial<Workflow> = {
      updated_at: new Date().toISOString(),
    };

    if (typeof body.name === "string") {
      updates.name = body.name.trim();
    }

    if (typeof body.description === "string") {
      updates.description = body.description.trim() || null;
    }

    if (typeof body.prompt === "string") {
      updates.prompt = body.prompt.trim();
    }

    if (statuses.includes(body.status)) {
      updates.status = body.status;
    }

    if (workflowTypes.includes(body.type)) {
      updates.type = body.type;
    }

    if (typeof body.model === "string") {
      updates.model = body.model.trim() || null;
    }

    if ("name" in updates && !updates.name) {
      return NextResponse.json({ error: "Workflow name cannot be empty." }, { status: 400 });
    }

    if ("prompt" in updates && !updates.prompt) {
      return NextResponse.json({ error: "Workflow instructions cannot be empty." }, { status: 400 });
    }

    const { data, error } = await getSupabaseAdmin()
      .from("workflows")
      .update(updates)
      .eq("id", workflowId)
      .eq("clerk_user_id", workspace.userId)
      .eq("workspace_id", workspace.workspaceId)
      .select("*")
      .single<Workflow>();

    if (error || !data) {
      throw error || new Error("Could not update workflow.");
    }

    return NextResponse.json({ workflow: data });
  } catch (error) {
    const message = error instanceof Error ? error.message : "Could not update workflow.";
    return NextResponse.json({ error: message }, { status: 500 });
  }
}

export async function DELETE(
  _request: Request,
  { params }: { params: Promise<{ workflowId: string }> },
) {
  try {
    const workspace = await getWorkspace();

    if ("error" in workspace) {
      return workspace.error;
    }

    const { workflowId } = await params;
    const { error } = await getSupabaseAdmin()
      .from("workflows")
      .delete()
      .eq("id", workflowId)
      .eq("clerk_user_id", workspace.userId)
      .eq("workspace_id", workspace.workspaceId);

    if (error) {
      throw error;
    }

    return NextResponse.json({ ok: true });
  } catch (error) {
    const message = error instanceof Error ? error.message : "Could not delete workflow.";
    return NextResponse.json({ error: message }, { status: 500 });
  }
}
