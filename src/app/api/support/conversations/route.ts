import { auth } from "@clerk/nextjs/server";
import { NextResponse } from "next/server";
import { getSupabaseAdmin } from "@/lib/supabase/admin";
import type { SupportConversation } from "@/lib/support/types";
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
      return NextResponse.json({ conversations: [], workspaceStatus: workspaceSync.status });
    }

    const supabase = getSupabaseAdmin();
    const { data, error } = await supabase
      .from("support_conversations")
      .select("*")
      .eq("clerk_user_id", userId)
      .eq("workspace_id", workspaceSync.workspace.id)
      .order("updated_at", { ascending: false })
      .limit(50)
      .returns<SupportConversation[]>();

    if (error) {
      throw error;
    }

    return NextResponse.json({ conversations: data || [] });
  } catch (error) {
    const message = error instanceof Error ? error.message : "Unknown conversations error.";
    return NextResponse.json({ error: message }, { status: 500 });
  }
}
