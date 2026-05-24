import { auth } from "@clerk/nextjs/server";
import { NextResponse } from "next/server";
import { recordActivityEvent } from "@/lib/activity/record";
import { generateAIText, getConfiguredAIProvider, resolveAIModelForProvider } from "@/lib/ai/providers";
import { getDefaultOpenAIModel } from "@/lib/openai/client";
import { searchWorkspaceKnowledge, type KnowledgeSource, type WorkspaceFileChunk } from "@/lib/files/indexing";
import { getSupabaseAdmin } from "@/lib/supabase/admin";
import { buildSupportInstructions, defaultSupportAgent } from "@/lib/support/default-agent";
import type { SupportAgent, SupportConversation, SupportMessage } from "@/lib/support/types";
import { ensureUserWorkspace } from "@/lib/workspace/ensure-workspace";

type ChatRequestBody = {
  message?: string;
  conversationId?: string;
  agentId?: string;
  customerName?: string;
  customerEmail?: string;
};

function createConversationTitle(message: string) {
  const compact = message.replace(/\s+/g, " ").trim();
  return compact.length > 64 ? `${compact.slice(0, 61)}...` : compact || "New support conversation";
}

async function getOrCreateAgent(
  clerkUserId: string,
  workspaceId: string,
  defaultModel: string,
  agentId?: string,
) {
  const supabase = getSupabaseAdmin();

  if (agentId) {
    const { data, error } = await supabase
      .from("support_agents")
      .select("*")
      .eq("id", agentId)
      .eq("clerk_user_id", clerkUserId)
      .eq("workspace_id", workspaceId)
      .single<SupportAgent>();

    if (error || !data) {
      throw new Error("Support agent was not found for this user.");
    }

    return data;
  }

  const { data: existingAgent, error: lookupError } = await supabase
    .from("support_agents")
    .select("*")
    .eq("clerk_user_id", clerkUserId)
    .eq("workspace_id", workspaceId)
    .eq("status", "active")
    .order("created_at", { ascending: true })
    .limit(1)
    .maybeSingle<SupportAgent>();

  if (lookupError) {
    throw lookupError;
  }

  if (existingAgent) {
    return existingAgent;
  }

  const { data: newAgent, error: createError } = await supabase
    .from("support_agents")
    .insert({
      clerk_user_id: clerkUserId,
      workspace_id: workspaceId,
      name: defaultSupportAgent.name,
      role: defaultSupportAgent.role,
      instructions: defaultSupportAgent.instructions,
      model: defaultModel,
    })
    .select("*")
    .single<SupportAgent>();

  if (createError || !newAgent) {
    throw createError || new Error("Could not create the default support agent.");
  }

  return newAgent;
}

async function getOrCreateConversation(
  clerkUserId: string,
  workspaceId: string,
  agentId: string,
  body: ChatRequestBody,
) {
  const supabase = getSupabaseAdmin();

  if (body.conversationId) {
    const { data, error } = await supabase
      .from("support_conversations")
      .select("*")
      .eq("id", body.conversationId)
      .eq("clerk_user_id", clerkUserId)
      .eq("workspace_id", workspaceId)
      .single<SupportConversation>();

    if (error || !data) {
      throw new Error("Support conversation was not found for this user.");
    }

    return data;
  }

  const title = createConversationTitle(body.message || "");
  const { data, error } = await supabase
    .from("support_conversations")
    .insert({
      clerk_user_id: clerkUserId,
      workspace_id: workspaceId,
      agent_id: agentId,
      customer_name: body.customerName || null,
      customer_email: body.customerEmail || null,
      title,
    })
    .select("*")
    .single<SupportConversation>();

  if (error || !data) {
    throw error || new Error("Could not create the support conversation.");
  }

  return data;
}

async function loadConversationMessages(conversationId: string, workspaceId: string) {
  const supabase = getSupabaseAdmin();
  const { data, error } = await supabase
    .from("support_messages")
    .select("*")
    .eq("conversation_id", conversationId)
    .eq("workspace_id", workspaceId)
    .order("created_at", { ascending: true })
    .limit(20)
    .returns<SupportMessage[]>();

  if (error) {
    throw error;
  }

  return data || [];
}

function formatKnowledgeContext(chunks: WorkspaceFileChunk[]) {
  if (chunks.length === 0) {
    return "No indexed workspace knowledge matched this request.";
  }

  return chunks
    .map((chunk, index) => {
      const fileName = chunk.workspace_files?.file_name || "Workspace file";
      return [
        `Source ${index + 1}: ${fileName} (chunk ${chunk.chunk_index + 1})`,
        chunk.content,
      ].join("\n");
    })
    .join("\n\n---\n\n");
}

function formatTranscript(messages: SupportMessage[], latestMessage: string, knowledgeChunks: WorkspaceFileChunk[]) {
  const previous = messages
    .map((message) => `${message.role.toUpperCase()}: ${message.content}`)
    .join("\n");

  return [
    "Relevant workspace knowledge:",
    formatKnowledgeContext(knowledgeChunks),
    "",
    "Conversation so far:",
    previous || "No previous messages.",
    "",
    "Latest customer message:",
    latestMessage,
    "",
    "Use the workspace knowledge when it is relevant. If it is not relevant, answer normally and do not pretend it was used.",
  ].join("\n");
}

function getKnowledgeSources(chunks: WorkspaceFileChunk[]): KnowledgeSource[] {
  const seen = new Set<string>();
  const sources: KnowledgeSource[] = [];

  chunks.forEach((chunk) => {
    const key = `${chunk.file_id}:${chunk.chunk_index}`;

    if (seen.has(key)) {
      return;
    }

    seen.add(key);
    sources.push({
      fileId: chunk.file_id,
      fileName: chunk.workspace_files?.file_name || "Workspace file",
      chunkIndex: chunk.chunk_index,
    });
  });

  return sources;
}

function buildLocalAssistantMessage(message: string, chunks: WorkspaceFileChunk[]) {
  if (chunks.length === 0) {
    return [
      "I can help, but the AI provider is temporarily unavailable and I did not find matching indexed workspace knowledge for this message.",
      "",
      "Next steps:",
      "- Try again in a minute if the provider is under high demand or quota pressure.",
      "- Upload relevant files in Files so local knowledge mode can use them.",
      "- Ask a more specific question tied to your uploaded knowledge.",
    ].join("\n");
  }

  const sources = chunks.slice(0, 4).map((chunk, index) => {
    const fileName = chunk.workspace_files?.file_name || "Workspace file";
    const excerpt = chunk.content.replace(/\s+/g, " ").trim().slice(0, 450);
    return `${index + 1}. ${fileName}: ${excerpt}${chunk.content.length > 450 ? "..." : ""}`;
  });

  return [
    "The AI provider is temporarily unavailable, so I am answering in local knowledge mode using your indexed files.",
    "",
    `Your message: ${message}`,
    "",
    "Relevant workspace knowledge:",
    ...sources,
    "",
    "When the provider is available again, I can generate a fuller response from these sources.",
  ].join("\n");
}

function buildProviderFallbackMessage({
  message,
  chunks,
  providerError,
}: {
  message: string;
  chunks: WorkspaceFileChunk[];
  providerError: string;
}) {
  const localMessage = buildLocalAssistantMessage(message, chunks);

  return [
    "Provider fallback used.",
    "",
    localMessage,
    "",
    "Provider detail:",
    providerError,
  ].join("\n");
}

export async function POST(request: Request) {
  try {
    const { userId, sessionClaims } = await auth();

    if (!userId) {
      return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
    }

    const body = (await request.json()) as ChatRequestBody;
    const message = body.message?.trim();

    if (!message) {
      return NextResponse.json({ error: "Message is required." }, { status: 400 });
    }

    const emailAddress =
      typeof sessionClaims?.email === "string" ? sessionClaims.email : null;
    const workspaceSync = await ensureUserWorkspace({
      id: userId,
      emailAddress,
      fullName: typeof sessionClaims?.name === "string" ? sessionClaims.name : null,
      imageUrl: typeof sessionClaims?.picture === "string" ? sessionClaims.picture : null,
    });

    if (workspaceSync.status !== "ready") {
      return NextResponse.json({ error: workspaceSync.message }, { status: 503 });
    }

    const workspaceId = workspaceSync.workspace.id;
    const defaultModel = workspaceSync.workspace.default_model || getDefaultOpenAIModel();
    const supabase = getSupabaseAdmin();
    const agent = await getOrCreateAgent(userId, workspaceId, defaultModel, body.agentId);
    const conversation = await getOrCreateConversation(userId, workspaceId, agent.id, body);
    const previousMessages = await loadConversationMessages(conversation.id, workspaceId);
    const knowledgeChunks = await searchWorkspaceKnowledge({
      clerkUserId: userId,
      workspaceId,
      query: message,
      limit: 5,
    });

    const { error: userMessageError } = await supabase.from("support_messages").insert({
      conversation_id: conversation.id,
      clerk_user_id: userId,
      workspace_id: workspaceId,
      role: "user",
      content: message,
    });

    if (userMessageError) {
      throw userMessageError;
    }

    const configuredProvider = getConfiguredAIProvider();
    const transcript = formatTranscript(previousMessages, message, knowledgeChunks);
    let response: Awaited<ReturnType<typeof generateAIText>> | null = null;
    let providerError: string | null = null;

    if (configuredProvider !== "local") {
      try {
        response = await generateAIText({
          preferredProvider: configuredProvider,
          preferredModel: resolveAIModelForProvider(configuredProvider, agent.model || defaultModel),
          instructions: buildSupportInstructions(agent.instructions),
          input: transcript,
        });
      } catch (error) {
        providerError = error instanceof Error ? error.message : "AI provider request failed.";
      }
    }

    const model = response?.model || "local-knowledge";

    const assistantMessage =
      response?.text ||
      (providerError
        ? buildProviderFallbackMessage({ message, chunks: knowledgeChunks, providerError })
        : buildLocalAssistantMessage(message, knowledgeChunks));
    const usage = response?.usage;
    const estimatedInputTokens = Math.ceil(transcript.length / 4);
    const estimatedOutputTokens = Math.ceil(assistantMessage.length / 4);

    const { error: assistantMessageError } = await supabase.from("support_messages").insert({
      conversation_id: conversation.id,
      clerk_user_id: userId,
      workspace_id: workspaceId,
      role: "assistant",
      content: assistantMessage,
      model,
      prompt_tokens: usage?.input_tokens || estimatedInputTokens,
      completion_tokens: usage?.output_tokens || estimatedOutputTokens,
      total_tokens: usage?.total_tokens || estimatedInputTokens + estimatedOutputTokens,
    });

    if (assistantMessageError) {
      throw assistantMessageError;
    }

    await supabase.from("usage_events").insert({
      clerk_user_id: userId,
      workspace_id: workspaceId,
      conversation_id: conversation.id,
      agent_id: agent.id,
      provider: response?.provider || "local",
      model,
      input_tokens: usage?.input_tokens || estimatedInputTokens,
      output_tokens: usage?.output_tokens || estimatedOutputTokens,
      total_tokens: usage?.total_tokens || estimatedInputTokens + estimatedOutputTokens,
    });

    await supabase
      .from("support_conversations")
      .update({ updated_at: new Date().toISOString() })
      .eq("id", conversation.id)
      .eq("clerk_user_id", userId)
      .eq("workspace_id", workspaceId);

    await recordActivityEvent({
      clerkUserId: userId,
      workspaceId,
      type: "conversation.message",
      title: `${agent.name} answered a workspace message`,
      description: createConversationTitle(message),
      entityType: "support_conversation",
      entityId: conversation.id,
      metadata: {
        agentId: agent.id,
        agentName: agent.name,
        conversationId: conversation.id,
        model,
        provider: response?.provider || "local",
        providerError,
        totalTokens: usage?.total_tokens || estimatedInputTokens + estimatedOutputTokens,
        sourceCount: knowledgeChunks.length,
      },
    });

    return NextResponse.json({
      conversationId: conversation.id,
      agent: {
        id: agent.id,
        name: agent.name,
        role: agent.role,
        model,
      },
      message: assistantMessage,
      usage,
      provider: response?.provider || "local",
      fallback: Boolean(providerError),
      providerError,
      sources: getKnowledgeSources(knowledgeChunks),
    });
  } catch (error) {
    const message = error instanceof Error ? error.message : "Unknown support chat error.";
    return NextResponse.json({ error: message }, { status: 500 });
  }
}
