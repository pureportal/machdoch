import { WandSparkles } from "lucide-react";
import type { JSX } from "react";

export const ConversationEmptyState = (): JSX.Element => (
  <div className="app-conversation-empty mx-auto flex min-h-full max-w-2xl flex-col items-center justify-center py-16">
    <div className="flex flex-col items-center gap-6 text-center">
      <div className="app-conversation-empty-icon flex h-16 w-16 items-center justify-center rounded-3xl bg-sky-500/10 text-sky-300">
        <WandSparkles className="h-8 w-8" />
      </div>
      <h2 className="text-xl font-medium text-white">Ready to automate</h2>
    </div>
  </div>
);
