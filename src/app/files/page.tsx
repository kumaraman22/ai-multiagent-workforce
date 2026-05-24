import React from "react";
import DashboardLayout from "@/components/DashboardLayout";
import FilesWorkspace from "@/components/files/FilesWorkspace";
import type { WorkspaceFile } from "@/lib/files/types";
import { getSupabaseAdmin } from "@/lib/supabase/admin";
import { getCurrentUserWorkspace } from "@/lib/workspace/current";

export const dynamic = "force-dynamic";
export const revalidate = 0;

async function loadWorkspaceFiles(clerkUserId: string, workspaceId: string) {
  const supabase = getSupabaseAdmin();
  const { data, error } = await supabase
    .from("workspace_files")
    .select("*")
    .eq("clerk_user_id", clerkUserId)
    .eq("workspace_id", workspaceId)
    .order("created_at", { ascending: false })
    .returns<WorkspaceFile[]>();

  if (error) {
    throw error;
  }

  return data || [];
}

function getFileSetupMessage(error: unknown) {
  if (
    error &&
    typeof error === "object" &&
    "code" in error &&
    ((error as { code?: string }).code === "PGRST205" || (error as { code?: string }).code === "42P01")
  ) {
    return "Supabase cannot see the file tables yet. Run the latest supabase/schema.sql again; it now includes a PostgREST schema cache reload at the end.";
  }

  return error instanceof Error ? error.message : "Could not load workspace files.";
}

export default async function FilesPage() {
  const workspaceSync = await getCurrentUserWorkspace();

  if (workspaceSync.status !== "ready") {
    return (
      <DashboardLayout>
        <main className="p-8 max-w-container-max mx-auto">
          <div className="rounded-2xl border border-secondary/30 bg-secondary/10 p-6">
            <p className="text-label-caps uppercase tracking-[0.16em] text-secondary">
              Files unavailable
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

  let files: WorkspaceFile[] = [];
  let setupError: string | null = null;

  try {
    files = await loadWorkspaceFiles(
      workspaceSync.profile.clerk_user_id,
      workspaceSync.workspace.id,
    );
  } catch (error) {
    setupError = getFileSetupMessage(error);
  }

  return (
    <DashboardLayout>
      <main className="p-8 max-w-container-max mx-auto overflow-y-auto">
        <header className="flex flex-col md:flex-row justify-between items-start md:items-end mb-10 gap-4">
          <div>
            <p className="text-[10px] uppercase tracking-[0.18em] text-primary font-bold">
              {workspaceSync.workspace.name}
            </p>
            <h1 className="font-display-lg text-display-lg text-white mb-2">
              Files
            </h1>
            <p className="font-body-lg text-body-lg text-on-surface-variant max-w-2xl">
              Upload real workspace assets into Supabase Storage and track them by user and workspace.
            </p>
          </div>
        </header>

        {setupError ? (
          <div className="rounded-2xl border border-secondary/30 bg-secondary/10 p-6">
            <p className="text-label-caps uppercase tracking-[0.16em] text-secondary">
              File schema pending
            </p>
            <h2 className="mt-2 text-headline-sm font-bold text-on-surface">
              Run the updated Supabase schema
            </h2>
            <p className="mt-2 max-w-3xl text-body-md text-on-surface-variant">
              {setupError}
            </p>
          </div>
        ) : (
          <FilesWorkspace initialFiles={files} />
        )}
      </main>
    </DashboardLayout>
  );
}
