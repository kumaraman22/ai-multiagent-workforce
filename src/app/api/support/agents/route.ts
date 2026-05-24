import { auth } from "@clerk/nextjs/server";
import { NextResponse } from "next/server";
import { getSupabaseAdmin } from "@/lib/supabase/admin";
import type { SupportAgent } from "@/lib/support/types";
import { ensureUserWorkspace } from "@/lib/workspace/ensure-workspace";

export async function GET() {
  try {
    const { userId, sessionClaims } = await auth();

    if (!userId) {
      return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
    }

    const workspaceSync = await ensureUserWorkspace({
      id: userId,
      emailAddress: typeof sessionClaims?.email === "string" ? sessionClaims.email : null,
      fullName: typeof sessionClaims?.name === "string" ? sessionClaims.name : null,
      imageUrl: typeof sessionClaims?.picture === "string" ? sessionClaims.picture : null,
    });

    if (workspaceSync.status !== "ready") {
      return NextResponse.json({ agents: [], workspaceStatus: workspaceSync.status });
    }

    const supabase = getSupabaseAdmin();
    const { data, error } = await supabase
      .from("support_agents")
      .select("*")
      .eq("clerk_user_id", userId)
      .eq("workspace_id", workspaceSync.workspace.id)
      .eq("status", "active")
      .order("created_at", { ascending: true })
      .returns<SupportAgent[]>();

    if (error) {
      throw error;
    }

    return NextResponse.json({ agents: data || [] });
  } catch (error) {
    const message = error instanceof Error ? error.message : "Unknown agents error.";
    return NextResponse.json({ error: message }, { status: 500 });
  }
}
