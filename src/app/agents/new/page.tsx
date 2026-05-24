import { revalidatePath } from "next/cache";
import Link from "next/link";
import { redirect } from "next/navigation";
import React from "react";
import DashboardLayout from "@/components/DashboardLayout";
import { recordActivityEvent } from "@/lib/activity/record";
import { getDefaultOpenAIModel } from "@/lib/openai/client";
import { getSupabaseAdmin } from "@/lib/supabase/admin";
import { getCurrentUserWorkspace } from "@/lib/workspace/current";

const modelOptions = ["gpt-4.1-mini", "gpt-4.1", "gpt-4o-mini", "gpt-4o"];
const toolOptions = [
  {
    value: "classify_request",
    label: "Classify requests",
    description: "Detect category, urgency, needed tools, and success criteria.",
  },
  {
    value: "search_workspace_files",
    label: "Search files",
    description: "Retrieve indexed workspace knowledge from uploaded documents.",
  },
  {
    value: "draft_support_response",
    label: "Draft support replies",
    description: "Create customer-ready responses grounded in sources.",
  },
  {
    value: "create_action_plan",
    label: "Create action plans",
    description: "Break a problem into operator-grade next steps.",
  },
  {
    value: "generate_workflow_blueprint",
    label: "Design workflows",
    description: "Generate workflow plans and runbooks from goals.",
  },
  {
    value: "create_workflow_from_blueprint",
    label: "Save workflow drafts",
    description: "Create draft workflow records inside this workspace.",
  },
  {
    value: "generate_image_prompt",
    label: "Prepare image briefs",
    description: "Create structured prompts for later image generation.",
  },
];

function redirectWithError(message: string): never {
  redirect(`/agents/new?error=${encodeURIComponent(message)}`);
}

function isMissingToolPermissionsColumn(error: unknown) {
  return Boolean(
    error &&
      typeof error === "object" &&
      "message" in error &&
      typeof (error as { message?: unknown }).message === "string" &&
      (error as { message: string }).message.includes("tool_permissions"),
  );
}

async function createAgent(formData: FormData) {
  "use server";

  const workspaceSync = await getCurrentUserWorkspace();

  if (workspaceSync.status !== "ready") {
    throw new Error(workspaceSync.message);
  }

  const name = String(formData.get("name") || "").trim();
  const role = String(formData.get("role") || "").trim();
  const model = String(formData.get("model") || workspaceSync.workspace.default_model || getDefaultOpenAIModel()).trim();
  const instructions = String(formData.get("instructions") || "").trim();
  const status = String(formData.get("status") || "active").trim();
  const toolPermissions = formData
    .getAll("tool_permissions")
    .map((value) => String(value))
    .filter((value) => toolOptions.some((tool) => tool.value === value));

  if (!name || !role || !instructions) {
    redirectWithError("Name, role, and instructions are required.");
  }

  if (toolPermissions.length === 0) {
    redirectWithError("Select at least one tool permission for this agent.");
  }

  const safeModel = modelOptions.includes(model) ? model : workspaceSync.workspace.default_model || getDefaultOpenAIModel();
  const supabase = getSupabaseAdmin();
  const agentPayload = {
      clerk_user_id: workspaceSync.profile.clerk_user_id,
      workspace_id: workspaceSync.workspace.id,
      name,
      role,
      model: safeModel,
      instructions,
      status: status === "inactive" ? "inactive" : "active",
  };
  const agentWithPermissionsPayload = {
    ...agentPayload,
    tool_permissions: toolPermissions,
  };
  let agentResult = await supabase
    .from("support_agents")
    .insert(agentWithPermissionsPayload)
    .select("id, name, role, model, status")
    .single<{ id: string; name: string; role: string; model: string; status: string }>();

  if (isMissingToolPermissionsColumn(agentResult.error)) {
    agentResult = await supabase
      .from("support_agents")
      .insert(agentPayload)
      .select("id, name, role, model, status")
      .single<{ id: string; name: string; role: string; model: string; status: string }>();
  }

  const { data: agent, error } = agentResult;

  if (error || !agent) {
    redirectWithError(error?.message || "Could not create agent.");
  }

  await recordActivityEvent({
    clerkUserId: workspaceSync.profile.clerk_user_id,
    workspaceId: workspaceSync.workspace.id,
    type: "agent.created",
    title: `${agent.name} created`,
    description: `${agent.role} is ${agent.status}.`,
    entityType: "support_agent",
    entityId: agent.id,
    metadata: {
      agentName: agent.name,
      role: agent.role,
      model: agent.model,
      status: agent.status,
      toolPermissions,
    },
  });

  revalidatePath("/agents");
  revalidatePath("/workspace");
  redirect("/agents");
}

export default async function NewAgentPage({
  searchParams,
}: {
  searchParams?: Promise<{ error?: string }>;
}) {
  const params = await searchParams;
  const workspaceSync = await getCurrentUserWorkspace();
  const defaultModel = workspaceSync.status === "ready"
    ? workspaceSync.workspace.default_model || getDefaultOpenAIModel()
    : getDefaultOpenAIModel();

  return (
    <DashboardLayout>
      <header className="sticky top-0 z-40 bg-background/80 backdrop-blur-xl border-b border-white/10 h-16 px-8 flex justify-between items-center w-full">
        <div>
          <p className="text-[10px] uppercase tracking-[0.18em] text-primary font-bold">
            {workspaceSync.status === "ready" ? workspaceSync.workspace.name : "Workspace"}
          </p>
          <h1 className="font-headline-sm text-headline-sm tracking-tight text-on-surface">
            Create Agent
          </h1>
        </div>
        <Link
          className="inline-flex items-center gap-2 rounded-lg border border-white/10 px-4 py-2 text-body-sm font-semibold text-on-surface-variant transition hover:bg-white/5 hover:text-on-surface"
          href="/agents"
        >
          <span className="material-symbols-outlined text-[19px]">arrow_back</span>
          Back to Agents
        </Link>
      </header>

      <main className="p-8 max-w-container-max mx-auto">
        {params?.error ? (
          <div className="mb-6 rounded-2xl border border-error/30 bg-error/10 p-4 text-body-sm text-error">
            {params.error}
          </div>
        ) : null}

        {workspaceSync.status !== "ready" ? (
          <section className="rounded-2xl border border-secondary/30 bg-secondary/10 p-6">
            <p className="text-label-caps uppercase tracking-[0.16em] text-secondary">
              Supabase setup required
            </p>
            <h2 className="mt-2 text-headline-md font-bold text-on-surface">
              Agent creation is waiting for workspace sync
            </h2>
            <p className="mt-2 max-w-2xl text-body-md text-on-surface-variant">
              {workspaceSync.message}
            </p>
          </section>
        ) : (
          <div className="grid grid-cols-1 gap-8 xl:grid-cols-[1fr_360px]">
            <form action={createAgent} className="space-y-6">
              <section className="glass-card rounded-2xl p-6">
                <div className="mb-6 flex items-center gap-3">
                  <div className="flex h-10 w-10 items-center justify-center rounded-xl bg-primary/15 text-primary">
                    <span className="material-symbols-outlined">badge</span>
                  </div>
                  <div>
                    <h2 className="text-headline-sm font-bold text-on-surface">
                      Agent Identity
                    </h2>
                    <p className="text-body-sm text-on-surface-variant">
                      This creates a real Supabase row in your current workspace.
                    </p>
                  </div>
                </div>

                <div className="grid grid-cols-1 gap-5 md:grid-cols-2">
                  <label className="space-y-2">
                    <span className="text-label-caps uppercase text-on-surface-variant">
                      Agent name
                    </span>
                    <input
                      className="w-full rounded-xl border border-white/10 bg-[#050505] px-4 py-3 text-on-surface outline-none transition focus:border-primary/60"
                      name="name"
                      placeholder="Support Pilot"
                      required
                    />
                  </label>

                  <label className="space-y-2">
                    <span className="text-label-caps uppercase text-on-surface-variant">
                      Role
                    </span>
                    <input
                      className="w-full rounded-xl border border-white/10 bg-[#050505] px-4 py-3 text-on-surface outline-none transition focus:border-primary/60"
                      name="role"
                      placeholder="Customer Support Agent"
                      required
                    />
                  </label>

                  <label className="space-y-2">
                    <span className="text-label-caps uppercase text-on-surface-variant">
                      Model
                    </span>
                    <select
                      className="w-full rounded-xl border border-white/10 bg-[#050505] px-4 py-3 text-on-surface outline-none transition focus:border-primary/60"
                      name="model"
                      defaultValue={defaultModel}
                    >
                      {[defaultModel, ...modelOptions.filter((model) => model !== defaultModel)].map((model) => (
                        <option key={model} value={model}>{model}</option>
                      ))}
                    </select>
                  </label>

                  <label className="space-y-2">
                    <span className="text-label-caps uppercase text-on-surface-variant">
                      Status
                    </span>
                    <select
                      className="w-full rounded-xl border border-white/10 bg-[#050505] px-4 py-3 text-on-surface outline-none transition focus:border-primary/60"
                      name="status"
                      defaultValue="active"
                    >
                      <option value="active">Active</option>
                      <option value="inactive">Inactive</option>
                    </select>
                  </label>
                </div>
              </section>

              <section className="glass-card rounded-2xl p-6">
                <label className="space-y-2">
                  <span className="text-label-caps uppercase text-on-surface-variant">
                    Instructions
                  </span>
                  <textarea
                    className="min-h-[220px] w-full rounded-xl border border-white/10 bg-[#050505] px-4 py-3 leading-relaxed text-on-surface outline-none transition focus:border-primary/60"
                    name="instructions"
                    placeholder="Describe how this agent should respond, what tone it should use, and what it should never do."
                    required
                  />
                </label>
              </section>

              <section className="glass-card rounded-2xl p-6">
                <div className="mb-5">
                  <p className="text-label-caps uppercase text-on-surface-variant">
                    Tool permissions
                  </p>
                  <h2 className="mt-2 text-headline-sm font-bold text-on-surface">
                    What this agent can do
                  </h2>
                  <p className="mt-1 text-body-sm text-on-surface-variant">
                    The run planner can only execute tools selected here.
                  </p>
                </div>
                <div className="grid grid-cols-1 gap-3 md:grid-cols-2">
                  {toolOptions.map((tool) => (
                    <label
                      className="flex cursor-pointer gap-3 rounded-xl border border-white/10 bg-[#050505] p-4 transition hover:border-primary/35"
                      key={tool.value}
                    >
                      <input
                        className="mt-1 h-4 w-4 accent-primary"
                        defaultChecked
                        name="tool_permissions"
                        type="checkbox"
                        value={tool.value}
                      />
                      <span>
                        <span className="block text-body-sm font-bold text-on-surface">
                          {tool.label}
                        </span>
                        <span className="mt-1 block text-xs leading-relaxed text-on-surface-variant">
                          {tool.description}
                        </span>
                      </span>
                    </label>
                  ))}
                </div>
              </section>

              <div className="flex flex-col-reverse gap-3 sm:flex-row sm:justify-between">
                <Link
                  className="inline-flex justify-center rounded-xl border border-white/10 px-5 py-3 text-body-md font-bold text-on-surface-variant transition hover:bg-white/5 hover:text-on-surface"
                  href="/agents"
                >
                  Discard
                </Link>
                <button
                  className="inline-flex items-center justify-center gap-2 rounded-xl bg-gradient-to-r from-primary to-secondary px-6 py-3 text-body-md font-extrabold text-on-primary shadow-[0_0_24px_rgba(192,193,255,0.24)] transition hover:brightness-110 active:scale-[0.98]"
                  type="submit"
                >
                  Save Agent
                  <span className="material-symbols-outlined text-[19px]">database</span>
                </button>
              </div>
            </form>

            <aside className="space-y-5">
              <div className="glass-card rounded-2xl p-6">
                <div className="mb-4 flex h-14 w-14 items-center justify-center rounded-2xl bg-primary/15 text-primary">
                  <span className="material-symbols-outlined text-[30px]">smart_toy</span>
                </div>
                <h2 className="text-headline-sm font-bold text-on-surface">
                  Real workspace flow
                </h2>
                <p className="mt-2 text-body-sm leading-relaxed text-on-surface-variant">
                  The agent will be saved with this workspace ID and only appear for the signed-in Clerk user.
                </p>
                <div className="mt-5 rounded-xl border border-white/10 bg-white/5 p-3">
                  <p className="text-[10px] uppercase tracking-wider text-on-surface-variant">
                    Workspace ID
                  </p>
                  <p className="mt-1 break-all font-mono text-[12px] text-on-surface">
                    {workspaceSync.workspace.id}
                  </p>
                </div>
              </div>
            </aside>
          </div>
        )}
      </main>
    </DashboardLayout>
  );
}
