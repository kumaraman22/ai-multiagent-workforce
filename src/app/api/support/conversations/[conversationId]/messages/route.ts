import { auth } from "@clerk/nextjs/server";
import { NextResponse } from "next/server";
import { getSupabaseAdmin } from "@/lib/supabase/admin";
import type { SupportConversation, SupportMessage } from "@/lib/support/types";
import { ensureUserWorkspace } from "@/lib/workspace/ensure-workspace";

type RouteContext = {
  params: Promise<{
    conversationId: string;
  }>;
};

export async function GET(_request: Request, context: RouteContext) {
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
      return NextResponse.json({ error: workspaceSync.message }, { status: 503 });
    }

    const { conversationId } = await context.params;
    const supabase = getSupabaseAdmin();

    const { data: conversation, error: conversationError } = await supabase
      .from("support_conversations")
      .select("*")
      .eq("id", conversationId)
      .eq("clerk_user_id", userId)
      .eq("workspace_id", workspaceSync.workspace.id)
      .single<SupportConversation>();

    if (conversationError || !conversation) {
      return NextResponse.json({ error: "Conversation not found." }, { status: 404 });
    }

    const { data: messages, error: messagesError } = await supabase
      .from("support_messages")
      .select("*")
      .eq("conversation_id", conversationId)
      .eq("clerk_user_id", userId)
      .eq("workspace_id", workspaceSync.workspace.id)
      .order("created_at", { ascending: true })
      .returns<SupportMessage[]>();

    if (messagesError) {
      throw messagesError;
    }

    return NextResponse.json({
      conversation,
      messages: messages || [],
    });
  } catch (error) {
    const message = error instanceof Error ? error.message : "Unknown messages error.";
    return NextResponse.json({ error: message }, { status: 500 });
  }
}

export async function DELETE(_request: Request, context: RouteContext) {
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
      return NextResponse.json({ error: workspaceSync.message }, { status: 503 });
    }

    const { conversationId } = await context.params;
    const supabase = getSupabaseAdmin();
    const { error } = await supabase
      .from("support_conversations")
      .delete()
      .eq("id", conversationId)
      .eq("clerk_user_id", userId)
      .eq("workspace_id", workspaceSync.workspace.id);

    if (error) {
      throw error;
    }

    return NextResponse.json({ ok: true });
  } catch (error) {
    const message = error instanceof Error ? error.message : "Could not delete conversation.";
    return NextResponse.json({ error: message }, { status: 500 });
  }
}
