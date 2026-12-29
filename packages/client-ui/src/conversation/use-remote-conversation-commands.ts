import { useMemo, useRef } from "react";
import type { ProductMessage } from "@machdoch/fleet-protocol";
import { useOptionalRegisterCommands } from "@machdoch/media-studio/tauri/ui/commands/command-context.js";
import { getOriginalPromptContent } from "@machdoch/product-ui";
import { toContextAttachment } from "../composer/remote-attachments";
import {
  createConversationCommands,
  type ConversationCommandState,
} from "./commands";

export const isRetryableRemoteMessage = ({
  actions,
  taskId,
}: ProductMessage): boolean =>
  actions.canReplay === true || (actions.canRetry && taskId !== undefined);

export const useRemoteConversationCommands = (
  state: ConversationCommandState<ProductMessage>,
): void => {
  const latestState = useRef(state);
  latestState.current = state;
  const commands = useMemo(
    () =>
      createConversationCommands<ProductMessage>({
        state: () => latestState.current,
        getContent: (message) => message.content,
        getRetryableMessageIds: (messages) =>
          new Set(
            messages.filter(isRetryableRemoteMessage).map(({ id }) => id),
          ),
        canContinue: (message) => message.actions.canContinue,
        canEdit: (message) => message.actions.canEdit === true,
        canSaveAsContextPack: (message) => message.actions.canSaveAsContextPack,
        canSpeak: (message) => message.actions.canSpeak,
        getOriginalPrompt: (message) =>
          getOriginalPromptContent(message.content, message.originalPrompt),
        getAttachments: (message) =>
          message.attachments.map(toContextAttachment),
        getWorkspace: (message) => message.workspace,
      }),
    [],
  );
  useOptionalRegisterCommands(commands);
};
