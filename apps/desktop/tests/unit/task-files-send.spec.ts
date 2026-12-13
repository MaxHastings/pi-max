import { expect, test } from "@playwright/test";
import { sessionKey, type SessionRef } from "@pi-gui/session-driver";
import { createConversationOwner } from "../../electron/conversation/app-store-composer";
import { CREATED_TASK_TAG } from "../../contracts/code-suggestion";

const sessionRef: SessionRef = { workspaceId: "ws", sessionId: "sess" };

function sendHost() {
  const sends: {
    readonly text: string;
    readonly options: Record<string, unknown> | undefined;
  }[] = [];
  const host = {
    conversationState: {
      loadedTranscriptKeys: new Set<string>([sessionKey(sessionRef)]),
      transcriptCache: new Map<string, readonly unknown[]>(),
      activeAssistantMessageBySession: new Map<string, string>(),
      sessionErrorsBySession: new Map<string, string>(),
      composerDraftsBySession: new Map<string, string>(),
      composerAttachmentsBySession: new Map<string, readonly unknown[]>(),
    },
    driver: {
      sendUserMessage: async (
        _ref: SessionRef,
        message: { text: string },
        options?: Record<string, unknown>,
      ) => {
        sends.push({ text: message.text, options });
      },
    },
    ensureSessionReady: async () => undefined,
    sessionFromState: () => ({
      updatedAt: "2026-09-21T00:00:00.000Z",
      title: "Thread",
      status: "idle",
    }),
    recordUserMessageRecency: () => true,
    publishSelectedTranscriptFor: () => undefined,
    persistComposerAttachments: async () => undefined,
  };
  return { host, sends };
}

test("an approved task with selected files is sent to the driver as a file-scoped task", async () => {
  const { host, sends } = sendHost();
  const owner = createConversationOwner(host as never);

  await owner.sendMessageToSession(sessionRef, "Fix the failing test", [], {
    messageTag: CREATED_TASK_TAG,
    files: ["src/a.ts", "src/b.ts"],
  });

  expect(sends).toHaveLength(1);
  expect(sends[0]?.options).toMatchObject({ toolMode: "files", files: ["src/a.ts", "src/b.ts"] });
});

test("an approved task without a file selection still gets the whole workspace", async () => {
  const { host, sends } = sendHost();
  const owner = createConversationOwner(host as never);

  await owner.sendMessageToSession(sessionRef, "Fix the failing test", [], {
    messageTag: CREATED_TASK_TAG,
  });

  expect(sends[0]?.options).toMatchObject({ toolMode: "workspace" });
  expect(sends[0]?.options?.files).toBeUndefined();
});

test("an ordinary message keeps its own tool mode and grants no files", async () => {
  const { host, sends } = sendHost();
  const owner = createConversationOwner(host as never);

  await owner.sendMessageToSession(sessionRef, "Explain this", [], {
    toolMode: "read-only",
  });

  expect(sends[0]?.options).toMatchObject({ toolMode: "read-only" });
  expect(sends[0]?.options?.files).toBeUndefined();

  expect(sends[0]?.options?.messageTag).toBeUndefined();
});
