import { revalidatePath } from "next/cache";
import Link from "next/link";
import { redirect } from "next/navigation";
import React from "react";
import DashboardLayout from "@/components/DashboardLayout";
import type { WorkspaceFile } from "@/lib/files/types";
import { getSupabaseAdmin } from "@/lib/supabase/admin";
import { getCurrentUserWorkspace } from "@/lib/workspace/current";

export const dynamic = "force-dynamic";
export const revalidate = 0;

type FileChunk = {
  id: string;
  file_id: string;
  chunk_index: number;
  content: string;
  token_estimate: number;
  created_at: string;
  workspace_files?: {
    file_name: string;
  } | null;
};

type MemoryNote = {
  id: string;
  title: string;
  description: string | null;
  metadata: {
    category?: string;
  } | null;
  created_at: string;
};

type RecentMessage = {
  id: string;
  role: string;
  content: string;
  created_at: string;
  support_conversations?: {
    title: string;
  } | null;
};

type MemoryData = {
  files: WorkspaceFile[];
  chunks: FileChunk[];
  notes: MemoryNote[];
  recentMessages: RecentMessage[];
  totalChunks: number;
};

const memoryCategories = [
  "Company fact",
  "Product detail",
  "Support rule",
  "Customer insight",
  "Do not forget",
];

function formatBytes(bytes: number) {
  if (bytes === 0) {
    return "0 B";
  }

  const units = ["B", "KB", "MB", "GB"];
  const index = Math.min(Math.floor(Math.log(bytes) / Math.log(1024)), units.length - 1);
  return `${(bytes / 1024 ** index).toFixed(index === 0 ? 0 : 1)} ${units[index]}`;
}

function formatDate(value: string) {
  return new Intl.DateTimeFormat("en", {
    month: "short",
    day: "numeric",
    hour: "numeric",
    minute: "2-digit",
  }).format(new Date(value));
}

function getFileKind(file: WorkspaceFile) {
  const type = file.content_type || "";
  const name = file.file_name.toLowerCase();

  if (type.includes("pdf") || name.endsWith(".pdf")) {
    return "PDF";
  }

  if (type.includes("spreadsheet") || name.match(/\.(csv|xls|xlsx)$/)) {
    return "Dataset";
  }

  if (type.startsWith("image/")) {
    return "Image";
  }

  if (type.includes("text") || name.match(/\.(txt|md|json|log)$/)) {
    return "Text";
  }

  if (name.endsWith(".docx")) {
    return "Document";
  }

  return "File";
}

function getKindIcon(kind: string) {
  const icons: Record<string, string> = {
    Dataset: "table_view",
    Document: "article",
    File: "description",
    Image: "image",
    PDF: "picture_as_pdf",
    Text: "notes",
  };

  return icons[kind] || "description";
}

function summarizeText(value: string, maxLength = 220) {
  const compact = value.replace(/\s+/g, " ").trim();
  return compact.length > maxLength ? `${compact.slice(0, maxLength)}...` : compact;
}

function getMemorySetupMessage(error: unknown) {
  if (
    error &&
    typeof error === "object" &&
    "code" in error &&
    ((error as { code?: string }).code === "PGRST205" || (error as { code?: string }).code === "42P01")
  ) {
    return "Supabase cannot see the memory/file tables yet. Run the latest supabase/schema.sql again, then refresh this page.";
  }

  return error instanceof Error ? error.message : "Could not load memory assets.";
}

async function addMemoryNote(formData: FormData) {
  "use server";

  const workspaceSync = await getCurrentUserWorkspace();

  if (workspaceSync.status !== "ready") {
    throw new Error(workspaceSync.message);
  }

  const title = String(formData.get("title") || "").trim();
  const description = String(formData.get("description") || "").trim();
  const category = String(formData.get("category") || "Company fact").trim();

  if (!title || !description) {
    redirect("/memory?note=missing");
  }

  const { error } = await getSupabaseAdmin().from("activity_events").insert({
    clerk_user_id: workspaceSync.profile.clerk_user_id,
    workspace_id: workspaceSync.workspace.id,
    type: "memory_note",
    title,
    description,
    entity_type: "memory_note",
    metadata: {
      category,
      source: "memory_center",
    },
  });

  if (error) {
    throw error;
  }

  revalidatePath("/memory");
  redirect("/memory?note=created");
}

async function deleteMemoryNote(formData: FormData) {
  "use server";

  const workspaceSync = await getCurrentUserWorkspace();

  if (workspaceSync.status !== "ready") {
    throw new Error(workspaceSync.message);
  }

  const noteId = String(formData.get("noteId") || "");

  if (!noteId) {
    redirect("/memory");
  }

  const { error } = await getSupabaseAdmin()
    .from("activity_events")
    .delete()
    .eq("id", noteId)
    .eq("type", "memory_note")
    .eq("clerk_user_id", workspaceSync.profile.clerk_user_id)
    .eq("workspace_id", workspaceSync.workspace.id);

  if (error) {
    throw error;
  }

  revalidatePath("/memory");
  redirect("/memory?note=deleted");
}

async function loadMemoryData(
  clerkUserId: string,
  workspaceId: string,
  query: string,
): Promise<MemoryData> {
  const supabase = getSupabaseAdmin();
  const safeQuery = query.trim();
  let chunkQuery = supabase
    .from("workspace_file_chunks")
    .select("id, file_id, chunk_index, content, token_estimate, created_at, workspace_files(file_name)")
    .eq("clerk_user_id", clerkUserId)
    .eq("workspace_id", workspaceId)
    .order("created_at", { ascending: false })
    .limit(8);

  let messageQuery = supabase
    .from("support_messages")
    .select("id, role, content, created_at, support_conversations(title)")
    .eq("clerk_user_id", clerkUserId)
    .eq("workspace_id", workspaceId)
    .order("created_at", { ascending: false })
    .limit(6);

  let noteQuery = supabase
    .from("activity_events")
    .select("id, title, description, metadata, created_at")
    .eq("clerk_user_id", clerkUserId)
    .eq("workspace_id", workspaceId)
    .eq("type", "memory_note")
    .order("created_at", { ascending: false })
    .limit(12);

  if (safeQuery) {
    chunkQuery = chunkQuery.ilike("content", `%${safeQuery}%`);
    messageQuery = messageQuery.ilike("content", `%${safeQuery}%`);
    noteQuery = noteQuery.or(`title.ilike.%${safeQuery}%,description.ilike.%${safeQuery}%`);
  }

  const [
    filesResult,
    chunksResult,
    notesResult,
    messagesResult,
    chunkCountResult,
  ] = await Promise.all([
    supabase
      .from("workspace_files")
      .select("*")
      .eq("clerk_user_id", clerkUserId)
      .eq("workspace_id", workspaceId)
      .order("created_at", { ascending: false })
      .returns<WorkspaceFile[]>(),
    chunkQuery.returns<FileChunk[]>(),
    noteQuery.returns<MemoryNote[]>(),
    messageQuery.returns<RecentMessage[]>(),
    supabase
      .from("workspace_file_chunks")
      .select("id", { count: "exact", head: true })
      .eq("clerk_user_id", clerkUserId)
      .eq("workspace_id", workspaceId),
  ]);

  const errors = [
    filesResult.error,
    chunksResult.error,
    notesResult.error,
    messagesResult.error,
    chunkCountResult.error,
  ].filter(Boolean);

  if (errors[0]) {
    throw errors[0];
  }

  return {
    files: filesResult.data || [],
    chunks: chunksResult.data || [],
    notes: notesResult.data || [],
    recentMessages: messagesResult.data || [],
    totalChunks: chunkCountResult.count || 0,
  };
}

function MetricCard({
  icon,
  label,
  value,
  detail,
}: {
  icon: string;
  label: string;
  value: string;
  detail: string;
}) {
  return (
    <div className="rounded-2xl border border-white/10 bg-surface-container-low p-5">
      <div className="flex items-start justify-between gap-4">
        <div>
          <p className="text-label-caps uppercase text-on-surface-variant">{label}</p>
          <p className="mt-3 text-headline-sm font-bold text-on-surface">{value}</p>
          <p className="mt-2 text-body-sm text-on-surface-variant">{detail}</p>
        </div>
        <div className="flex h-11 w-11 items-center justify-center rounded-xl border border-primary/25 bg-primary/10 text-primary">
          <span className="material-symbols-outlined">{icon}</span>
        </div>
      </div>
    </div>
  );
}

export default async function MemoryCenterPage({
  searchParams,
}: {
  searchParams?: Promise<{ q?: string; note?: string }>;
}) {
  const workspaceSync = await getCurrentUserWorkspace();
  const params = await searchParams;
  const query = String(params?.q || "").trim();

  if (workspaceSync.status !== "ready") {
    return (
      <DashboardLayout>
        <main className="p-8 max-w-container-max mx-auto">
          <div className="rounded-2xl border border-secondary/30 bg-secondary/10 p-6">
            <p className="text-label-caps uppercase tracking-[0.16em] text-secondary">
              Memory unavailable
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

  let memory: MemoryData | null = null;
  let setupError: string | null = null;

  try {
    memory = await loadMemoryData(
      workspaceSync.profile.clerk_user_id,
      workspaceSync.workspace.id,
      query,
    );
  } catch (error) {
    setupError = getMemorySetupMessage(error);
  }

  const files = memory?.files || [];
  const totalSize = files.reduce((sum, file) => sum + Number(file.size_bytes || 0), 0);
  const indexedFiles = files.filter((file) => file.status === "indexed");
  const kindCounts = files.reduce<Record<string, number>>((counts, file) => {
    const kind = getFileKind(file);
    counts[kind] = (counts[kind] || 0) + 1;
    return counts;
  }, {});
  const indexedCoverage = files.length ? Math.round((indexedFiles.length / files.length) * 100) : 0;
  const noteMessage = {
    created: "Memory note saved.",
    deleted: "Memory note deleted.",
    missing: "Title and memory details are required.",
  }[params?.note || ""];

  return (
    <DashboardLayout>
      <main className="mx-auto flex w-full max-w-container-max flex-col gap-8 p-4 md:p-8">
        <header className="sticky top-0 z-40 -mx-4 border-b border-white/10 bg-background/80 px-4 py-4 backdrop-blur-xl md:-mx-8 md:px-8">
          <div className="flex flex-col gap-4 lg:flex-row lg:items-center lg:justify-between">
            <div>
              <p className="text-[10px] font-bold uppercase tracking-[0.18em] text-primary">
                {workspaceSync.workspace.name}
              </p>
              <h1 className="font-headline-sm text-headline-sm tracking-tight text-on-surface">
                Memory Center
              </h1>
              <p className="mt-2 max-w-3xl text-body-md text-on-surface-variant">
                Search indexed files, saved notes, and recent conversation memory without changing the existing chat or workflow behavior.
              </p>
            </div>
            <div className="flex flex-wrap gap-3">
              <Link
                className="inline-flex items-center gap-2 rounded-xl border border-white/10 px-4 py-2 text-body-sm font-bold text-on-surface transition hover:bg-white/5"
                href="/files"
              >
                <span className="material-symbols-outlined text-[18px]">upload_file</span>
                Upload Files
              </Link>
              <Link
                className="inline-flex items-center gap-2 rounded-xl bg-primary px-4 py-2 text-body-sm font-bold text-on-primary transition hover:brightness-110"
                href="/workspace"
              >
                <span className="material-symbols-outlined text-[18px]">smart_toy</span>
                Use in Chat
              </Link>
            </div>
          </div>
        </header>

        {noteMessage && (
          <div className="rounded-2xl border border-primary/25 bg-primary/10 px-5 py-4 text-body-sm text-primary">
            {noteMessage}
          </div>
        )}

        {setupError ? (
          <div className="rounded-2xl border border-secondary/30 bg-secondary/10 p-6">
            <p className="text-label-caps uppercase tracking-[0.16em] text-secondary">
              Memory schema pending
            </p>
            <h2 className="mt-2 text-headline-sm font-bold text-on-surface">
              Run the updated Supabase schema
            </h2>
            <p className="mt-2 max-w-3xl text-body-md text-on-surface-variant">
              {setupError}
            </p>
          </div>
        ) : (
          <>
            <section className="grid grid-cols-1 gap-4 md:grid-cols-2 xl:grid-cols-4">
              <MetricCard
                detail="Uploaded knowledge assets scoped to this workspace."
                icon="folder_open"
                label="Memory Assets"
                value={String(files.length)}
              />
              <MetricCard
                detail={`${indexedFiles.length} files are available for retrieval.`}
                icon="hub"
                label="Index Coverage"
                value={`${indexedCoverage}%`}
              />
              <MetricCard
                detail="Searchable text chunks from uploaded files."
                icon="segment"
                label="Knowledge Chunks"
                value={String(memory?.totalChunks || 0)}
              />
              <MetricCard
                detail={`Storage used in Supabase: ${formatBytes(totalSize)}.`}
                icon="database"
                label="Storage Used"
                value={formatBytes(totalSize)}
              />
            </section>

            <section className="grid grid-cols-1 gap-6 xl:grid-cols-[1fr_0.8fr]">
              <div className="glass-panel rounded-2xl p-6">
                <div className="flex flex-col gap-4 md:flex-row md:items-end md:justify-between">
                  <div>
                    <p className="text-label-caps uppercase text-primary">Memory Search</p>
                    <h2 className="mt-2 text-headline-sm font-bold text-on-surface">
                      Search workspace context
                    </h2>
                    <p className="mt-1 text-body-sm text-on-surface-variant">
                      Searches indexed file chunks, saved memory notes, and recent messages.
                    </p>
                  </div>
                  {query && (
                    <Link className="text-body-sm font-bold text-primary hover:text-primary-fixed" href="/memory">
                      Clear search
                    </Link>
                  )}
                </div>
                <form className="mt-5 flex flex-col gap-3 md:flex-row" action="/memory">
                  <input
                    className="min-w-0 flex-1 rounded-xl border border-white/10 bg-background px-4 py-3 text-body-sm text-on-surface outline-none transition focus:border-primary/60"
                    defaultValue={query}
                    name="q"
                    placeholder="Search files, notes, or recent conversations..."
                  />
                  <button
                    className="inline-flex items-center justify-center gap-2 rounded-xl bg-primary px-5 py-3 text-body-sm font-bold text-on-primary transition hover:brightness-110"
                    type="submit"
                  >
                    Search
                    <span className="material-symbols-outlined text-[18px]">search</span>
                  </button>
                </form>

                <div className="mt-6 grid grid-cols-2 gap-4 md:grid-cols-4">
                  {Object.entries(kindCounts).length === 0 ? (
                    <div className="col-span-full rounded-2xl border-2 border-dashed border-white/10 p-8 text-center">
                      <span className="material-symbols-outlined text-[42px] text-primary">cloud_upload</span>
                      <h3 className="mt-3 text-headline-sm font-bold text-on-surface">
                        No memory assets yet
                      </h3>
                      <p className="mx-auto mt-2 max-w-md text-body-md text-on-surface-variant">
                        Upload files to start building a real workspace memory layer.
                      </p>
                    </div>
                  ) : Object.entries(kindCounts).map(([kind, count]) => (
                    <div className="rounded-2xl border border-white/10 bg-white/5 p-5" key={kind}>
                      <span className="material-symbols-outlined text-[30px] text-primary">
                        {getKindIcon(kind)}
                      </span>
                      <p className="mt-4 text-headline-sm font-bold text-on-surface">{count}</p>
                      <p className="text-body-sm text-on-surface-variant">{kind}</p>
                    </div>
                  ))}
                </div>
              </div>

              <form action={addMemoryNote} className="glass-panel rounded-2xl p-6">
                <p className="text-label-caps uppercase text-primary">Pinned Memory</p>
                <h2 className="mt-2 text-headline-sm font-bold text-on-surface">
                  Save a workspace fact
                </h2>
                <p className="mt-1 text-body-sm text-on-surface-variant">
                  Store reusable context such as company rules, product details, or instructions.
                </p>
                <div className="mt-5 space-y-4">
                  <label className="block">
                    <span className="text-label-caps uppercase text-on-surface-variant">Title</span>
                    <input
                      className="mt-2 w-full rounded-xl border border-white/10 bg-background px-4 py-3 text-body-sm text-on-surface outline-none transition focus:border-primary/60"
                      maxLength={120}
                      name="title"
                      placeholder="Refund policy for annual plans"
                    />
                  </label>
                  <label className="block">
                    <span className="text-label-caps uppercase text-on-surface-variant">Category</span>
                    <select
                      className="mt-2 w-full rounded-xl border border-white/10 bg-background px-4 py-3 text-body-sm text-on-surface outline-none transition focus:border-primary/60"
                      name="category"
                    >
                      {memoryCategories.map((category) => (
                        <option key={category} value={category}>
                          {category}
                        </option>
                      ))}
                    </select>
                  </label>
                  <label className="block">
                    <span className="text-label-caps uppercase text-on-surface-variant">Memory detail</span>
                    <textarea
                      className="mt-2 min-h-[130px] w-full resize-y rounded-xl border border-white/10 bg-background px-4 py-3 text-body-sm text-on-surface outline-none transition focus:border-primary/60"
                      maxLength={1200}
                      name="description"
                      placeholder="Write a reusable fact or rule agents should consider..."
                    />
                  </label>
                  <button
                    className="inline-flex w-full items-center justify-center gap-2 rounded-xl bg-primary px-5 py-3 text-body-sm font-bold text-on-primary transition hover:brightness-110"
                    type="submit"
                  >
                    Save Memory
                    <span className="material-symbols-outlined text-[18px]">save</span>
                  </button>
                </div>
              </form>
            </section>

            <section className="grid grid-cols-1 gap-6 xl:grid-cols-[1fr_1fr]">
              <div className="glass-panel rounded-2xl p-0">
                <div className="border-b border-white/10 p-6">
                  <h2 className="text-headline-sm font-bold text-on-surface">
                    Searchable Knowledge
                  </h2>
                  <p className="mt-1 text-body-sm text-on-surface-variant">
                    Indexed chunks that chat, agent runs, and workflows can retrieve.
                  </p>
                </div>
                <div className="divide-y divide-white/5">
                  {memory?.chunks.length === 0 ? (
                    <div className="p-6 text-body-sm text-on-surface-variant">
                      {query ? "No matching file chunks found." : "No indexed chunks yet. Upload a text-friendly file from Files."}
                    </div>
                  ) : memory?.chunks.map((chunk) => (
                    <div className="p-5 transition hover:bg-white/[0.02]" key={chunk.id}>
                      <div className="flex items-start justify-between gap-4">
                        <div className="min-w-0">
                          <p className="font-semibold text-on-surface">
                            {chunk.workspace_files?.file_name || "Workspace file"}
                          </p>
                          <p className="mt-1 text-[11px] uppercase tracking-wider text-primary">
                            Chunk {chunk.chunk_index + 1} · {chunk.token_estimate} est. tokens
                          </p>
                        </div>
                        <span className="material-symbols-outlined text-primary">travel_explore</span>
                      </div>
                      <p className="mt-3 text-body-sm leading-relaxed text-on-surface-variant">
                        {summarizeText(chunk.content)}
                      </p>
                    </div>
                  ))}
                </div>
              </div>

              <div className="glass-panel rounded-2xl p-0">
                <div className="border-b border-white/10 p-6">
                  <h2 className="text-headline-sm font-bold text-on-surface">
                    Saved Memory Notes
                  </h2>
                  <p className="mt-1 text-body-sm text-on-surface-variant">
                    Manual facts stored in activity events for the current workspace.
                  </p>
                </div>
                <div className="divide-y divide-white/5">
                  {memory?.notes.length === 0 ? (
                    <div className="p-6 text-body-sm text-on-surface-variant">
                      {query ? "No matching notes found." : "No saved notes yet. Add one from the form above."}
                    </div>
                  ) : memory?.notes.map((note) => (
                    <div className="p-5 transition hover:bg-white/[0.02]" key={note.id}>
                      <div className="flex items-start justify-between gap-4">
                        <div className="min-w-0">
                          <p className="font-semibold text-on-surface">{note.title}</p>
                          <p className="mt-1 text-[11px] uppercase tracking-wider text-primary">
                            {note.metadata?.category || "Memory"} · {formatDate(note.created_at)}
                          </p>
                        </div>
                        <form action={deleteMemoryNote}>
                          <input name="noteId" type="hidden" value={note.id} />
                          <button
                            className="rounded-lg p-2 text-on-surface-variant transition hover:bg-white/5 hover:text-secondary"
                            title="Delete memory note"
                            type="submit"
                          >
                            <span className="material-symbols-outlined text-[18px]">delete</span>
                          </button>
                        </form>
                      </div>
                      <p className="mt-3 text-body-sm leading-relaxed text-on-surface-variant">
                        {note.description}
                      </p>
                    </div>
                  ))}
                </div>
              </div>
            </section>

            <section className="glass-panel rounded-2xl p-0">
              <div className="border-b border-white/10 p-6">
                <h2 className="text-headline-sm font-bold text-on-surface">
                  Recent Conversation Memory
                </h2>
                <p className="mt-1 text-body-sm text-on-surface-variant">
                  Recent saved messages that help you understand what users and agents have discussed.
                </p>
              </div>
              <div className="divide-y divide-white/5">
                {memory?.recentMessages.length === 0 ? (
                  <div className="p-6 text-body-sm text-on-surface-variant">
                    {query ? "No matching recent messages found." : "No messages yet. Use the AI Workspace to create conversation memory."}
                  </div>
                ) : memory?.recentMessages.map((message) => (
                  <div className="p-5 transition hover:bg-white/[0.02]" key={message.id}>
                    <div className="flex flex-col gap-1 md:flex-row md:items-center md:justify-between">
                      <p className="font-semibold text-on-surface">
                        {message.support_conversations?.title || "Workspace conversation"}
                      </p>
                      <p className="text-[11px] uppercase tracking-wider text-on-surface-variant">
                        {message.role} · {formatDate(message.created_at)}
                      </p>
                    </div>
                    <p className="mt-3 text-body-sm leading-relaxed text-on-surface-variant">
                      {summarizeText(message.content, 280)}
                    </p>
                  </div>
                ))}
              </div>
            </section>
          </>
        )}
      </main>
    </DashboardLayout>
  );
}
