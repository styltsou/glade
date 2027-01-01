import { useState } from "react";
import { ActionButton, ErrorLine, Row, Section, useAttempt } from "@/components/SettingsParts";
import { Swap } from "@/components/sync/Morph";
import { AgentList, LookAgain } from "@/components/assistant/AgentList";
import { confirmDialog } from "@/components/ConfirmDialog";
import { useAssistant } from "@/store/assistant";

/** Settings → AI: the agents and the saved chats. What an agent may do is its mode, picked in the chat. */
export function AssistantSettings() {
  return (
    <div aria-label="AI settings" className="flex flex-col gap-8">
      <Section
        heading="Agents"
        description="Connect any of these and pick their models in the chat. They work in your open notes folder, and what they read is sent to their model service, through your account there."
        action={<LookAgain />}
      >
        <AgentList />
      </Section>

      <SavedChats />
    </div>
  );
}

function SavedChats() {
  const [cleared, setCleared] = useState(false);
  const { busy, error, attempt } = useAttempt();
  const clear = async () => {
    const yes = await confirmDialog({
      title: "Delete all chats?",
      message: "Every saved assistant chat, in every folder, is deleted from this device. This cannot be undone. Your notes are not affected.",
      confirmLabel: "Delete all chats",
      destructive: true,
    });
    if (yes) await attempt(async () => { await useAssistant.getState().clearChats(); setCleared(true); });
  };
  return (
    <Section heading="Chats">
      <Row label="Saved chats" hint={<Swap id={String(cleared)} className="block" inner="block">{cleared ? "All chats were deleted." : "Kept on this device, per folder. Open them from the history button in the chat."}</Swap>}>
        <ActionButton variant="destructive-outline" busy={busy} onClick={() => void clear()}>Clear all</ActionButton>
      </Row>
      <ErrorLine className="pb-2">{error}</ErrorLine>
    </Section>
  );
}
