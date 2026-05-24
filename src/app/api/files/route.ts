import { auth } from "@clerk/nextjs/server";
import { NextResponse } from "next/server";
import { recordActivityEvent } from "@/lib/activity/record";
import { getSupabaseAdmin } from "@/lib/supabase/admin";
import { ensureUserWorkspace } from "@/lib/workspace/ensure-workspace";
import type { WorkspaceFile } from "@/lib/files/types";
import { indexWorkspaceFile } from "@/lib/files/indexing";

const FILE_BUCKET = "workspace-files";
const MAX_FILE_SIZE = 25 * 1024 * 1024;

function createSafeFileName(fileName: string) {
  const trimmed = fileName.trim() || "upload";
  return trimmed.replace(/[^a-zA-Z0-9._-]/g, "_").replace(/_+/g, "_");
}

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
    return {
      error: NextResponse.json({ error: workspaceSync.message }, { status: 503 }),
    };
  }

  return { workspaceSync };
}

export async function GET() {
  try {
    const authResult = await getWorkspaceFromAuth();

    if (authResult.error) {
      return authResult.error;
    }

    const { workspaceSync } = authResult;
    const supabase = getSupabaseAdmin();
    const { data, error } = await supabase
      .from("workspace_files")
      .select("*")
      .eq("clerk_user_id", workspaceSync.profile.clerk_user_id)
      .eq("workspace_id", workspaceSync.workspace.id)
      .order("created_at", { ascending: false })
      .returns<WorkspaceFile[]>();

    if (error) {
      throw error;
    }

    return NextResponse.json({ files: data || [] });
  } catch (error) {
    const message = error instanceof Error ? error.message : "Could not load files.";
    return NextResponse.json({ error: message }, { status: 500 });
  }
}

export async function POST(request: Request) {
  try {
    const authResult = await getWorkspaceFromAuth();

    if (authResult.error) {
      return authResult.error;
    }

    const { workspaceSync } = authResult;
    const formData = await request.formData();
    const file = formData.get("file");

    if (!(file instanceof File)) {
      return NextResponse.json({ error: "File is required." }, { status: 400 });
    }

    if (file.size > MAX_FILE_SIZE) {
      return NextResponse.json({ error: "File must be 25MB or smaller." }, { status: 400 });
    }

    const supabase = getSupabaseAdmin();
    const { data: buckets, error: bucketListError } = await supabase.storage.listBuckets();

    if (bucketListError) {
      throw bucketListError;
    }

    if (!buckets.some((bucket) => bucket.name === FILE_BUCKET)) {
      const { error: createBucketError } = await supabase.storage.createBucket(FILE_BUCKET, {
        public: false,
        fileSizeLimit: MAX_FILE_SIZE,
      });

      if (createBucketError) {
        throw createBucketError;
      }
    }

    const safeFileName = createSafeFileName(file.name);
    const storagePath = `${workspaceSync.workspace.id}/${crypto.randomUUID()}-${safeFileName}`;
    const { error: uploadError } = await supabase.storage
      .from(FILE_BUCKET)
      .upload(storagePath, file, {
        contentType: file.type || "application/octet-stream",
        upsert: false,
      });

    if (uploadError) {
      throw uploadError;
    }

    const { data: createdFile, error: metadataError } = await supabase
      .from("workspace_files")
      .insert({
        clerk_user_id: workspaceSync.profile.clerk_user_id,
        workspace_id: workspaceSync.workspace.id,
        bucket: FILE_BUCKET,
        storage_path: storagePath,
        file_name: file.name,
        content_type: file.type || null,
        size_bytes: file.size,
        status: "uploaded",
      })
      .select("*")
      .single<WorkspaceFile>();

    if (metadataError || !createdFile) {
      throw metadataError || new Error("File uploaded, but metadata could not be saved.");
    }

    let indexedFile = createdFile;

    try {
      await indexWorkspaceFile(createdFile);
      const { data: refreshedFile } = await supabase
        .from("workspace_files")
        .select("*")
        .eq("id", createdFile.id)
        .single<WorkspaceFile>();

      if (refreshedFile) {
        indexedFile = refreshedFile;
      }
    } catch (indexError) {
      await supabase
        .from("workspace_files")
        .update({ status: "index_failed" })
        .eq("id", createdFile.id);
      console.error("Workspace file indexing failed", indexError);
    }

    await recordActivityEvent({
      clerkUserId: workspaceSync.profile.clerk_user_id,
      workspaceId: workspaceSync.workspace.id,
      type: indexedFile.status === "indexed" ? "file.indexed" : "file.uploaded",
      title: indexedFile.status === "indexed" ? `${indexedFile.file_name} indexed` : `${indexedFile.file_name} uploaded`,
      description:
        indexedFile.status === "indexed"
          ? "File is available to workspace chat and workflows."
          : "File was stored in workspace files.",
      entityType: "workspace_file",
      entityId: indexedFile.id,
      metadata: {
        fileName: indexedFile.file_name,
        contentType: indexedFile.content_type,
        sizeBytes: indexedFile.size_bytes,
        status: indexedFile.status,
      },
    });

    return NextResponse.json({ file: indexedFile }, { status: 201 });
  } catch (error) {
    const message = error instanceof Error ? error.message : "Could not upload file.";
    return NextResponse.json({ error: message }, { status: 500 });
  }
}
