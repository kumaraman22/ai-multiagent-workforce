import { auth } from "@clerk/nextjs/server";
import { NextResponse } from "next/server";
import { recordActivityEvent } from "@/lib/activity/record";
import type { WorkspaceFile } from "@/lib/files/types";
import { indexWorkspaceFile } from "@/lib/files/indexing";
import { getSupabaseAdmin } from "@/lib/supabase/admin";
import { ensureUserWorkspace } from "@/lib/workspace/ensure-workspace";

type RouteContext = {
  params: Promise<{
    fileId: string;
  }>;
};

async function getWorkspaceFromAuth() {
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

  return { workspaceSync };
}

async function getOwnedFile(fileId: string) {
  const authResult = await getWorkspaceFromAuth();

  if (authResult.error) {
    return { error: authResult.error };
  }

  const { workspaceSync } = authResult;
  const supabase = getSupabaseAdmin();
  const { data, error } = await supabase
    .from("workspace_files")
    .select("*")
    .eq("id", fileId)
    .eq("clerk_user_id", workspaceSync.profile.clerk_user_id)
    .eq("workspace_id", workspaceSync.workspace.id)
    .single<WorkspaceFile>();

  if (error || !data) {
    return {
      error: NextResponse.json({ error: "File not found." }, { status: 404 }),
    };
  }

  return { file: data, supabase };
}

export async function GET(_request: Request, context: RouteContext) {
  try {
    const { fileId } = await context.params;
    const result = await getOwnedFile(fileId);

    if (result.error) {
      return result.error;
    }

    const { data, error } = await result.supabase.storage
      .from(result.file.bucket)
      .createSignedUrl(result.file.storage_path, 60 * 5, {
        download: result.file.file_name,
      });

    if (error || !data?.signedUrl) {
      throw error || new Error("Could not create a download link.");
    }

    return NextResponse.json({ url: data.signedUrl });
  } catch (error) {
    const message = error instanceof Error ? error.message : "Could not create file link.";
    return NextResponse.json({ error: message }, { status: 500 });
  }
}

export async function DELETE(_request: Request, context: RouteContext) {
  try {
    const { fileId } = await context.params;
    const result = await getOwnedFile(fileId);

    if (result.error) {
      return result.error;
    }

    const { error: storageError } = await result.supabase.storage
      .from(result.file.bucket)
      .remove([result.file.storage_path]);

    if (storageError) {
      throw storageError;
    }

    await result.supabase.from("workspace_file_chunks").delete().eq("file_id", result.file.id);

    const { error: deleteError } = await result.supabase
      .from("workspace_files")
      .delete()
      .eq("id", result.file.id)
      .eq("clerk_user_id", result.file.clerk_user_id)
      .eq("workspace_id", result.file.workspace_id);

    if (deleteError) {
      throw deleteError;
    }

    await recordActivityEvent({
      clerkUserId: result.file.clerk_user_id,
      workspaceId: result.file.workspace_id,
      type: "file.deleted",
      title: `${result.file.file_name} deleted`,
      description: "File and its indexed knowledge chunks were removed.",
      entityType: "workspace_file",
      entityId: result.file.id,
      metadata: {
        fileName: result.file.file_name,
        sizeBytes: result.file.size_bytes,
      },
    });

    return NextResponse.json({ ok: true });
  } catch (error) {
    const message = error instanceof Error ? error.message : "Could not delete file.";
    return NextResponse.json({ error: message }, { status: 500 });
  }
}

export async function PATCH(_request: Request, context: RouteContext) {
  try {
    const { fileId } = await context.params;
    const result = await getOwnedFile(fileId);

    if (result.error) {
      return result.error;
    }

    await result.supabase
      .from("workspace_files")
      .update({ status: "indexing" })
      .eq("id", result.file.id);

    await indexWorkspaceFile({
      ...result.file,
      status: "indexing",
    });

    const { data, error } = await result.supabase
      .from("workspace_files")
      .select("*")
      .eq("id", result.file.id)
      .single<WorkspaceFile>();

    if (error || !data) {
      throw error || new Error("Could not reload indexed file.");
    }

    await recordActivityEvent({
      clerkUserId: data.clerk_user_id,
      workspaceId: data.workspace_id,
      type: data.status === "indexed" ? "file.reindexed" : "file.indexing_failed",
      title: data.status === "indexed" ? `${data.file_name} re-indexed` : `${data.file_name} indexing needs review`,
      description:
        data.status === "indexed"
          ? "File knowledge chunks were refreshed."
          : "The file was stored, but searchable knowledge could not be refreshed.",
      entityType: "workspace_file",
      entityId: data.id,
      metadata: {
        fileName: data.file_name,
        status: data.status,
      },
    });

    return NextResponse.json({ file: data });
  } catch (error) {
    const message = error instanceof Error ? error.message : "Could not re-index file.";
    return NextResponse.json({ error: message }, { status: 500 });
  }
}
